import { afterEach, expect, it } from 'vitest';
import { seed, setupMedia } from './fixtures.js';

const cleanup: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const c of cleanup.splice(0)) await c();
});

it('só com uma versão custom pronta: a original não tem masterUrl (o master dela dá 404), a custom tem', async () => {
  const t = await setupMedia();
  cleanup.push(t.close);
  const { playableId, sourceId } = await seed(t.db, 'originals/1/1.mkv'); // a original segue na fila
  const now = new Date();
  const { id: custom } = await t.db.source.create({
    data: { playableId, role: 'custom', slot: '360p', path: 'originals/1/2.mkv', size: 1n, createdAt: now, updatedAt: now },
  });
  await t.db.version.updateMany({
    where: { playableId, slot: '360p' }, data: { state: 'ready', origin: 'custom', sourceId: custom, hlsDir: `${playableId}/${custom}/video/360p` },
  });

  const res = await t.app.inject(`/api/v1/playables/${playableId}`);
  expect(res.statusCode).toBe(200);
  const byId = Object.fromEntries((res.json().sources as { id: number; masterUrl: string | null }[]).map((s) => [s.id, s.masterUrl]));
  expect(byId[sourceId]).toBeNull();
  expect(byId[custom]).toBe(`/api/v1/playables/${playableId}/sources/${custom}/master.m3u8`);
  // e o master da original de fato não existe
  expect((await t.app.inject(`/api/v1/playables/${playableId}/master.m3u8`)).statusCode).toBe(404);
});

it('getPlayable de episódio traz temporada, número e nome; o de filme traz episode nulo', async () => {
  const t = await setupMedia();
  cleanup.push(t.close);
  const movie = await seed(t.db, 'originals/1/1.mkv');
  const now = new Date();
  const { titleId } = await t.db.playable.findUniqueOrThrow({ where: { id: movie.playableId } });
  const { id: seasonId } = await t.db.season.create({ data: { titleId, number: 2, createdAt: now, updatedAt: now } });
  const { id: episodeId } = await t.db.episode.create({ data: { seasonId, number: 3, name: 'O Farol', createdAt: now, updatedAt: now } });
  const { id: epPlayable } = await t.db.playable.create({ data: { titleId, episodeId, createdAt: now, updatedAt: now } });

  const ep = (await t.app.inject(`/api/v1/playables/${epPlayable}`)).json();
  expect(ep.episode).toEqual({ seasonNumber: 2, number: 3, name: 'O Farol' });
  const filme = (await t.app.inject(`/api/v1/playables/${movie.playableId}`)).json();
  expect(filme.episode).toBeNull();
});
