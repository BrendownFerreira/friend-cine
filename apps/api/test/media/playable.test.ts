import { afterEach, describe, expect, it } from 'vitest';
import { masterOf, seed, setupMedia } from './fixtures.js';

const cleanup: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const c of cleanup.splice(0)) await c();
});

it('só com uma versão custom pronta: a original não tem masterUrl (o master dela dá 404), a custom tem', async () => {
  const t = await setupMedia({ go: true });
  cleanup.push(t.close);
  const { playableId, sourceId } = await seed(t.db, 'originals/1/1.mkv'); // a original segue na fila
  const now = new Date();
  const { id: custom } = await t.db.source.create({
    data: { playableId, role: 'custom', slot: '360p', path: 'originals/1/2.mkv', size: 1n, createdAt: now, updatedAt: now },
  });
  await t.db.version.updateMany({
    where: { playableId, slot: '360p' }, data: { state: 'ready', origin: 'custom', sourceId: custom, hlsDir: `${playableId}/${custom}/video/360p` },
  });

  const res = await t.app.inject({ url: `/api/v1/playables/${playableId}`, headers: t.actor });
  expect(res.statusCode).toBe(200);
  const byId = Object.fromEntries((res.json().sources as { id: number; masterUrl: string | null }[]).map((s) => [s.id, s.masterUrl]));
  expect(byId[sourceId]).toBeNull();
  expect(byId[custom]).toMatch(new RegExp(`^/api/v1/playables/${playableId}/sources/${custom}/master\\.m3u8\\?t=`));
  // e o master da original de fato não existe (com um token bom)
  expect((await t.app.inject(masterOf(t.app, playableId))).statusCode).toBe(404);
});

describe('assistível só com o áudio resolvido: versão pronta não basta enquanto há áudio ligado por vir', () => {
  type Faixa = { state: string; enabled?: boolean };
  it.each<[string, Faixa[], boolean]>([
    ['áudio ligado ainda na fila', [{ state: 'queued' }], false],
    ['áudio ligado convertendo, outro ligado falhou', [{ state: 'processing' }, { state: 'failed' }], false],
    ['só o áudio desligado está pronto, o ligado converte', [{ state: 'ready', enabled: false }, { state: 'processing' }], false],
    ['um áudio ligado pronto, outro ainda na fila', [{ state: 'ready' }, { state: 'queued' }], true],
    ['sem faixa de áudio (filme mudo)', [], true],
    ['todos os áudios ligados falharam (toca sem som)', [{ state: 'failed' }, { state: 'failed' }, { state: 'queued', enabled: false }], true],
  ])('%s', async (_caso, faixas, assistivel) => {
    const t = await setupMedia({ go: true });
    cleanup.push(t.close);
    const { playableId, sourceId } = await seed(t.db, 'originals/1/1.mkv');
    const now = new Date();
    await t.db.version.updateMany({
      where: { playableId, slot: 'original' },
      data: { state: 'ready', origin: 'passthrough', sourceId, hlsDir: `${playableId}/${sourceId}/video/original`, width: 854, height: 480, codec: 'avc1.64001f', bitrate: 1000, peakBitrate: 1000 },
    });
    for (const [i, f] of faixas.entries()) {
      await t.db.audioTrack.create({
        data: {
          sourceId, streamIndex: i + 1, language: 'por', enabled: f.enabled === false ? 0 : 1, state: f.state,
          renditionDir: f.state === 'ready' ? `${playableId}/${sourceId}/audio/${i + 1}` : null, createdAt: now, updatedAt: now,
        },
      });
    }
    const d = (await t.app.inject({ url: `/api/v1/playables/${playableId}`, headers: t.actor })).json() as { sources: { masterUrl: string | null }[] };
    if (assistivel) expect(d.sources[0]!.masterUrl).toMatch(new RegExp(`^/api/v1/playables/${playableId}/master\\.m3u8\\?t=`));
    else expect(d.sources[0]!.masterUrl).toBeNull();
    expect((await t.app.inject(masterOf(t.app, playableId))).statusCode).toBe(assistivel ? 200 : 404);
  });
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

  const ep = (await t.app.inject({ url: `/api/v1/playables/${epPlayable}`, headers: t.actor })).json();
  expect(ep.episode).toEqual({ seasonNumber: 2, number: 3, name: 'O Farol' });
  const filme = (await t.app.inject({ url: `/api/v1/playables/${movie.playableId}`, headers: t.actor })).json();
  expect(filme.episode).toBeNull();
});
