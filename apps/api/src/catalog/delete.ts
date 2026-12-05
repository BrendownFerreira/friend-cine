import { routes } from '@friend-cine/shared';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { rm, rmdir } from 'node:fs/promises';
import path from 'node:path';
import { recordActivity } from '../activity.js';
import { requireActor } from '../actor.js';
import { AppError } from '../errors.js';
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

const toSourceInfo = (s: SourceRow) => ({ id: s.id, playableId: s.playable_id, role: s.role, slot: s.slot, path: s.path, size: s.size });

export function deleteRoutes(app: FastifyInstance, ctx: CatalogContext) {
  const { db, dataDir, hooks } = ctx;
  const typed = app.withTypeProvider<ZodTypeProvider>();
  const notFound = (what: string) => new AppError('NOT_FOUND', `${what} não encontrado`, 404);

  const sourcesOf = (playableIds: number[]) =>
    playableIds.length
      ? db.prepare(`SELECT * FROM sources WHERE playable_id IN (${playableIds.map(() => '?').join(',')}) ORDER BY id`).all(...playableIds) as SourceRow[]
      : [];

  /** Arquivos já saíram do banco; falha aqui só vira aviso (o estado certo é o do banco). */
  async function removeFiles(req: FastifyRequest, dirs: string[], sources: SourceRow[], deleteOriginals: boolean) {
    const attempt = async (what: string, fn: () => Promise<unknown>) => {
      try { await fn(); } catch (err) { req.log.warn({ err, what }, 'Falha ao remover arquivo após apagar do banco'); }
    };
    for (const rel of dirs) await attempt(rel, () => rm(resolveInside(dataDir, rel), { recursive: true, force: true }));
    if (!deleteOriginals) return;
    for (const s of sources) {
      await attempt(s.path, () => rm(resolveInside(dataDir, s.path), { force: true }));
      const dir = path.posix.dirname(s.path);
      // pasta só se ficou vazia (rmdir recusa pasta cheia) e só dentro de originals/
      if (dir.startsWith('originals/')) await attempt(dir, () => rmdir(resolveInside(dataDir, dir)).catch((e: NodeJS.ErrnoException) => {
        if (e.code !== 'ENOTEMPTY' && e.code !== 'ENOENT') throw e;
      }));
    }
  }

  /** Fluxo comum de título e playable. */
  async function deletePlayables(
    req: FastifyRequest, playableIds: number[], deleteOriginals: boolean, remove: () => void,
  ) {
    const sources = sourcesOf(playableIds);
    await hooks.beforeDeleteMedia?.({ playableIds, sourceIds: sources.map((s) => s.id) });
    db.transaction(() => {
      if (!deleteOriginals) for (const s of sources) returnSourceToIncoming(db, s);
      remove();
    })();
    await removeFiles(req, playableIds.map((id) => `media/${id}`), sources, deleteOriginals);
    if (playableIds.length) hooks.onPlayablesDeleted?.(playableIds);
  }

  typed.delete(routes.deleteTitle.path, {
    schema: { params: routes.deleteTitle.params, querystring: routes.deleteTitle.query, response: { 200: routes.deleteTitle.response } },
  }, async (req) => {
    const actor = requireActor(req);
    const row = db.prepare('SELECT * FROM titles WHERE id = ?').get(req.params.id) as TitleRow | undefined;
    if (!row) throw notFound('Título');
    const playableIds = (db.prepare('SELECT id FROM playables WHERE title_id = ? ORDER BY id').all(row.id) as { id: number }[]).map((p) => p.id);
    await deletePlayables(req, playableIds, req.query.deleteOriginals, () => {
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
    await deletePlayables(req, [row.id], req.query.deleteOriginals, () => {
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
    db.transaction(() => {
      returnSourceToIncoming(db, row);
      db.prepare('DELETE FROM sources WHERE id = ?').run(row.id);
      recordActivity(db, {
        actor, entity: 'source', entityId: row.id, action: 'delete', before: toSourceInfo(row), after: null,
        summary: `Fonte ${row.slot} apagada (arquivo devolvido à entrada)`,
      });
    })();
    await removeFiles(req, [`media/${row.playable_id}/${row.id}`], [row], false);
    return { ok: true as const };
  });
}
