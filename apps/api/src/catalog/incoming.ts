import { routes, type IncomingFileSchema } from '@friend-cine/shared';
import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { mkdirSync, renameSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import path from 'node:path';
import type { z } from 'zod';
import { recordActivity } from '../activity.js';
import { requireActor } from '../actor.js';
import { AppError } from '../errors.js';
import { toPlayable, type PlayableRow, type TitleRow } from './mappers.js';
import type { CatalogContext } from './plugin.js';
import { originalDestination } from './originals.js';
import { resolveInside } from './paths.js';
import { VIDEO_EXT } from './scanner.js';

// o caminho no servidor não sai pela API (nem pela atividade)
const incomingInfo = (r: { id: number; original_name: string; size: number }) => ({ id: r.id, filename: r.original_name, size: r.size });
import { insertTitle } from './titles.js';

interface IncomingRow {
  id: number; path: string; original_name: string; size: number; suggested_kind: 'movie' | 'series' | 'anime' | 'other';
  suggestion: string; created_at: string; updated_at: string;
}

const SLOTS = ['2160p', '1080p', '720p', '360p'] as const;

export function incomingRoutes(app: FastifyInstance, ctx: CatalogContext) {
  const { db, dataDir } = ctx;
  const typed = app.withTypeProvider<ZodTypeProvider>();
  const mustIncoming = (id: number) => {
    const row = db.prepare('SELECT * FROM incoming_files WHERE id = ?').get(id) as IncomingRow | undefined;
    if (!row) throw new AppError('NOT_FOUND', 'Arquivo da entrada não encontrado', 404);
    return row;
  };

  typed.get(routes.listIncoming.path, {
    schema: { querystring: routes.listIncoming.query, response: { 200: routes.listIncoming.response } },
  }, async (req) => {
    const { page, pageSize } = req.query;
    const { n } = db.prepare('SELECT COUNT(*) n FROM incoming_files').get() as { n: number };
    const rows = db.prepare('SELECT * FROM incoming_files ORDER BY id LIMIT ? OFFSET ?')
      .all(pageSize, (page - 1) * pageSize) as IncomingRow[];
    const parsed = rows.map((r) => ({ r, suggestion: JSON.parse(r.suggestion) as z.infer<typeof IncomingFileSchema>['suggestion'] }));
    const pending = parsed.filter((x) => x.suggestion.tmdb === null && ctx.tmdb.available && x.suggestion.title.trim() !== '');
    // depois da primeira falha de rede/5xx o TMDB não é mais consultado nesta listagem
    let down = false;
    let next = 0;
    const worker = async () => {
      while (!down && next < pending.length) {
        const { r, suggestion } = pending[next++]!;
        try {
          const [first] = await ctx.tmdb.search(suggestion.title, {
            kind: r.suggested_kind === 'movie' || r.suggested_kind === 'other' ? 'movie' : 'tv',
            year: suggestion.year ?? undefined,
          });
          if (first) {
            suggestion.tmdb = first;
            // a linha pode ter sido classificada (e o id reaproveitado) durante o await
            db.prepare('UPDATE incoming_files SET suggestion = ?, updated_at = ? WHERE id = ? AND path = ?')
              .run(JSON.stringify(suggestion), new Date().toISOString(), r.id, r.path);
          }
        } catch (err) {
          if (err instanceof AppError && err.code === 'TMDB_UNAVAILABLE') down = true;
          req.log.warn({ err, id: r.id }, 'TMDB indisponível ao sugerir título da entrada');
        }
      }
    };
    await Promise.all(Array.from({ length: Math.min(4, pending.length) }, worker));
    const items = parsed.map(({ r, suggestion }) => ({
      id: r.id, filename: r.original_name, size: r.size, suggestedKind: r.suggested_kind, suggestion, createdAt: r.created_at,
    }));
    return { items, total: n };
  });

  typed.post(routes.classifyIncoming.path, {
    schema: { params: routes.classifyIncoming.params, body: routes.classifyIncoming.body, response: { 200: routes.classifyIncoming.response } },
  }, async (req) => {
    const actor = requireActor(req);
    const b = req.body;
    const row = mustIncoming(req.params.id);
    const { playable, sourceId } = db.transaction(() => {
      let titleId: number;
      let kind: string;
      if (b.titleId !== undefined) {
        const t = db.prepare('SELECT id, kind, name FROM titles WHERE id = ?').get(b.titleId) as Pick<TitleRow, 'id' | 'kind' | 'name'> | undefined;
        if (!t) throw new AppError('NOT_FOUND', 'Título não encontrado', 404);
        ({ id: titleId, kind } = t);
      } else {
        kind = b.newTitle!.kind;
        titleId = insertTitle(db, b.newTitle!);
      }
      const episodic = kind === 'series' || kind === 'anime';
      if (episodic && (b.seasonNumber == null || b.episodeNumber == null))
        throw new AppError('VALIDATION', 'Informe temporada e episódio', 400);
      const titleName = (db.prepare('SELECT name FROM titles WHERE id = ?').get(titleId) as { name: string }).name;
      const now = new Date().toISOString();

      let episodeId: number | null = null;
      if (episodic) {
        const seasonId = (db.prepare('SELECT id FROM seasons WHERE title_id = ? AND number = ?').get(titleId, b.seasonNumber) as { id: number } | undefined)?.id
          ?? Number(db.prepare('INSERT INTO seasons (title_id, number, created_at, updated_at) VALUES (?, ?, ?, ?)').run(titleId, b.seasonNumber, now, now).lastInsertRowid);
        episodeId = (db.prepare('SELECT id FROM episodes WHERE season_id = ? AND number = ?').get(seasonId, b.episodeNumber) as { id: number } | undefined)?.id
          ?? Number(db.prepare('INSERT INTO episodes (season_id, number, created_at, updated_at) VALUES (?, ?, ?, ?)').run(seasonId, b.episodeNumber, now, now).lastInsertRowid);
      }
      const existing = db.prepare('SELECT * FROM playables WHERE title_id = ? AND episode_id IS ?').get(titleId, episodeId) as PlayableRow | undefined;
      if (existing && db.prepare(`SELECT 1 FROM sources WHERE playable_id = ? AND role = 'original'`).get(existing.id))
        throw new AppError('CONFLICT', 'Esse item já tem arquivo; troque a original pelo editor', 409);
      const playableId = existing?.id
        ?? Number(db.prepare('INSERT INTO playables (title_id, episode_id, created_at, updated_at) VALUES (?, ?, ?, ?)').run(titleId, episodeId, now, now).lastInsertRowid);

      const sourceId = Number(db.prepare(
        `INSERT INTO sources (playable_id, role, path, size, created_at, updated_at) VALUES (?, 'original', ?, ?, ?, ?)`,
      ).run(playableId, row.path, row.size, now, now).lastInsertRowid);
      const extOf = (f: string) => path.extname(f).toLowerCase();
      const ext = [row.path, row.original_name].map(extOf).find((e) => VIDEO_EXT.has(e)) ?? '.mkv';
      const destRel = originalDestination(ctx.dataDir, playableId, sourceId, ext);
      db.prepare('UPDATE sources SET path = ? WHERE id = ?').run(destRel, sourceId);

      // a original volta a `queued` com a nova fonte (playable reaproveitado); as demais posições não são tocadas se já existirem
      db.prepare(
        `INSERT INTO versions (playable_id, slot, state, source_id, created_at, updated_at) VALUES (?, 'original', 'queued', ?, ?, ?)
         ON CONFLICT(playable_id, slot) DO UPDATE SET state = 'queued', origin = NULL, source_id = excluded.source_id,
           hls_dir = NULL, error = NULL, updated_at = excluded.updated_at`,
      ).run(playableId, sourceId, now, now);
      for (const slot of SLOTS)
        db.prepare(`INSERT INTO versions (playable_id, slot, state, created_at, updated_at) VALUES (?, ?, 'off', ?, ?) ON CONFLICT(playable_id, slot) DO NOTHING`)
          .run(playableId, slot, now, now);

      db.prepare('DELETE FROM incoming_files WHERE id = ?').run(row.id);
      const playable = toPlayable(db.prepare('SELECT * FROM playables WHERE id = ?').get(playableId) as PlayableRow);
      recordActivity(db, {
        actor, entity: 'incoming', entityId: row.id, action: 'classify', before: incomingInfo(row), after: playable,
        summary: `Arquivo "${row.original_name}" classificado em "${titleName}"`,
      });
      // último passo: se mover falhar, o banco volta
      const from = resolveInside(dataDir, row.path);
      const to = resolveInside(dataDir, destRel);
      try {
        mkdirSync(path.dirname(to), { recursive: true });
        renameSync(from, to);
      } catch (err) {
        const code = (err as NodeJS.ErrnoException).code;
        if (code === 'ENOENT') throw new AppError('CONFLICT', 'Arquivo não encontrado na entrada', 409);
        if (code === 'EXDEV') throw new AppError('CONFLICT', 'A pasta de entrada está em outro disco; mova o arquivo para dentro de DATA_DIR', 409);
        throw err;
      }
      return { playable, sourceId };
    })();
    try {
      ctx.hooks.onSourceCreated?.({ id: sourceId, playableId: playable.id, role: 'original', slot: null });
    } catch (err) {
      req.log.warn({ err, sourceId }, 'Gancho onSourceCreated falhou');
    }
    return playable;
  });

  typed.delete(routes.discardIncoming.path, {
    schema: { params: routes.discardIncoming.params, response: { 200: routes.discardIncoming.response } },
  }, async (req) => {
    const actor = requireActor(req);
    const row = mustIncoming(req.params.id);
    // nunca apaga fora das pastas de entrada/originais, nem arquivo que uma fonte usa
    if (!['importar/', 'incoming/', 'originals/'].some((p) => row.path.startsWith(p)))
      throw new AppError('CONFLICT', 'Caminho fora das pastas de entrada; não é possível descartar', 409);
    db.transaction(() => {
      if (db.prepare('SELECT 1 FROM sources WHERE path = ?').get(row.path))
        throw new AppError('CONFLICT', 'O arquivo está em uso por uma fonte', 409);
      db.prepare('DELETE FROM incoming_files WHERE id = ?').run(row.id);
      recordActivity(db, {
        actor, entity: 'incoming', entityId: row.id, action: 'discard', before: incomingInfo(row), after: null,
        summary: `Arquivo "${row.original_name}" descartado`,
      });
    })();
    // apaga o arquivo também: senão a varredura de importar/ o traria de volta
    try {
      await rm(resolveInside(dataDir, row.path), { force: true });
    } catch (err) {
      req.log.warn({ err, path: row.path }, 'Não foi possível apagar o arquivo descartado');
    }
    return { ok: true as const };
  });
}
