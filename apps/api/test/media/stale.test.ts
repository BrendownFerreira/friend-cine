import { ACTOR_HEADER, encodeActor } from '@friend-cine/shared';
import { afterEach, describe, expect, it } from 'vitest';
import { seed, setupMedia } from './fixtures.js';

const actor = { [ACTOR_HEADER]: encodeActor('Bruno') };
const cleanup: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const c of cleanup.splice(0)) await c();
});

async function setup() {
  const t = await setupMedia();
  cleanup.push(t.close);
  // fonte original já analisada (1080p), sem FFmpeg
  const ids = seed(t.db, 'originals/1/1.mkv');
  t.db.prepare('UPDATE sources SET width = 1920, height = 1080 WHERE id = ?').run(ids.sourceId);
  return { ...t, ...ids };
}

describe('activateVersion: a original muda durante a espera do codificador', () => {
  it.each([
    ['trocada (mesmo id, outro arquivo)', (db: Awaited<ReturnType<typeof setup>>['db'], id: number) =>
      db.prepare("UPDATE sources SET path = 'originals/1/novo.mkv' WHERE id = ?").run(id)],
    ['apagada', (db: Awaited<ReturnType<typeof setup>>['db'], id: number) => db.prepare('DELETE FROM sources WHERE id = ?').run(id)],
  ])('original %s → 409 e nada é enfileirado', async (_nome, mudar) => {
    const { db, media, app, playableId, sourceId } = await setup();
    (media as unknown as { encoderOrDetect(): Promise<'cpu'> }).encoderOrDetect = async () => {
      mudar(db, sourceId);
      return 'cpu';
    };
    const res = await app.inject({ method: 'POST', url: `/api/v1/playables/${playableId}/versions/720p/activate`, headers: actor });
    expect(res.statusCode).toBe(409);
    expect(res.json()).toMatchObject({ error: { code: 'CONFLICT', message: 'A original mudou, tente de novo' } });
    expect(db.prepare("SELECT state FROM versions WHERE playable_id = ? AND slot = '720p'").get(playableId)).toEqual({ state: 'off' });
    expect(db.prepare("SELECT count(*) n FROM jobs WHERE kind = 'video'").get()).toEqual({ n: 0 });
  });
});

describe('retryJob de um trabalho que não vale mais', () => {
  const failedVideoJob = (db: Awaited<ReturnType<typeof setup>>['db'], playableId: number | null, versionId: number, sourceId: number) => {
    const t = new Date().toISOString();
    return Number(db.prepare(
      `INSERT INTO jobs (kind, resource, state, payload, target_type, target_id, playable_id, created_at, updated_at)
       VALUES ('video', 'cpu', 'failed', ?, 'version', ?, ?, ?, ?)`,
    ).run(JSON.stringify({ slot: '720p', sourceId, origin: 'generated' }), versionId, playableId, t, t).lastInsertRowid);
  };
  const retry = (app: Awaited<ReturnType<typeof setup>>['app'], id: number) =>
    app.inject({ method: 'POST', url: `/api/v1/jobs/${id}/retry`, headers: actor });

  it('fonte apagada → 409, e a posição continua como estava', async () => {
    const { db, app, playableId } = await setup();
    const v = db.prepare("SELECT id FROM versions WHERE playable_id = ? AND slot = '720p'").get(playableId) as { id: number };
    const job = failedVideoJob(db, playableId, v.id, 999);
    const res = await retry(app, job);
    expect(res.statusCode).toBe(409);
    expect(res.json()).toMatchObject({ error: { code: 'CONFLICT', message: 'Este trabalho não vale mais' } });
    expect(db.prepare('SELECT state FROM jobs WHERE id = ?').get(job)).toEqual({ state: 'failed' });
    expect(db.prepare('SELECT state FROM versions WHERE id = ?').get(v.id)).toEqual({ state: 'off' });
  });

  it('playable apagado (playable_id nulo) → 409', async () => {
    const { db, app, playableId, sourceId } = await setup();
    const v = db.prepare("SELECT id FROM versions WHERE playable_id = ? AND slot = '720p'").get(playableId) as { id: number };
    const job = failedVideoJob(db, null, v.id, sourceId);
    expect((await retry(app, job)).statusCode).toBe(409);
  });
});
