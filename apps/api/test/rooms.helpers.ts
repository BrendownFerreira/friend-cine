import { loadConfig } from '../src/config.js';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../src/app.js';
import type { Db } from '../src/db/index.js';
import { RoomRegistry, roomsPlugin, type Timers } from '../src/rooms/index.js';
import { accountSession } from './auth.helpers.js';
import { testDb } from './db.helpers.js';

/** Relógio e timers controlados à mão: o socket.io real continua com os timers de verdade. */
export function fakeClock(start = 1_000_000) {
  let now = start;
  let seq = 0;
  const pending = new Map<number, { at: number; fn: () => void }>();
  const timers: Timers = {
    set(fn, ms) {
      const id = ++seq;
      pending.set(id, { at: now + ms, fn });
      return id;
    },
    clear: (h) => void pending.delete(h as number),
  };
  return {
    now: () => now,
    timers,
    pendingCount: () => pending.size,
    advance(ms: number) {
      const target = now + ms;
      for (;;) {
        const next = [...pending].filter(([, t]) => t.at <= target).sort((a, b) => a[1].at - b[1].at)[0];
        if (!next) break;
        pending.delete(next[0]);
        now = next[1].at;
        next[1].fn();
      }
      now = target;
    },
  };
}

export interface RoomsApp {
  app: FastifyInstance;
  db: Db;
  clock: ReturnType<typeof fakeClock>;
  moviePlayable: number;
  episodePlayable: number;
  seriesId: number;
  /** sessão da conta "Ana" (cookie pronto para o inject) */
  headers: Record<string, string>;
}

export async function makeRoomsApp(env: Record<string, string> = {}): Promise<RoomsApp> {
  const clock = fakeClock();
  const db: Db = await testDb();
  const app = await buildApp({ config: loadConfig({ DATA_DIR: 'x', LOG_LEVEL: 'silent', ...env }), db });
  app.addHook('onClose', async () => {
    await db.$disconnect();
  });
  roomsPlugin(app, new RoomRegistry({ now: clock.now, timers: clock.timers }));
  const t = new Date();
  const at = { createdAt: t, updatedAt: t };
  const movie = await db.title.create({ data: { kind: 'movie', name: 'Filme', nameFold: 'filme', posterPath: 'p/f.jpg', ...at } });
  const series = await db.title.create({ data: { kind: 'series', name: 'Série', nameFold: 'serie', ...at } });
  const season = await db.season.create({ data: { titleId: series.id, number: 1, ...at } });
  const episode = await db.episode.create({ data: { seasonId: season.id, number: 3, ...at } });
  const playable = async (titleId: number, episodeId: number | null) => (await db.playable.create({ data: { titleId, episodeId, ...at } })).id;
  const { headers } = await accountSession(app, db, { displayName: 'Ana' });
  return { app, db, clock, moviePlayable: await playable(movie.id, null), episodePlayable: await playable(series.id, episode.id), seriesId: series.id, headers };
}

export async function seedVideo(db: Db, playableId: number, o: { duration?: number | null; state?: string; hlsDir?: string | null } = {}): Promise<void> {
  const t = new Date();
  const at = { createdAt: t, updatedAt: t };
  const source = await db.source.create({ data: { playableId, role: 'original', path: `media/${playableId}/original.mkv`, duration: o.duration === undefined ? 100 : o.duration, ...at } });
  await db.version.create({
    data: { playableId, slot: 'original', state: o.state ?? 'ready', hlsDir: o.hlsDir === undefined ? 'hls/original' : o.hlsDir, sourceId: source.id, ...at },
  });
}

export async function addEpisode(
  db: Db, titleId: number, season: number, episode: number, o: { video?: boolean } = {},
): Promise<{ episodeId: number; playableId: number | null }> {
  const t = new Date();
  const at = { createdAt: t, updatedAt: t };
  const s = (await db.season.findFirst({ where: { titleId, number: season } })) ?? (await db.season.create({ data: { titleId, number: season, ...at } }));
  const e = await db.episode.create({ data: { seasonId: s.id, number: episode, ...at } });
  const p = o.video === false ? null : await db.playable.create({ data: { titleId, episodeId: e.id, ...at } });
  return { episodeId: e.id, playableId: p?.id ?? null };
}
