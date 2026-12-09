import { existsSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { ACTOR_HEADER, encodeActor } from '@friend-cine/shared';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { drain, makeH264, seed, setupMedia } from './fixtures.js';

// FFmpeg dublado: grava a saída (o último argumento) como se tivesse começado e então falha, ou fica rodando até o cancelamento
const dub = vi.hoisted(() => ({ mode: 'fail' as 'fail' | 'hang' }));
vi.mock('../../src/media/ffmpeg.js', async (original) => {
  const real = await original<typeof import('../../src/media/ffmpeg.js')>();
  return {
    ...real,
    runFfmpeg: async (args: string[], opts: { signal?: AbortSignal } = {}) => {
      const out = args.at(-1)!;
      mkdirSync(path.dirname(out), { recursive: true });
      writeFileSync(out, 'parcial');
      if (dub.mode === 'fail') throw new Error('No space left on device');
      await new Promise((_ok, fail) => opts.signal?.addEventListener('abort', () => fail(new real.CanceledError())));
    },
  };
});

const actor = { [ACTOR_HEADER]: encodeActor('Bruno') };
const TIMEOUT = 60_000;
const cleanup: (() => Promise<void>)[] = [];
afterEach(async () => {
  dub.mode = 'fail';
  for (const c of cleanup.splice(0)) await c();
});

async function setup() {
  const t = await setupMedia();
  cleanup.push(t.close);
  const ids = await seed(t.db, makeH264(t.dir));
  const onDisk = (rel: string) => path.join(t.dir, 'data', 'media', ...rel.split('/'));
  return { ...t, ...ids, onDisk, base: `${ids.playableId}/${ids.sourceId}` };
}

describe('conversão que falha ou é cancelada não deixa a saída parcial no disco', () => {
  it('vídeo, áudio e legenda falhos somem; a versão pronta de outra fonte fica intacta', async () => {
    const { db, media: svc, playableId, sourceId, onDisk, base } = await setup();
    // 360p pronta de um arquivo próprio: não é saída de nenhum job desta rodada
    const t = new Date();
    const { id: custom } = await db.source.create({
      data: { playableId, role: 'custom', slot: '360p', path: 'originals/1/2.mkv', size: 1n, createdAt: t, updatedAt: t },
    });
    const ready = `${playableId}/${custom}/video/360p`;
    mkdirSync(onDisk(ready), { recursive: true });
    writeFileSync(path.join(onDisk(ready), 'index.m3u8'), '#EXTM3U');
    await db.version.updateMany({ where: { playableId, slot: '360p' }, data: { state: 'ready', origin: 'custom', sourceId: custom, hlsDir: ready } });

    await svc.sourceAdded(sourceId);
    await drain(db, svc.queue);

    const jobs = await db.job.findMany({ where: { kind: { in: ['video', 'audio', 'subtitle'] } }, select: { state: true } });
    expect(jobs.length).toBe(4); // vídeo, 2 áudios, 1 legenda
    expect(jobs.every((j) => j.state === 'failed')).toBe(true);
    expect(existsSync(onDisk(`${base}/video/original`))).toBe(false);
    for (const a of await db.audioTrack.findMany({ select: { id: true, state: true } })) {
      expect(a.state).toBe('failed');
      expect(existsSync(onDisk(`${base}/audio/${a.id}`))).toBe(false);
    }
    const subs = onDisk(`${base}/subs`);
    expect(existsSync(subs) ? readdirSync(subs) : []).toEqual([]);
    expect(readdirSync(onDisk(ready))).toEqual(['index.m3u8']);
    expect(await db.version.findFirst({ where: { playableId, slot: 'original' }, select: { state: true } })).toEqual({ state: 'failed' });
  }, TIMEOUT);

  it('cancelar a versão original no meio apaga a pasta parcial', async () => {
    const { db, media: svc, app, sourceId, onDisk, base } = await setup();
    dub.mode = 'hang';
    await svc.sourceAdded(sourceId);
    const out = onDisk(`${base}/video/original/index.m3u8`);
    let job: { id: number } | null = null;
    for (const until = Date.now() + 30_000; Date.now() < until && !(job && existsSync(out)); await new Promise((r) => setTimeout(r, 20)))
      job = await db.job.findFirst({ where: { kind: 'video', state: 'running' }, select: { id: true } });
    expect(job && existsSync(out)).toBe(true);
    expect((await app.inject({ method: 'POST', url: `/api/v1/jobs/${job!.id}/cancel`, headers: actor })).json()).toMatchObject({ state: 'canceled' });
    expect(existsSync(onDisk(`${base}/video/original`))).toBe(false);
    await svc.queue.cancelWhere({});
    await drain(db, svc.queue);
  }, TIMEOUT);

  it('refazer uma versão cuja linha ainda aponta para a pasta: a falha não a apaga', async () => {
    const { db, media: svc, app, playableId, sourceId, onDisk, base } = await setup();
    await svc.sourceAdded(sourceId);
    await drain(db, svc.queue); // probe real; o resto falha
    // 360p que já esteve pronta: a linha guarda o hlsDir, e o job novo escreve na mesma pasta
    const rel = `${base}/video/360p`;
    mkdirSync(onDisk(rel), { recursive: true });
    await db.version.updateMany({ where: { playableId, slot: '360p' }, data: { state: 'failed', origin: 'generated', sourceId, hlsDir: rel } });
    expect((await app.inject({ method: 'POST', url: `/api/v1/playables/${playableId}/versions/360p/activate`, headers: actor })).statusCode).toBe(200);
    await drain(db, svc.queue);
    expect(await db.version.findFirst({ where: { playableId, slot: '360p' }, select: { state: true } })).toEqual({ state: 'failed' });
    expect(existsSync(onDisk(rel))).toBe(true);
  }, TIMEOUT);
});
