import { routes } from '@friend-cine/shared';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { rm, rmdir } from 'node:fs/promises';
import path from 'node:path';
import { recordActivity } from '../activity.js';
import { requireActor } from '../actor.js';
import { AppError } from '../errors.js';
import { orConflict } from './conflict.js';
import { returnSourceToIncoming } from './incoming-store.js';
import type { Source } from '../generated/mysql/client.js';
import { lockPlayable, toPlayable, toTitle, TITLE_INCLUDE, type Tx } from './mappers.js';
import type { CatalogContext } from './plugin.js';
import { resolveInside } from './paths.js';
import { dropOrphanTags } from './tags.js';

/*
 * Ganchos para quem integra (ctx.hooks):
 *  - beforeDeleteMedia({ playableIds, sourceIds }): roda ANTES de qualquer mudança; a fila cancela os jobs e espera os
 *    processos largarem os arquivos. Se lançar, nada é apagado e o erro sobe como 500.
 *  - onPlayablesDeleted(playableIds): roda DEPOIS do commit, só para título/playable (a sala fecha). Apagar fonte não chama.
 * Ordem: beforeDeleteMedia → transação (banco) → arquivos → onPlayablesDeleted.
 */

type SourceRow = Source;

const toSourceInfo = (s: SourceRow) => ({ id: s.id, playableId: s.playableId, role: s.role, slot: s.slot, size: Number(s.size) });

export function deleteRoutes(app: FastifyInstance, ctx: CatalogContext) {
  const { db, dataDir, hooks } = ctx;
  const typed = app.withTypeProvider<ZodTypeProvider>();
  const notFound = (what: string) => new AppError('NOT_FOUND', `${what} não encontrado`, 404);

  const sourcesOf = (tx: Tx, playableIds: number[]) =>
    playableIds.length ? tx.source.findMany({ where: { playableId: { in: playableIds } }, orderBy: { id: 'asc' } }) : Promise.resolve([]);

  /** Arquivos já saíram do banco; falha aqui só vira aviso (o estado certo é o do banco). */
  async function removeFiles(req: FastifyRequest, mediaDirs: string[], sources: SourceRow[], deleteOriginals: boolean) {
    const attempt = async (what: string, fn: () => Promise<unknown>) => {
      try { await fn(); } catch (err) { req.log.warn({ err, what }, 'Falha ao remover arquivo após apagar do banco'); }
    };
    // bases estreitas: um path adulterado no banco não alcança nada fora de media/ e originals/
    const mediaBase = path.join(dataDir, 'media');
    const originalsBase = path.join(dataDir, 'originals');
    for (const rel of mediaDirs) await attempt(rel, () => rm(resolveInside(mediaBase, rel), { recursive: true, force: true }));
    if (!deleteOriginals) return;
    for (const s of sources) {
      if (!s.path.startsWith('originals/')) {
        req.log.warn({ path: s.path }, 'Fonte fora de originals/; arquivo mantido');
        continue;
      }
      const rel = s.path.slice('originals/'.length);
      await attempt(s.path, () => rm(resolveInside(originalsBase, rel), { force: true }));
      const dir = path.posix.dirname(rel);
      // pasta só se ficou vazia (rmdir recusa pasta cheia); a própria originals/ nunca
      if (dir !== '.') await attempt(dir, () => rmdir(resolveInside(originalsBase, dir)).catch((e: NodeJS.ErrnoException) => {
        if (e.code !== 'ENOTEMPTY' && e.code !== 'ENOENT') throw e;
      }));
    }
  }

  /** Pai antes do filho, sempre: apagar título e apagar filho em série (no MariaDB as linhas de tabelas diferentes não se travam sozinhas). */
  const lockTitleThen = async (tx: Tx, titleId: number, then: () => Promise<{ count: number }>) =>
    (await tx.title.updateMany({ where: { id: titleId }, data: { updatedAt: new Date() } })).count === 0 ? { count: 0 } : then();

  const sameIds = (a: number[], b: number[]) => a.length === b.length && [...a].sort().join() === [...b].sort().join();

  /** Devolve a fonte à entrada; sem arquivo no disco não há linha a criar. */
  const giveBack = async (tx: Tx, req: FastifyRequest, s: SourceRow) => {
    if (await returnSourceToIncoming(tx, dataDir, s) === null) req.log.warn({ path: s.path }, 'Arquivo da fonte não existe; nada devolvido à entrada');
  };

  /**
   * Fluxo comum de título e playable. `playablesNow` relê os playables atuais (null = o recurso sumiu);
   * `lock` toca a linha do recurso (0 linhas = sumiu); `remove` apaga o recurso e grava a atividade.
   */
  async function deletePlayables(
    req: FastifyRequest, what: string, playablesNow: (tx: Tx) => Promise<number[] | null>, deleteOriginals: boolean,
    lock: (tx: Tx) => Promise<{ count: number }>, remove: (tx: Tx) => Promise<void>,
  ) {
    const playableIds = await playablesNow(db);
    if (!playableIds) throw notFound(what);
    const sources = await sourcesOf(db, playableIds);
    await hooks.beforeDeleteMedia?.({ playableIds, sourceIds: sources.map((s) => s.id) });
    await orConflict('Já existe um arquivo com esse caminho na entrada', () => db.$transaction(async (tx) => {
      // trava a linha antes de ler: no MariaDB um 2º apagar simultâneo espera aqui e então vê que sumiu (404)
      if ((await lock(tx)).count === 0) throw notFound(what);
      // relê dentro da transação: durante o gancho outro pedido pode ter apagado o item (404) ou criado fonte/episódio (409)
      const nowIds = await playablesNow(tx);
      if (!nowIds) throw notFound(what);
      if (!sameIds(nowIds, playableIds) || !sameIds((await sourcesOf(tx, nowIds)).map((s) => s.id), sources.map((s) => s.id)))
        throw new AppError('CONFLICT', 'O item mudou enquanto era apagado; tente de novo', 409);
      if (!deleteOriginals) for (const s of sources) await giveBack(tx, req, s);
      await remove(tx);
    }));
    await removeFiles(req, playableIds.map(String), sources, deleteOriginals);
    if (playableIds.length) {
      try { hooks.onPlayablesDeleted?.(playableIds); } catch (err) { req.log.warn({ err }, 'onPlayablesDeleted falhou após apagar'); }
    }
  }

  typed.delete(routes.deleteTitle.path, {
    schema: { params: routes.deleteTitle.params, querystring: routes.deleteTitle.query, response: { 200: routes.deleteTitle.response } },
  }, async (req) => {
    const actor = requireActor(req);
    const row = await db.title.findUnique({ where: { id: req.params.id }, include: TITLE_INCLUDE });
    if (!row) throw notFound('Título');
    const playablesNow = async (tx: Tx) => (await tx.title.findUnique({ where: { id: row.id }, select: { id: true } }))
      ? (await tx.playable.findMany({ where: { titleId: row.id }, orderBy: { id: 'asc' }, select: { id: true } })).map((p) => p.id)
      : null;
    await deletePlayables(req, 'Título', playablesNow, req.query.deleteOriginals,
      (tx) => tx.title.updateMany({ where: { id: row.id }, data: { updatedAt: new Date() } }), async (tx) => {
      const tagIds = (await tx.titleTag.findMany({ where: { titleId: row.id }, select: { tagId: true } })).map((r) => r.tagId);
      await tx.title.deleteMany({ where: { id: row.id } });
      await dropOrphanTags(tx, tagIds);
      await recordActivity(tx, {
        actor, entity: 'title', entityId: row.id, action: 'delete', before: toTitle(row), after: null,
        summary: `Título "${row.name}" apagado`,
      });
    });
    return { ok: true as const };
  });

  typed.delete(routes.deletePlayable.path, {
    schema: { params: routes.deletePlayable.params, querystring: routes.deletePlayable.query, response: { 200: routes.deletePlayable.response } },
  }, async (req) => {
    const actor = requireActor(req);
    const row = await db.playable.findUnique({ where: { id: req.params.id }, include: { title: { select: { name: true } } } });
    if (!row) throw notFound('Vídeo');
    const { title } = row;
    const playablesNow = async (tx: Tx) => ((await tx.playable.findUnique({ where: { id: row.id }, select: { id: true } })) ? [row.id] : null);
    await deletePlayables(req, 'Vídeo', playablesNow, req.query.deleteOriginals,
      (tx) => lockTitleThen(tx, row.titleId, () => tx.playable.updateMany({ where: { id: row.id }, data: { updatedAt: new Date() } })), async (tx) => {
      await tx.playable.deleteMany({ where: { id: row.id } });
      await recordActivity(tx, {
        actor, entity: 'playable', entityId: row.id, action: 'delete', before: toPlayable(row), after: null,
        summary: `Vídeo de "${title.name}" apagado`,
      });
    });
    return { ok: true as const };
  });

  typed.delete(routes.deleteSource.path, {
    schema: { params: routes.deleteSource.params, response: { 200: routes.deleteSource.response } },
  }, async (req) => {
    const actor = requireActor(req);
    const row = await db.source.findUnique({ where: { id: req.params.id } });
    if (!row) throw notFound('Fonte');
    if (row.role !== 'custom') throw new AppError('VALIDATION', 'A fonte original se troca, não se apaga', 400);
    const owner = await db.playable.findUnique({ where: { id: row.playableId }, select: { titleId: true } });
    if (!owner) throw notFound('Fonte');
    await hooks.beforeDeleteMedia?.({ playableIds: [], sourceIds: [row.id] });
    let subFiles: string[] = [];
    await orConflict('Já existe um arquivo com esse caminho na entrada', () => db.$transaction(async (tx) => {
      // outro pedido pode ter apagado a fonte durante o gancho (o gatilho sources_before_delete desliga as versões dela);
      // trava o título antes (como os outros apagar) e confere o path para não apagar uma fonte nova
      if ((await tx.title.updateMany({ where: { id: owner.titleId }, data: { updatedAt: new Date() } })).count === 0) throw notFound('Fonte');
      // o envio de legenda trava o playable: depois dele, a lista das enviadas não muda mais
      await lockPlayable(tx, row.playableId);
      subFiles = (await tx.subtitleTrack.findMany({ where: { sourceId: row.id, streamIndex: null, vttPath: { not: null } }, select: { vttPath: true } }))
        .flatMap((s) => [s.vttPath!, s.vttPath!.replace(/\.vtt$/, '.m3u8')]);
      if ((await tx.source.deleteMany({ where: { id: row.id, path: row.path } })).count === 0) throw notFound('Fonte');
      await giveBack(tx, req, row);
      await recordActivity(tx, {
        actor, entity: 'source', entityId: row.id, action: 'delete', before: toSourceInfo(row), after: null,
        summary: `Fonte ${row.slot} apagada (arquivo devolvido à entrada)`,
      });
    }));
    await removeFiles(req, [`${row.playableId}/${row.id}`, ...subFiles], [row], false);
    return { ok: true as const };
  });
}
