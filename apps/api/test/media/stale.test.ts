import { ACTOR_HEADER, encodeActor } from '@friend-cine/shared';
import { afterEach, describe, expect, it } from 'vitest';
import type { JobHandler } from '../../src/jobs/queue.js';
import { CanceledError } from '../../src/media/ffmpeg.js';
import { drain, seed, setupMedia } from './fixtures.js';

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

  it('arquivo próprio enviado durante o "tentar de novo" → a posição continua custom e o job velho falha', async () => {
    const { db, app, media, playableId, sourceId } = await setup();
    const v = await db.version.findUniqueOrThrow({ where: slot720(playableId) });
    const job = await failedVideoJob(db, playableId, v.id, sourceId);
    const queue = media.queue as unknown as { retry(id: number): Promise<unknown> };
    const retryNow = queue.retry.bind(media.queue);
    let custom = 0;
    // o envio termina entre a checagem do retryJob e o reenfileiramento: grava o que o addCustom grava
    queue.retry = async (id) => {
      const t = new Date();
      custom = (await db.source.create({
        data: { playableId, role: 'custom', slot: '720p', path: 'originals/1/2.mkv', size: 1n, createdAt: t, updatedAt: t },
      })).id;
      await db.version.update({ where: { id: v.id }, data: { state: 'queued', origin: 'custom', sourceId: custom } });
      return retryNow(id);
    };
    expect((await retry(app, job)).statusCode).toBe(200);
    await drain(db, media.queue);
    expect(await db.version.findUnique({ where: { id: v.id }, select: { state: true, origin: true, sourceId: true } }))
      .toEqual({ state: 'queued', origin: 'custom', sourceId: custom });
    expect(await db.job.findUnique({ where: { id: job }, select: { state: true, error: true } }))
      .toEqual({ state: 'failed', error: 'Esta posição agora usa um arquivo próprio' });
  });
});

describe('deactivateVersion: ativação entre o cancelamento e o desligar', () => {
  it('→ 409, e a posição segue com o job novo', async () => {
    const { db, app, media, playableId } = await setup();
    await db.version.updateMany({ where: { playableId, slot: '720p' }, data: { state: 'failed', error: 'x' } });
    // o job novo fica rodando até ser cancelado (sem FFmpeg)
    const handlers = (media.queue as unknown as { opts: { handlers: Record<string, JobHandler> } }).opts.handlers;
    handlers.video!.run = (_job, ctx) => new Promise((_ok, fail) => ctx.signal.addEventListener('abort', () => fail(new CanceledError())));
    const queue = media.queue as unknown as { cancelWhere(where: unknown): Promise<void> };
    const cancelNow = queue.cancelWhere.bind(media.queue);
    const url = (what: string) => `/api/v1/playables/${playableId}/versions/720p/${what}`;
    queue.cancelWhere = async (where) => {
      await cancelNow(where);
      expect((await app.inject({ method: 'POST', url: url('activate'), headers: actor })).statusCode).toBe(200);
    };
    const res = await app.inject({ method: 'POST', url: url('deactivate'), headers: actor });
    expect(res.statusCode).toBe(409);
    expect(res.json()).toMatchObject({ error: { code: 'CONFLICT', message: 'Esta posição mudou; recarregue' } });
    expect(await db.version.findUnique({ where: slot720(playableId), select: { origin: true } })).toEqual({ origin: 'generated' });
    expect(await db.job.count({ where: { kind: 'video', state: { in: ['queued', 'running'] } } })).toBe(1);
  });
});

describe('faixa apagada no meio da alteração', () => {
  it('PATCH de áudio e de legenda → 404', async () => {
    const { db, app, sourceId } = await setup();
    const t = new Date();
    const data = { sourceId, streamIndex: 1, language: 'por', createdAt: t, updatedAt: t };
    const a = await db.audioTrack.create({ data });
    const s = await db.subtitleTrack.create({ data });
    const tx = db.$transaction.bind(db) as (...args: unknown[]) => Promise<unknown>;
    // a troca da original leva as faixas entre a leitura e a transação
    (db as unknown as { $transaction: unknown }).$transaction = async (...args: unknown[]) => {
      await db.audioTrack.deleteMany({ where: { id: a.id } });
      await db.subtitleTrack.deleteMany({ where: { id: s.id } });
      return tx(...args);
    };
    for (const url of [`/api/v1/audio-tracks/${a.id}`, `/api/v1/subtitle-tracks/${s.id}`]) {
      const res = await app.inject({ method: 'PATCH', url, headers: actor, payload: { enabled: false } });
      expect(res.statusCode, url).toBe(404);
      expect(res.json(), url).toMatchObject({ error: { code: 'NOT_FOUND' } });
    }
  });
});
