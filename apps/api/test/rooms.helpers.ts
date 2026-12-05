import { loadConfig } from '../src/config.js';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../src/app.js';
import { openDb, type Db } from '../src/db/index.js';
import { RoomRegistry, roomsPlugin, type Timers } from '../src/rooms/index.js';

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
}

export async function makeRoomsApp(): Promise<RoomsApp> {
  const clock = fakeClock();
  const db: Db = openDb(':memory:');
  const app = await buildApp({ config: loadConfig({ DATA_DIR: 'x', LOG_LEVEL: 'silent' }), db });
  roomsPlugin(app, new RoomRegistry({ now: clock.now, timers: clock.timers }));
  const ts = new Date().toISOString();
  const seed = {
    movie: Number(
      db.prepare(`INSERT INTO titles (kind,name,poster_path,created_at,updated_at) VALUES ('movie','Filme','p/f.jpg',?,?)`).run(ts, ts).lastInsertRowid,
    ),
  };
  const titleId = Number(db.prepare(`INSERT INTO titles (kind,name,created_at,updated_at) VALUES ('series','Série',?,?)`).run(ts, ts).lastInsertRowid);
  const seasonId = Number(db.prepare(`INSERT INTO seasons (title_id,number,created_at,updated_at) VALUES (?,1,?,?)`).run(titleId, ts, ts).lastInsertRowid);
  const episodeId = Number(db.prepare(`INSERT INTO episodes (season_id,number,created_at,updated_at) VALUES (?,3,?,?)`).run(seasonId, ts, ts).lastInsertRowid);
  const playable = (title: number, episode: number | null) =>
    Number(db.prepare(`INSERT INTO playables (title_id,episode_id,created_at,updated_at) VALUES (?,?,?,?)`).run(title, episode, ts, ts).lastInsertRowid);
  return { app, db, clock, moviePlayable: playable(seed.movie, null), episodePlayable: playable(titleId, episodeId) };
}
