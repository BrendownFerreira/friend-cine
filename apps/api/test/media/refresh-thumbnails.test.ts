import { existsSync, readdirSync, rmSync } from 'node:fs';
import path from 'node:path';
import { ACTOR_HEADER, encodeActor } from '@friend-cine/shared';
import { afterEach, expect, it } from 'vitest';
import { PRIORITY } from '../../src/jobs/queue.js';
import { drain, makeH264, seed, setupMedia } from './fixtures.js';

const actor = { [ACTOR_HEADER]: encodeActor('Bruno') };
const cleanup: (() => Promise<void>)[] = [];
const TIMEOUT = 120_000;
afterEach(async () => {
  for (const c of cleanup.splice(0)) await c();
});

const refresh = (t: Awaited<ReturnType<typeof setupMedia>>, sourceId: number) =>
  t.app.inject({ method: 'POST', url: `/api/v1/sources/${sourceId}/refresh-thumbnails`, headers: actor });

async function analyzed() {
  const t = await setupMedia();
  cleanup.push(t.close);
  const file = makeH264(t.dir);
  const ids = await seed(t.db, file);
  await t.media.sourceAdded(ids.sourceId);
  await drain(t.db, t.media.queue);
  return { t, file, ...ids };
}

it('enfileira thumbnails e preview com PRIORITY.manual e grava atividade source/update', async () => {
  const { t, sourceId } = await analyzed();
  const res = await refresh(t, sourceId);
  expect(res.statusCode).toBe(200);
  const jobs = res.json() as { id: number; kind: string }[];
  expect(jobs.map((j) => j.kind).sort()).toEqual(['preview', 'thumbnails']);
  const rows = await t.db.job.findMany({ where: { id: { in: jobs.map((j) => j.id) } } });
  expect(rows.every((r) => r.priority === PRIORITY.manual)).toBe(true);
  const act = await t.db.activity.findFirst({ where: { entity: 'source', entityId: sourceId, action: 'update' }, orderBy: { id: 'desc' } });
  expect(act?.summary).toBe('Pediu para refazer miniaturas e prévia');
  await drain(t.db, t.media.queue);
}, TIMEOUT);

it('de novo com os jobs na fila: 409', async () => {
  const { t, sourceId } = await analyzed();
  expect((await refresh(t, sourceId)).statusCode).toBe(200);
  const again = await refresh(t, sourceId);
  expect(again.statusCode).toBe(409);
  expect(again.json().error.message).toBe('Miniaturas e prévia já estão na fila');
  await drain(t.db, t.media.queue);
}, TIMEOUT);

it('com o probe da fonte ativo: 409', async () => {
  const { t, sourceId, playableId } = await analyzed();
  // gravado sem avisar a fila: fica 'queued' sem rodar
  const probe = await t.media.queue.enqueue({ kind: 'probe', resource: 'io', targetType: 'source', targetId: sourceId, playableId }, t.db);
  const res = await refresh(t, sourceId);
  expect(res.statusCode).toBe(409);
  await t.db.job.delete({ where: { id: probe.id } });
}, TIMEOUT);

it('render que falha não deixa pasta nem arquivo com carimbo', async () => {
  const { t, file, sourceId, playableId } = await analyzed();
  const dir = path.join(t.dir, 'data', 'media', String(playableId), String(sourceId));
  const before = readdirSync(dir).sort();
  rmSync(file); // o FFmpeg das miniaturas e da prévia falha sem a entrada
  await new Promise((r) => setTimeout(r, 5));
  expect((await refresh(t, sourceId)).statusCode).toBe(200);
  await drain(t.db, t.media.queue);
  const jobs = await t.db.job.findMany({ where: { kind: { in: ['thumbnails', 'preview'] }, targetId: sourceId }, orderBy: { id: 'desc' }, take: 2 });
  expect(jobs.map((j) => j.state)).toEqual(['failed', 'failed']);
  expect(readdirSync(dir).sort()).toEqual(before);
}, TIMEOUT);

it('fonte sem análise: 409', async () => {
  const t = await setupMedia();
  cleanup.push(t.close);
  const { sourceId } = await seed(t.db, 'originals/1/1.mkv');
  const res = await refresh(t, sourceId);
  expect(res.statusCode).toBe(409);
  expect(res.json().error.message).toBe('Este arquivo ainda não foi analisado');
});

it('depois de rodar, poster, preview e thumbs mudam de nome e os antigos somem do disco', async () => {
  const { t, sourceId } = await analyzed();
  const media = (p: string) => path.join(t.dir, 'data', 'media', ...p.split('/'));
  const before = (await t.db.source.findUniqueOrThrow({ where: { id: sourceId } }));
  expect(before.posterPath).toMatch(/poster-\d+\.jpg$/);
  expect(before.previewPath).toMatch(/preview-\d+\.mp4$/);
  expect(before.thumbsVttPath).toMatch(/thumbs-\d+\/thumbs\.vtt$/);
  await new Promise((r) => setTimeout(r, 5));
  expect((await refresh(t, sourceId)).statusCode).toBe(200);
  await drain(t.db, t.media.queue);
  const after = await t.db.source.findUniqueOrThrow({ where: { id: sourceId } });
  for (const k of ['posterPath', 'previewPath', 'thumbsVttPath'] as const) {
    expect(after[k]).not.toBe(before[k]);
    expect(existsSync(media(after[k]!))).toBe(true);
    expect(existsSync(media(before[k]!))).toBe(false);
  }
  expect(existsSync(path.dirname(media(before.thumbsVttPath!)))).toBe(false);
}, TIMEOUT);
