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
import { toPlayable, toTitle, type PlayableRow, type TitleRow } from './mappers.js';
import type { CatalogContext } from './plugin.js';
import { resolveInside } from './paths.js';

/*
 * Ganchos para quem integra (ctx.hooks):
 *  - beforeDeleteMedia({ playableIds, sourceIds }): roda ANTES de qualquer mudança; a fila cancela os jobs e espera os
 *    processos largarem os arquivos. Se lançar, nada é apagado e o erro sobe como 500.
 *  - onPlayablesDeleted(playableIds): roda DEPOIS do commit, só para título/playable (a sala fecha). Apagar fonte não chama.
 * Ordem: beforeDeleteMedia → transação (banco) → arquivos → onPlayablesDeleted.
 */

interface SourceRow { id: number; playable_id: number; role: 'original' | 'custom'; slot: string | null; path: string; size: number }

const toSourceInfo = (s: SourceRow) => ({ id: s.id, playableId: s.playable_id, role: s.role, slot: s.slot, size: s.size });

export function deleteRoutes(app: FastifyInstance, ctx: CatalogContext) {
  const { db, dataDir, hooks } = ctx;
  const typed = app.withTypeProvider<ZodTypeProvider>();
  const notFound = (what: string) => new AppError('NOT_FOUND', `${what} não encontrado`, 404);

  const sourcesOf = (playableIds: number[]) =>
    playableIds.length
      ? db.prepare(`SELECT * FROM sources WHERE playable_id IN (${playableIds.map(() => '?').join(',')}) ORDER BY id`).all(...playableIds) as SourceRow[]
      : [];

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

  const sameIds = (a: number[], b: number[]) => a.length === b.length && [...a].sort().join() === [...b].sort().join();

  /** Devolve a fonte à entrada; sem arquivo no disco não há linha a criar. */
  const giveBack = (req: FastifyRequest, s: SourceRow) => {
    if (returnSourceToIncoming(db, dataDir, s) === null) req.log.warn({ path: s.path }, 'Arquivo da fonte não existe; nada devolvido à entrada');
  };

  /**
   * Fluxo comum de título e playable. `playablesNow` relê os playables atuais (null = o recurso sumiu);
   * `remove` apaga o recurso e grava a atividade.
   */
  async function deletePlayables(
    req: FastifyRequest, what: string, playablesNow: () => number[] | null, deleteOriginals: boolean, remove: () => void,
  ) {
    const playableIds = playablesNow();
    if (!playableIds) throw notFound(what);
    const sources = sourcesOf(playableIds);
    await hooks.beforeDeleteMedia?.({ playableIds, sourceIds: sources.map((s) => s.id) });
    orConflict('Já existe um arquivo com esse caminho na entrada', () => db.transaction(() => {
      // relê dentro da transação: durante o gancho outro pedido pode ter apagado o item (404) ou criado fonte/episódio (409)
      const nowIds = playablesNow();
      if (!nowIds) throw notFound(what);
      if (!sameIds(nowIds, playableIds) || !sameIds(sourcesOf(nowIds).map((s) => s.id), sources.map((s) => s.id)))
        throw new AppError('CONFLICT', 'O item mudou enquanto era apagado; tente de novo', 409);
      if (!deleteOriginals) for (const s of sources) giveBack(req, s);
      remove();
    })());
    await removeFiles(req, playableIds.map(String), sources, deleteOriginals);
    if (playableIds.length) {
      try { hooks.onPlayablesDeleted?.(playableIds); } catch (err) { req.log.warn({ err }, 'onPlayablesDeleted falhou após apagar'); }
    }
  }

  typed.delete(routes.deleteTitle.path, {
    schema: { params: routes.deleteTitle.params, querystring: routes.deleteTitle.query, response: { 200: routes.deleteTitle.response } },
  }, async (req) => {
    const actor = requireActor(req);
    const row = db.prepare('SELECT * FROM titles WHERE id = ?').get(req.params.id) as TitleRow | undefined;
    if (!row) throw notFound('Título');
    const playablesNow = () => db.prepare('SELECT 1 FROM titles WHERE id = ?').get(row.id)
      ? (db.prepare('SELECT id FROM playables WHERE title_id = ? ORDER BY id').all(row.id) as { id: number }[]).map((p) => p.id)
      : null;
    await deletePlayables(req, 'Título', playablesNow, req.query.deleteOriginals, () => {
      db.prepare('DELETE FROM titles WHERE id = ?').run(row.id);
      recordActivity(db, {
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
    const row = db.prepare('SELECT * FROM playables WHERE id = ?').get(req.params.id) as PlayableRow | undefined;
    if (!row) throw notFound('Vídeo');
    const title = db.prepare('SELECT name FROM titles WHERE id = ?').get(row.title_id) as { name: string };
    const playablesNow = () => (db.prepare('SELECT 1 FROM playables WHERE id = ?').get(row.id) ? [row.id] : null);
    await deletePlayables(req, 'Vídeo', playablesNow, req.query.deleteOriginals, () => {
      db.prepare('DELETE FROM playables WHERE id = ?').run(row.id);
      recordActivity(db, {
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
    const row = db.prepare('SELECT * FROM sources WHERE id = ?').get(req.params.id) as SourceRow | undefined;
    if (!row) throw notFound('Fonte');
    if (row.role !== 'custom') throw new AppError('VALIDATION', 'A fonte original se troca, não se apaga', 400);
    await hooks.beforeDeleteMedia?.({ playableIds: [], sourceIds: [row.id] });
    orConflict('Já existe um arquivo com esse caminho na entrada', () => db.transaction(() => {
      // outro pedido pode ter apagado a fonte durante o gancho
      // o SQLite reaproveita ids: confere o path para não apagar uma fonte nova com o mesmo id
      if (!db.prepare('SELECT 1 FROM sources WHERE id = ? AND path = ?').get(row.id, row.path)) throw notFound('Fonte');
      giveBack(req, row);
      db.prepare('DELETE FROM sources WHERE id = ?').run(row.id);
      recordActivity(db, {
        actor, entity: 'source', entityId: row.id, action: 'delete', before: toSourceInfo(row), after: null,
        summary: `Fonte ${row.slot} apagada (arquivo devolvido à entrada)`,
      });
    })());
    await removeFiles(req, [`${row.playable_id}/${row.id}`], [row], false);
    return { ok: true as const };
  });
}
