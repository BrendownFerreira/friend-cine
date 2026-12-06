import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { Db } from '../../src/db/index.js';
import type { JobEvent } from '../../src/jobs/queue.js';
import { drain, makeHevc10, seed, setupMedia } from './fixtures.js';

const cleanup: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const c of cleanup.splice(0)) await c();
});

async function setup() {
  const t = await setupMedia();
  cleanup.push(t.close);
  return t;
}

/** O que o catálogo deixa depois de trocar a original: as posições reativadas voltam `queued`, ligadas à fonte nova. */
const queueLikeReplace = (db: Db, playableId: number, sourceId: number, slots: string[]) =>
  db.version.updateMany({ where: { playableId, slot: { in: slots } }, data: { state: 'queued', sourceId, origin: null } });
const stateOf = (db: Db, playableId: number, slot: string) =>
  db.version.findUnique({ where: { playableId_slot: { playableId, slot } }, select: { state: true, origin: true, sourceId: true } });

describe('reativar posições depois da troca da original', () => {
  it('posição que a fonte nova não comporta termina off, nunca presa em queued', async () => {
    const { dir, db, media } = await setup();
    const ids = await seed(db, makeHevc10(dir, 2)); // 640x360: não comporta 2160p
    await queueLikeReplace(db, ids.playableId, ids.sourceId, ['2160p']);
    await media.sourceAdded(ids.sourceId, { reactivate: ['2160p'] });
    await drain(db, media.queue);
    expect(await stateOf(db, ids.playableId, '2160p')).toEqual({ state: 'off', origin: null, sourceId: null });
    expect(await db.job.count({ where: { kind: 'video' } })).toBe(1); // só a original
  }, 60_000);

  it('probe da fonte nova que falha desliga as posições reativadas', async () => {
    const { dir, db, media } = await setup();
    const bad = path.join(dir, 'ruim.mkv');
    writeFileSync(bad, 'isto não é um vídeo');
    const ids = await seed(db, bad);
    await queueLikeReplace(db, ids.playableId, ids.sourceId, ['720p', '1080p']);
    await media.sourceAdded(ids.sourceId, { reactivate: ['720p', '1080p'] });
    await drain(db, media.queue);
    expect(await db.job.findFirst({ where: { kind: 'probe' }, select: { state: true } })).toEqual({ state: 'failed' });
    expect(await stateOf(db, ids.playableId, '720p')).toEqual({ state: 'off', origin: null, sourceId: null });
    expect(await stateOf(db, ids.playableId, '1080p')).toEqual({ state: 'off', origin: null, sourceId: null });
    expect(await stateOf(db, ids.playableId, 'original')).toMatchObject({ state: 'failed' });
  }, 60_000);

  it('probe que falha não desliga a posição reativada que virou arquivo próprio', async () => {
    const { dir, db, media } = await setup();
    const bad = path.join(dir, 'ruim.mkv');
    writeFileSync(bad, 'isto não é um vídeo');
    const ids = await seed(db, bad);
    const t = new Date();
    const { id: custom } = await db.source.create({
      data: { playableId: ids.playableId, role: 'custom', slot: '1080p', path: 'originals/1/9.mkv', size: 1n, createdAt: t, updatedAt: t },
    });
    await queueLikeReplace(db, ids.playableId, ids.sourceId, ['720p']);
    await db.version.updateMany({ where: { playableId: ids.playableId, slot: '1080p' }, data: { state: 'ready', origin: 'custom', sourceId: custom } });
    await media.sourceAdded(ids.sourceId, { reactivate: ['720p', '1080p'] });
    await drain(db, media.queue);
    expect(await stateOf(db, ids.playableId, '1080p')).toEqual({ state: 'ready', origin: 'custom', sourceId: custom });
    expect(await stateOf(db, ids.playableId, '720p')).toEqual({ state: 'off', origin: null, sourceId: null });
  }, 60_000);
});

describe('jobs que o probe enfileira', () => {
  it('saem avisados como queued (jobs:changed e jobs:progress), antes de rodar', async () => {
    const { dir, db, media } = await setup();
    const events: JobEvent[] = [];
    media.setEmitter((e) => events.push(e));
    const ids = await seed(db, makeHevc10(dir, 2));
    await media.sourceAdded(ids.sourceId);
    await drain(db, media.queue);
    const derived = await db.job.findMany({ where: { kind: { not: 'probe' } }, select: { id: true } });
    expect(derived.length).toBeGreaterThan(0);
    for (const { id } of derived) {
      expect(events.some((e) => e.event === 'jobs:changed' && e.payload.jobId === id), `changed ${id}`).toBe(true);
      expect(events.some((e) => e.event === 'jobs:progress' && e.payload.jobId === id && e.payload.state === 'queued'), `queued ${id}`).toBe(true);
    }
  }, 60_000);
});
