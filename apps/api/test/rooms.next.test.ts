import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { loadRoomVideo, nextEpisode } from '../src/rooms/video.js';
import { addEpisode, makeRoomsApp, seedVideo } from './rooms.helpers.js';

let ctx: Awaited<ReturnType<typeof makeRoomsApp>>;
beforeEach(async () => {
  ctx = await makeRoomsApp();
});
afterEach(() => ctx.app.close());

// a série do makeRoomsApp tem só T1:E3 (ctx.episodePlayable)
describe('nextEpisode', () => {
  it('dentro da temporada: o seguinte pelo número', async () => {
    const e4 = await addEpisode(ctx.db, ctx.seriesId, 1, 4);
    await addEpisode(ctx.db, ctx.seriesId, 1, 6);
    await seedVideo(ctx.db, e4.playableId!);
    expect(await nextEpisode(ctx.db, ctx.episodePlayable)).toEqual({ episodeId: e4.episodeId, label: 'T1:E4', name: null, playableId: e4.playableId, ready: true });
  });

  it('vira a temporada pela ordem numérica (2 antes de 10)', async () => {
    await addEpisode(ctx.db, ctx.seriesId, 10, 1);
    const t2 = await addEpisode(ctx.db, ctx.seriesId, 2, 1);
    expect(await nextEpisode(ctx.db, ctx.episodePlayable)).toMatchObject({ episodeId: t2.episodeId, label: 'T2:E1' });
  });

  it('nunca pula: o seguinte sem vídeo volta sem playable e não pronto', async () => {
    const e4 = await addEpisode(ctx.db, ctx.seriesId, 1, 4, { video: false });
    const e5 = await addEpisode(ctx.db, ctx.seriesId, 1, 5);
    await seedVideo(ctx.db, e5.playableId!);
    expect(await nextEpisode(ctx.db, ctx.episodePlayable)).toEqual({ episodeId: e4.episodeId, label: 'T1:E4', name: null, playableId: null, ready: false });
  });

  it('pronto é a condição do master: versão ready com hlsDir', async () => {
    const e4 = await addEpisode(ctx.db, ctx.seriesId, 1, 4);
    expect((await nextEpisode(ctx.db, ctx.episodePlayable))?.ready).toBe(false); // sem versão
    await seedVideo(ctx.db, e4.playableId!, { state: 'processing' });
    expect((await nextEpisode(ctx.db, ctx.episodePlayable))?.ready).toBe(false);
    await ctx.db.version.updateMany({ where: { playableId: e4.playableId! }, data: { state: 'ready', hlsDir: null } });
    expect((await nextEpisode(ctx.db, ctx.episodePlayable))?.ready).toBe(false);
    await ctx.db.version.updateMany({ where: { playableId: e4.playableId! }, data: { hlsDir: 'hls/original' } });
    expect((await nextEpisode(ctx.db, ctx.episodePlayable))?.ready).toBe(true);
  });

  it('especiais (temporada 0): ficam fora da ordem; dentro deles, segue neles e para no último', async () => {
    const s1 = await addEpisode(ctx.db, ctx.seriesId, 0, 1);
    const s2 = await addEpisode(ctx.db, ctx.seriesId, 0, 2);
    expect(await nextEpisode(ctx.db, ctx.episodePlayable)).toBeNull(); // T1:E3 é o último fora dos especiais
    expect(await nextEpisode(ctx.db, s1.playableId!)).toMatchObject({ episodeId: s2.episodeId, label: 'T0:E2' });
    expect(await nextEpisode(ctx.db, s2.playableId!)).toBeNull(); // não volta para T1:E3
  });

  it('filme, playable inexistente e último episódio: nada', async () => {
    expect(await nextEpisode(ctx.db, ctx.moviePlayable)).toBeNull();
    expect(await nextEpisode(ctx.db, 999_999)).toBeNull();
    expect(await nextEpisode(ctx.db, ctx.episodePlayable)).toBeNull();
  });
});

describe('loadRoomVideo', () => {
  it('filme pronto, episódio sem versão e playable inexistente', async () => {
    await seedVideo(ctx.db, ctx.moviePlayable, { duration: 5400 });
    expect(await loadRoomVideo(ctx.db, ctx.moviePlayable)).toEqual({
      playableId: ctx.moviePlayable, titleName: 'Filme', episodeLabel: null, posterUrl: '/images/p/f.jpg', duration: 5400, ready: true,
    });
    expect(await loadRoomVideo(ctx.db, ctx.episodePlayable)).toEqual({
      playableId: ctx.episodePlayable, titleName: 'Série', episodeLabel: 'T1:E3', posterUrl: null, duration: null, ready: false,
    });
    expect(await loadRoomVideo(ctx.db, 999_999)).toBeNull();
  });
});

describe('GET /api/v1/playables/:id/next', () => {
  it('responde o próximo, nada para filme e 404 para playable inexistente', async () => {
    const e4 = await addEpisode(ctx.db, ctx.seriesId, 1, 4);
    const ok = await ctx.app.inject({ url: `/api/v1/playables/${ctx.episodePlayable}/next`, headers: ctx.headers });
    expect(ok.statusCode).toBe(200);
    expect(ok.json()).toEqual({ next: { episodeId: e4.episodeId, label: 'T1:E4', name: null, playableId: e4.playableId, ready: false } });
    expect((await ctx.app.inject({ url: `/api/v1/playables/${ctx.moviePlayable}/next`, headers: ctx.headers })).json()).toEqual({ next: null });
    const missing = await ctx.app.inject({ url: '/api/v1/playables/999999/next', headers: ctx.headers });
    expect(missing.statusCode).toBe(404);
    expect(missing.json().error.message).toBe('Vídeo não encontrado');
  });
});
