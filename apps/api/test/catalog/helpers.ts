import { ACTOR_HEADER, encodeActor } from '@friend-cine/shared';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../../src/app.js';
import { catalogPlugin, type CatalogOptions } from '../../src/catalog/plugin.js';
import { loadConfig } from '../../src/config.js';
import { openDb, type Db } from '../../src/db/index.js';

const opened: FastifyInstance[] = [];

/** Fecha os apps abertos por makeApp (a pasta temporária sai junto); chame em afterEach. */
export async function closeApps() {
  await Promise.all(opened.splice(0).map((a) => a.close()));
}

export interface TestApp { app: FastifyInstance; db: Db; dataDir: string; actorHeaders: Record<string, string> }

export async function makeApp(opts: CatalogOptions = {}, env: Record<string, string> = {}): Promise<TestApp> {
  const dataDir = mkdtempSync(path.join(tmpdir(), 'fc-catalog-'));
  const db = openDb(':memory:');
  const app = await buildApp({ config: loadConfig({ DATA_DIR: dataDir, LOG_LEVEL: 'silent', ...env }), db });
  app.addHook('onClose', async () => rmSync(dataDir, { recursive: true, force: true }));
  await app.register(catalogPlugin, opts);
  opened.push(app);
  return { app, db, dataDir, actorHeaders: { [ACTOR_HEADER]: encodeActor('Ana') } };
}

const now = () => new Date().toISOString();

/** Cria fonte original + as 5 versões (`original` no estado dado, ligada à fonte; as demais `off`). */
function seedPlayable(db: Db, titleId: number, episodeId: number | null, state: string) {
  const t = now();
  const playableId = Number(db.prepare('INSERT INTO playables (title_id, episode_id, created_at, updated_at) VALUES (?, ?, ?, ?)')
    .run(titleId, episodeId, t, t).lastInsertRowid);
  const sourceId = Number(db.prepare(
    `INSERT INTO sources (playable_id, role, path, size, created_at, updated_at) VALUES (?, 'original', ?, 1, ?, ?)`,
  ).run(playableId, `originals/${playableId}/1.mkv`, t, t).lastInsertRowid);
  for (const slot of ['original', '2160p', '1080p', '720p', '360p'])
    db.prepare('INSERT INTO versions (playable_id, slot, state, source_id, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)')
      .run(playableId, slot, slot === 'original' ? state : 'off', slot === 'original' ? sourceId : null, t, t);
  return { playableId, sourceId };
}

export interface SeedMovieOpts { name?: string; kind?: 'movie' | 'other'; year?: number | null; genres?: string[]; posterPath?: string | null; state?: string }
export function seedMovie(db: Db, o: SeedMovieOpts = {}) {
  const t = now();
  const titleId = Number(db.prepare(
    `INSERT INTO titles (kind, name, year, genres, poster_path, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)`,
  ).run(o.kind ?? 'movie', o.name ?? 'Duna', o.year === undefined ? 2021 : o.year, JSON.stringify(o.genres ?? []), o.posterPath ?? null, t, t).lastInsertRowid);
  return { titleId, ...seedPlayable(db, titleId, null, o.state ?? 'queued') };
}

export interface SeedEpisodeOpts { titleId?: number; season?: number; episode?: number; name?: string; kind?: 'series' | 'anime'; state?: string; withPlayable?: boolean }
/** Cria (ou reaproveita) título, temporada e episódio; com `withPlayable: false` o episódio fica sem vídeo. */
export function seedEpisode(db: Db, o: SeedEpisodeOpts = {}) {
  const t = now();
  const titleId = o.titleId ?? Number(db.prepare(
    `INSERT INTO titles (kind, name, year, created_at, updated_at) VALUES (?, ?, 2020, ?, ?)`,
  ).run(o.kind ?? 'series', o.name ?? 'Dark', t, t).lastInsertRowid);
  const number = o.season ?? 1;
  const seasonId = (db.prepare('SELECT id FROM seasons WHERE title_id = ? AND number = ?').get(titleId, number) as { id: number } | undefined)?.id
    ?? Number(db.prepare('INSERT INTO seasons (title_id, number, created_at, updated_at) VALUES (?, ?, ?, ?)').run(titleId, number, t, t).lastInsertRowid);
  const episodeId = Number(db.prepare('INSERT INTO episodes (season_id, number, created_at, updated_at) VALUES (?, ?, ?, ?)')
    .run(seasonId, o.episode ?? 1, t, t).lastInsertRowid);
  const playable = o.withPlayable === false ? null : seedPlayable(db, titleId, episodeId, o.state ?? 'queued');
  return { titleId, seasonId, episodeId, playableId: playable?.playableId ?? null, sourceId: playable?.sourceId ?? null };
}

/** Cria um arquivo falso em DATA_DIR (ex.: media/1/1/poster.jpg). */
export function touch(dataDir: string, rel: string) {
  const abs = path.join(dataDir, rel);
  mkdirSync(path.dirname(abs), { recursive: true });
  writeFileSync(abs, 'x');
}
