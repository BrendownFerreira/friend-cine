import { routes, type EpisodeListItem } from '@friend-cine/shared';
import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import type { z } from 'zod';
import type { Db } from '../db/index.js';
import { recordActivity } from '../activity.js';
import { requireActor } from '../actor.js';
import { AppError } from '../errors.js';
import { orConflict } from './conflict.js';
import {
  playableMediaUrls, toEpisode, toSeason, toTitle, type EpisodeRow, type SeasonRow, type TitleRow,
} from './mappers.js';

const TMDB_PATH = /^\/([A-Za-z0-9_-]+\.(?:jpg|jpeg|png|webp))$/;
const OWN_URL = /^\/images\/(tmdb\/(?:w92|w154|w185|w342|w500|w780|w1280|original)\/[A-Za-z0-9_-]+\.(?:jpg|jpeg|png|webp))$/;

/** Entrada (caminho do TMDB ou nossa URL) → caminho relativo a DATA_DIR/images; a imagem é baixada sob demanda por /images. */
function imageRel(input: string | null, size: 'w500' | 'w1280'): string | null {
  if (input === null) return null;
  const tmdb = TMDB_PATH.exec(input);
  if (tmdb) return `tmdb/${size}/${tmdb[1]}`;
  const own = OWN_URL.exec(input);
  if (own) return own[1]!;
  throw new AppError('VALIDATION', 'Caminho de imagem inválido', 400);
}

/** Insere um título novo (normaliza as imagens; caminho inválido → 400 e nada gravado); devolve o id. */
export function insertTitle(db: Db, b: z.infer<typeof routes.createTitle.body>): number {
  const poster = imageRel(b.posterPath ?? null, 'w500');
  const backdrop = imageRel(b.backdropPath ?? null, 'w1280');
  const now = new Date().toISOString();
  return Number(db.prepare(
    `INSERT INTO titles (kind, name, original_name, year, overview, poster_path, backdrop_path, genres,
                         tmdb_id, tmdb_kind, runtime, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(b.kind, b.name, b.originalName ?? null, b.year ?? null, b.overview ?? null, poster, backdrop,
    JSON.stringify(b.genres ?? []), b.tmdbId ?? null, b.tmdbKind ?? null, b.runtime ?? null, now, now).lastInsertRowid);
}

const group = (kind: string) => (kind === 'movie' || kind === 'other' ? 'single' : 'episodic');
const COLUMNS = {
  kind: 'kind', name: 'name', originalName: 'original_name', year: 'year', overview: 'overview',
  tmdbId: 'tmdb_id', tmdbKind: 'tmdb_kind', runtime: 'runtime',
} as const;

export function titleRoutes(app: FastifyInstance) {
  const { db } = app;
  const dataDir = app.config.DATA_DIR;
  // NOCASE do SQLite só ignora caixa em ASCII: "Ação" iria para depois do Z e `q=acao` não acharia
  db.function('fold', { deterministic: true }, (v: unknown) =>
    typeof v === 'string' ? v.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase() : v);
  const typed = app.withTypeProvider<ZodTypeProvider>();

  const getTitleRow = (id: number) => db.prepare('SELECT * FROM titles WHERE id = ?').get(id) as TitleRow | undefined;
  const mustTitle = (id: number) => {
    const row = getTitleRow(id);
    if (!row) throw new AppError('NOT_FOUND', 'Título não encontrado', 404);
    return row;
  };

  // primeiro playable do título (filme, ou episódio de menor temporada/número) que tem fonte original
  const firstPlayable = db.prepare(
    `SELECT p.id AS playableId, s.id AS sourceId FROM playables p
       JOIN sources s ON s.playable_id = p.id AND s.role = 'original'
       LEFT JOIN episodes e ON e.id = p.episode_id LEFT JOIN seasons se ON se.id = e.season_id
      WHERE p.title_id = ? ORDER BY se.number, e.number, p.id LIMIT 1`,
  );
  const mediaOfTitle = (titleId: number) => {
    const f = firstPlayable.get(titleId) as { playableId: number; sourceId: number } | undefined;
    return playableMediaUrls(dataDir, f?.playableId ?? 0, f?.sourceId ?? null);
  };
  const titleOut = (row: TitleRow) => toTitle(row, mediaOfTitle(row.id).posterUrl);

  typed.get(routes.listTitles.path, {
    schema: { querystring: routes.listTitles.query, response: { 200: routes.listTitles.response } },
  }, async (req) => {
    const { page, pageSize, kind, genre, q, year, sort } = req.query;
    const where: string[] = [];
    const args: (string | number)[] = [];
    if (kind) { where.push('kind = ?'); args.push(kind); }
    if (genre) { where.push('EXISTS (SELECT 1 FROM json_each(genres) WHERE value = ?)'); args.push(genre); }
    if (q) {
      where.push(`(fold(name) LIKE fold(?) ESCAPE '\\' OR fold(original_name) LIKE fold(?) ESCAPE '\\')`);
      const like = `%${q.replace(/[\\%_]/g, '\\$&')}%`;
      args.push(like, like);
    }
    if (year !== undefined) { where.push('year = ?'); args.push(year); }
    const w = where.length ? `WHERE ${where.join(' AND ')}` : '';
    const order = {
      name: 'fold(name) ASC, id', year: 'year IS NULL, year DESC, id', createdAt: 'created_at DESC, id DESC',
    }[sort];
    const { n } = db.prepare(`SELECT COUNT(*) n FROM titles ${w}`).get(...args) as { n: number };
    const rows = db.prepare(`SELECT * FROM titles ${w} ORDER BY ${order} LIMIT ? OFFSET ?`)
      .all(...args, pageSize, (page - 1) * pageSize) as TitleRow[];
    return {
      items: rows.map((row) => {
        const media = mediaOfTitle(row.id);
        return { ...toTitle(row, media.posterUrl), previewUrl: media.previewUrl };
      }),
      total: n,
    };
  });

  typed.get(routes.getTitle.path, {
    schema: { params: routes.getTitle.params, response: { 200: routes.getTitle.response } },
  }, async (req) => {
    const row = mustTitle(req.params.id);
    const playables = db.prepare(
      `SELECT p.id, p.episode_id AS episodeId,
              (SELECT id FROM sources WHERE playable_id = p.id AND role = 'original') AS originalSourceId,
              (SELECT state FROM versions WHERE playable_id = p.id AND slot = 'original') AS originalState
         FROM playables p LEFT JOIN episodes e ON e.id = p.episode_id LEFT JOIN seasons se ON se.id = e.season_id
        WHERE p.title_id = ? ORDER BY p.episode_id IS NOT NULL, se.number, e.number, p.id`,
    ).all(row.id) as { id: number; episodeId: number | null; originalSourceId: number | null; originalState: never }[];
    return {
      ...toTitle(row, mediaOfTitle(row.id).posterUrl),
      playables: playables.map((p) => ({ ...p, ...playableMediaUrls(dataDir, p.id, p.originalSourceId) })),
    };
  });

  typed.post(routes.createTitle.path, {
    schema: { body: routes.createTitle.body, response: { 200: routes.createTitle.response } },
  }, async (req) => {
    const actor = requireActor(req);
    const b = req.body;
    return db.transaction(() => {
      const id = insertTitle(db, b);
      const out = titleOut(getTitleRow(id)!);
      recordActivity(db, {
        actor, entity: 'title', entityId: id, action: 'create', before: null, after: out,
        summary: `Título "${out.name}" criado`,
      });
      return out;
    })();
  });

  typed.patch(routes.updateTitle.path, {
    schema: { params: routes.updateTitle.params, body: routes.updateTitle.body, response: { 200: routes.updateTitle.response } },
  }, async (req) => {
    const actor = requireActor(req);
    const b = req.body;
    const sets: string[] = [];
    const args: (string | number | null)[] = [];
    for (const [key, col] of Object.entries(COLUMNS)) {
      const v = b[key as keyof typeof COLUMNS];
      if (v !== undefined) { sets.push(`${col} = ?`); args.push(v); }
    }
    if (b.genres !== undefined) { sets.push('genres = ?'); args.push(JSON.stringify(b.genres)); }
    if (b.posterPath !== undefined) { sets.push('poster_path = ?'); args.push(imageRel(b.posterPath, 'w500')); }
    if (b.backdropPath !== undefined) { sets.push('backdrop_path = ?'); args.push(imageRel(b.backdropPath, 'w1280')); }
    return db.transaction(() => {
      const row = mustTitle(req.params.id);
      if (b.kind !== undefined && group(b.kind) !== group(row.kind)) {
        const has = db.prepare(
          'SELECT 1 FROM playables WHERE title_id = ? UNION ALL SELECT 1 FROM seasons WHERE title_id = ? LIMIT 1',
        ).get(row.id, row.id);
        if (has) throw new AppError('CONFLICT', 'Não é possível trocar entre filme/outro e série/anime com vídeos ou temporadas', 409);
      }
      const before = titleOut(row);
      const now = new Date().toISOString();
      db.prepare(`UPDATE titles SET ${[...sets, 'updated_at = ?'].join(', ')} WHERE id = ?`).run(...args, now, row.id);
      const after = titleOut(getTitleRow(row.id)!);
      recordActivity(db, {
        actor, entity: 'title', entityId: row.id, action: 'update', before, after,
        summary: `Título "${after.name}" atualizado`,
      });
      return after;
    })();
  });

  typed.get(routes.listSeasons.path, {
    schema: { params: routes.listSeasons.params, querystring: routes.listSeasons.query, response: { 200: routes.listSeasons.response } },
  }, async (req) => {
    mustTitle(req.params.id);
    const { page, pageSize } = req.query;
    const { n } = db.prepare('SELECT COUNT(*) n FROM seasons WHERE title_id = ?').get(req.params.id) as { n: number };
    const rows = db.prepare('SELECT * FROM seasons WHERE title_id = ? ORDER BY number LIMIT ? OFFSET ?')
      .all(req.params.id, pageSize, (page - 1) * pageSize) as SeasonRow[];
    return { items: rows.map(toSeason), total: n };
  });

  typed.get(routes.listEpisodes.path, {
    schema: { params: routes.listEpisodes.params, querystring: routes.listEpisodes.query, response: { 200: routes.listEpisodes.response } },
  }, async (req) => {
    const { id } = req.params;
    if (!db.prepare('SELECT 1 FROM seasons WHERE id = ?').get(id)) throw new AppError('NOT_FOUND', 'Temporada não encontrada', 404);
    const { page, pageSize } = req.query;
    const { n } = db.prepare('SELECT COUNT(*) n FROM episodes WHERE season_id = ?').get(id) as { n: number };
    const rows = db.prepare(
      `SELECT e.*, p.id AS playable_id,
              (SELECT id FROM sources WHERE playable_id = p.id AND role = 'original') AS original_source_id,
              (SELECT state FROM versions WHERE playable_id = p.id AND slot = 'original') AS state
         FROM episodes e LEFT JOIN playables p ON p.episode_id = e.id
        WHERE e.season_id = ? ORDER BY e.number LIMIT ? OFFSET ?`,
    ).all(id, pageSize, (page - 1) * pageSize) as (EpisodeRow & {
      playable_id: number | null; original_source_id: number | null; state: EpisodeListItem['state'];
    })[];
    return {
      items: rows.map((r): EpisodeListItem => {
        const media = playableMediaUrls(dataDir, r.playable_id ?? 0, r.original_source_id);
        return { ...toEpisode(r), playableId: r.playable_id, state: r.state, ...media };
      }),
      total: n,
    };
  });

  typed.patch(routes.updateEpisode.path, {
    schema: { params: routes.updateEpisode.params, body: routes.updateEpisode.body, response: { 200: routes.updateEpisode.response } },
  }, async (req) => {
    const actor = requireActor(req);
    const b = req.body;
    const sets: string[] = [];
    const args: (string | number | null)[] = [];
    for (const col of ['name', 'overview', 'number'] as const)
      if (b[col] !== undefined) { sets.push(`${col} = ?`); args.push(b[col]); }
    return orConflict('Já existe um episódio com esse número na temporada', () => db.transaction(() => {
      const row = db.prepare('SELECT * FROM episodes WHERE id = ?').get(req.params.id) as EpisodeRow | undefined;
      if (!row) throw new AppError('NOT_FOUND', 'Episódio não encontrado', 404);
      db.prepare(`UPDATE episodes SET ${[...sets, 'updated_at = ?'].join(', ')} WHERE id = ?`)
        .run(...args, new Date().toISOString(), row.id);
      const after = toEpisode(db.prepare('SELECT * FROM episodes WHERE id = ?').get(row.id) as EpisodeRow);
      recordActivity(db, {
        actor, entity: 'episode', entityId: row.id, action: 'update', before: toEpisode(row), after,
        summary: `Episódio ${after.number}${after.name ? ` "${after.name}"` : ''} atualizado`,
      });
      return after;
    })());
  });
}
