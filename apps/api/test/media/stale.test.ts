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
  const ids = await seed(t.db, 'originals/1/1.mkv');
  await t.db.source.update({ where: { id: ids.sourceId }, data: { width: 1920, height: 1080 } });
  return { ...t, ...ids };
}
type Db = Awaited<ReturnType<typeof setup>>['db'];
const slot720 = (playableId: number) => ({ playableId_slot: { playableId, slot: '720p' } });

describe('activateVersion: a original muda durante a espera do codificador', () => {
  it.each([
    ['trocada (mesmo id, outro arquivo)', (db: Db, id: number) => db.source.update({ where: { id }, data: { path: 'originals/1/novo.mkv' } })],
    ['apagada', (db: Db, id: number) => db.source.delete({ where: { id } })],
  ])('original %s → 409 e nada é enfileirado', async (_nome, mudar) => {
    const { db, media, app, playableId, sourceId } = await setup();
    (media as unknown as { encoderOrDetect(): Promise<'cpu'> }).encoderOrDetect = async () => {
      await mudar(db, sourceId);
      return 'cpu';
    };
    const res = await app.inject({ method: 'POST', url: `/api/v1/playables/${playableId}/versions/720p/activate`, headers: actor });
    expect(res.statusCode).toBe(409);
    expect(res.json()).toMatchObject({ error: { code: 'CONFLICT', message: 'A original mudou, tente de novo' } });
    expect(await db.version.findUnique({ where: slot720(playableId), select: { state: true } })).toEqual({ state: 'off' });
    expect(await db.job.count({ where: { kind: 'video' } })).toBe(0);
  });
});

describe('retryJob de um trabalho que não vale mais', () => {
  const failedVideoJob = async (db: Db, playableId: number | null, versionId: number, sourceId: number) => {
    const t = new Date();
    return (await db.job.create({
      data: {
        kind: 'video', resource: 'cpu', state: 'failed', payload: { slot: '720p', sourceId, origin: 'generated' },
        targetType: 'version', targetId: versionId, playableId, createdAt: t, updatedAt: t,
      },
    })).id;
  };
  const retry = (app: Awaited<ReturnType<typeof setup>>['app'], id: number) =>
    app.inject({ method: 'POST', url: `/api/v1/jobs/${id}/retry`, headers: actor });

  it('fonte apagada → 409, e a posição continua como estava', async () => {
    const { db, app, playableId } = await setup();
    const v = await db.version.findUniqueOrThrow({ where: slot720(playableId) });
    const job = await failedVideoJob(db, playableId, v.id, 999);
    const res = await retry(app, job);
    expect(res.statusCode).toBe(409);
    expect(res.json()).toMatchObject({ error: { code: 'CONFLICT', message: 'Este trabalho não vale mais' } });
    expect(await db.job.findUnique({ where: { id: job }, select: { state: true } })).toEqual({ state: 'failed' });
    expect(await db.version.findUnique({ where: { id: v.id }, select: { state: true } })).toEqual({ state: 'off' });
  });

  it('playable apagado (playable_id nulo) → 409', async () => {
    const { db, app, playableId, sourceId } = await setup();
    const v = await db.version.findUniqueOrThrow({ where: slot720(playableId) });
    const job = await failedVideoJob(db, null, v.id, sourceId);
    expect((await retry(app, job)).statusCode).toBe(409);
  });
});
