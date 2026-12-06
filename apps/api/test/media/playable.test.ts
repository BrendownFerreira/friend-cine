import { afterEach, expect, it } from 'vitest';
import { seed, setupMedia } from './fixtures.js';

const cleanup: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const c of cleanup.splice(0)) await c();
});

it('só com uma versão custom pronta: a original não tem masterUrl (o master dela dá 404), a custom tem', async () => {
  const t = await setupMedia();
  cleanup.push(t.close);
  const { playableId, sourceId } = seed(t.db, 'originals/1/1.mkv'); // a original segue na fila
  const now = new Date().toISOString();
  const custom = Number(t.db.prepare(
    "INSERT INTO sources (playable_id, role, slot, path, size, created_at, updated_at) VALUES (?, 'custom', '360p', 'originals/1/2.mkv', 1, ?, ?)",
  ).run(playableId, now, now).lastInsertRowid);
  t.db.prepare("UPDATE versions SET state = 'ready', origin = 'custom', source_id = ?, hls_dir = ? WHERE playable_id = ? AND slot = '360p'")
    .run(custom, `${playableId}/${custom}/video/360p`, playableId);

  const res = await t.app.inject(`/api/v1/playables/${playableId}`);
  expect(res.statusCode).toBe(200);
  const byId = Object.fromEntries((res.json().sources as { id: number; masterUrl: string | null }[]).map((s) => [s.id, s.masterUrl]));
  expect(byId[sourceId]).toBeNull();
  expect(byId[custom]).toBe(`/api/v1/playables/${playableId}/sources/${custom}/master.m3u8`);
  // e o master da original de fato não existe
  expect((await t.app.inject(`/api/v1/playables/${playableId}/master.m3u8`)).statusCode).toBe(404);
});
