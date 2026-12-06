import { afterEach, describe, expect, it } from 'vitest';
import { closeApps, makeApp, seedEpisode, seedMovie, touch } from './helpers.js';
import type { Db } from '../../src/db/index.js';

afterEach(closeApps);

const T = '/api/v1/titles';
/** O que a mídia grava na fonte quando o pôster/prévia ficam prontos (e só então). */
const mediaDone = (db: Db, s: { playableId: number | null; sourceId: number | null }, files: { poster?: boolean; preview?: boolean }) =>
  db.prepare('UPDATE sources SET poster_path = ?, preview_path = ? WHERE id = ?').run(
    files.poster ? `${s.playableId}/${s.sourceId}/poster.jpg` : null, files.preview ? `${s.playableId}/${s.sourceId}/preview.mp4` : null, s.sourceId);
const activityOf = (db: import('../../src/db/index.js').Db) =>
  db.prepare('SELECT entity, action, actor, summary FROM activity ORDER BY id').all();

describe('createTitle', () => {
  it('cria, normaliza imagens e grava atividade', async () => {
    const { app, db, actorHeaders } = await makeApp();
    const res = await app.inject({
      method: 'POST', url: T, headers: actorHeaders,
      payload: { kind: 'movie', name: 'Duna', year: 2021, genres: ['Ficção'], posterPath: '/abc_1.jpg', backdropPath: '/images/tmdb/w780/xyz.jpg' },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ name: 'Duna', genres: ['Ficção'], posterUrl: '/images/tmdb/w500/abc_1.jpg', backdropUrl: '/images/tmdb/w780/xyz.jpg' });
    expect(db.prepare('SELECT poster_path p, backdrop_path b FROM titles').get()).toEqual({ p: 'tmdb/w500/abc_1.jpg', b: 'tmdb/w780/xyz.jpg' });
    expect(activityOf(db)).toEqual([{ entity: 'title', action: 'create', actor: 'Ana', summary: 'Título "Duna" criado' }]);
  });
  it('fundo vindo do TMDB vira w1280', async () => {
    const { app, db, actorHeaders } = await makeApp();
    await app.inject({ method: 'POST', url: T, headers: actorHeaders, payload: { kind: 'movie', name: 'X', backdropPath: '/b.png' } });
    expect((db.prepare('SELECT backdrop_path b FROM titles').get() as { b: string }).b).toBe('tmdb/w1280/b.png');
  });
  it('400 sem ator e nada gravado', async () => {
    const { app, db } = await makeApp();
    expect((await app.inject({ method: 'POST', url: T, payload: { kind: 'movie', name: 'X' } })).statusCode).toBe(400);
    expect(db.prepare('SELECT COUNT(*) n FROM titles').get()).toEqual({ n: 0 });
  });
  it('400 com corpo inválido e com imagem fora do padrão (sem ficar nada gravado)', async () => {
    const { app, db, actorHeaders } = await makeApp();
    expect((await app.inject({ method: 'POST', url: T, headers: actorHeaders, payload: { kind: 'x', name: 'X' } })).statusCode).toBe(400);
    for (const posterPath of ['../x.jpg', 'http://evil/a.jpg', '/a/b.jpg', '/images/tmdb/w10/a.jpg', '/images/../a.jpg']) {
      const res = await app.inject({ method: 'POST', url: T, headers: actorHeaders, payload: { kind: 'movie', name: 'X', posterPath } });
      expect(res.statusCode, posterPath).toBe(400);
      expect(res.json().error.code).toBe('VALIDATION');
    }
    expect(db.prepare('SELECT COUNT(*) n FROM titles').get()).toEqual({ n: 0 });
  });
});

describe('updateTitle', () => {
  it('atualiza só o enviado, grava before/after', async () => {
    const { app, db, actorHeaders } = await makeApp();
    const { titleId } = seedMovie(db, { name: 'Duna', year: 2021 });
    const res = await app.inject({ method: 'PATCH', url: `${T}/${titleId}`, headers: actorHeaders, payload: { name: 'Duna 2', overview: null, genres: ['A'], posterPath: '/p.webp' } });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ name: 'Duna 2', year: 2021, genres: ['A'], posterUrl: '/images/tmdb/w500/p.webp' });
    const act = db.prepare('SELECT before, after FROM activity').get() as { before: string; after: string };
    expect(JSON.parse(act.before).name).toBe('Duna');
    expect(JSON.parse(act.after).name).toBe('Duna 2');
  });
  it('404, 400 sem ator, 400 de validação', async () => {
    const { app, db, actorHeaders } = await makeApp();
    const { titleId } = seedMovie(db);
    expect((await app.inject({ method: 'PATCH', url: `${T}/999`, headers: actorHeaders, payload: { name: 'x' } })).statusCode).toBe(404);
    expect((await app.inject({ method: 'PATCH', url: `${T}/${titleId}`, payload: { name: 'x' } })).statusCode).toBe(400);
    expect((await app.inject({ method: 'PATCH', url: `${T}/${titleId}`, headers: actorHeaders, payload: { name: '' } })).statusCode).toBe(400);
    expect((await app.inject({ method: 'PATCH', url: `${T}/${titleId}`, headers: actorHeaders, payload: { backdropPath: 'zzz' } })).statusCode).toBe(400);
    expect(db.prepare('SELECT COUNT(*) n FROM activity').get()).toEqual({ n: 0 });
  });
  it('409 ao trocar de grupo com playables; livre dentro do grupo ou sem playables', async () => {
    const { app, db, actorHeaders } = await makeApp();
    const { titleId } = seedMovie(db);
    const patch = (id: number, kind: string) => app.inject({ method: 'PATCH', url: `${T}/${id}`, headers: actorHeaders, payload: { kind } });
    const res = await patch(titleId, 'series');
    expect(res.statusCode).toBe(409);
    expect(res.json().error.code).toBe('CONFLICT');
    expect((await patch(titleId, 'other')).statusCode).toBe(200);
    const empty = (await app.inject({ method: 'POST', url: T, headers: actorHeaders, payload: { kind: 'movie', name: 'V' } })).json();
    expect((await patch(empty.id, 'anime')).statusCode).toBe(200);
  });
});

describe('listTitles', () => {
  it('filtra por kind, genre, q (com curingas escapados) e year; pagina', async () => {
    const { app, db } = await makeApp();
    seedMovie(db, { name: 'Duna', year: 2021, genres: ['Ficção', 'Aventura'] });
    seedMovie(db, { name: 'alien', year: 1979, genres: ['Terror'] });
    seedMovie(db, { name: '100% Lobo', year: null, kind: 'other' });
    seedMovie(db, { name: 'Lobo_x', year: 2020 });
    const list = async (qs: string) => (await app.inject(`${T}?${qs}`)).json() as { items: { name: string }[]; total: number };
    expect((await list('kind=other')).items.map((i) => i.name)).toEqual(['100% Lobo']);
    expect((await list('genre=Terror')).items.map((i) => i.name)).toEqual(['alien']);
    expect((await list('q=100%25')).items.map((i) => i.name)).toEqual(['100% Lobo']);
    expect((await list('q=Lobo_')).items.map((i) => i.name)).toEqual(['Lobo_x']);
    expect((await list('q=%25')).total).toBe(1);
    expect((await list('year=1979')).total).toBe(1);
    expect((await list('')).items.map((i) => i.name)).toEqual(['100% Lobo', 'alien', 'Duna', 'Lobo_x']);
    expect((await list('sort=year')).items.map((i) => i.name)).toEqual(['Duna', 'Lobo_x', 'alien', '100% Lobo']);
    expect((await list('sort=createdAt')).items[0]!.name).toBe('Lobo_x');
    const p2 = await list('page=2&pageSize=3');
    expect(p2.total).toBe(4);
    expect(p2.items).toHaveLength(1);
  });
  it('ordena e busca ignorando acento e caixa', async () => {
    const { app, db } = await makeApp();
    for (const name of ['Zorro', 'Étoile', 'Ação', 'avatar', 'Órfãos', 'banana']) seedMovie(db, { name });
    const names = async (qs: string) => (await app.inject(`${T}?${qs}`)).json().items.map((i: { name: string }) => i.name);
    expect(await names('')).toEqual(['Ação', 'avatar', 'banana', 'Étoile', 'Órfãos', 'Zorro']);
    expect(await names('q=acao')).toEqual(['Ação']);
    expect(await names('q=%C3%81%C3%87%C3%83O')).toEqual(['Ação']);
  });
  it('409 ao trocar série com temporadas (sem vídeo) para filme', async () => {
    const { app, db, actorHeaders } = await makeApp();
    const { titleId } = seedEpisode(db, { withPlayable: false });
    const res = await app.inject({ method: 'PATCH', url: `${T}/${titleId}`, headers: actorHeaders, payload: { kind: 'movie' } });
    expect(res.statusCode).toBe(409);
  });
  it('400 com query inválida', async () => {
    const { app } = await makeApp();
    expect((await app.inject(`${T}?kind=zzz`)).statusCode).toBe(400);
    expect((await app.inject(`${T}?pageSize=1000`)).statusCode).toBe(400);
  });
  it('pôster de reserva e prévia vêm do primeiro playable com original', async () => {
    const { app, db, dataDir } = await makeApp();
    const { titleId, playableId, sourceId } = seedMovie(db, { name: 'Sem pôster' });
    const { titleId: other } = seedMovie(db, { name: 'Com pôster', posterPath: 'tmdb/w500/p.jpg' });
    let items = (await app.inject(T)).json().items as { id: number; posterUrl: string | null; previewUrl: string | null }[];
    expect(items.find((i) => i.id === titleId)).toMatchObject({ posterUrl: null, previewUrl: null });
    // arquivo no disco sem o registro da mídia (truncado, ou o FFmpeg ainda escrevendo) não vira URL
    touch(dataDir, `media/${playableId}/${sourceId}/poster.jpg`);
    touch(dataDir, `media/${playableId}/${sourceId}/preview.mp4`);
    items = (await app.inject(T)).json().items;
    expect(items.find((i) => i.id === titleId)).toMatchObject({ posterUrl: null, previewUrl: null });
    mediaDone(db, { playableId, sourceId }, { poster: true, preview: true });
    items = (await app.inject(T)).json().items;
    expect(items.find((i) => i.id === titleId)).toMatchObject({
      posterUrl: `/media/${playableId}/${sourceId}/poster.jpg`, previewUrl: `/media/${playableId}/${sourceId}/preview.mp4`,
    });
    expect(items.find((i) => i.id === other)!.posterUrl).toBe('/images/tmdb/w500/p.jpg');
  });
  it('série usa o episódio de menor temporada/número', async () => {
    const { app, db } = await makeApp();
    const e2 = seedEpisode(db, { season: 1, episode: 2 });
    const e1 = seedEpisode(db, { titleId: e2.titleId, season: 1, episode: 1 });
    mediaDone(db, e1, { preview: true });
    mediaDone(db, e2, { preview: true });
    const item = (await app.inject(T)).json().items[0];
    expect(item.previewUrl).toBe(`/media/${e1.playableId}/${e1.sourceId}/preview.mp4`);
  });
});

describe('getTitle', () => {
  it('devolve playables ordenados com fonte original, estado e reserva', async () => {
    const { app, db } = await makeApp();
    const e2 = seedEpisode(db, { season: 1, episode: 2, state: 'ready' });
    const e1 = seedEpisode(db, { titleId: e2.titleId, season: 1, episode: 1 });
    const s2 = seedEpisode(db, { titleId: e2.titleId, season: 2, episode: 1 });
    mediaDone(db, e2, { poster: true });
    const res = await app.inject(`${T}/${e2.titleId}`);
    expect(res.statusCode).toBe(200);
    const { playables } = res.json();
    expect(playables.map((p: { id: number }) => p.id)).toEqual([e1.playableId, e2.playableId, s2.playableId]);
    expect(playables[1]).toEqual({
      id: e2.playableId, episodeId: e2.episodeId, originalSourceId: e2.sourceId, originalState: 'ready',
      posterUrl: `/media/${e2.playableId}/${e2.sourceId}/poster.jpg`, previewUrl: null,
    });
    expect(playables[0]).toMatchObject({ originalState: 'queued', posterUrl: null });
  });
  it('filme vem antes de episódios e 404 quando não existe', async () => {
    const { app, db } = await makeApp();
    const m = seedMovie(db);
    const res = await app.inject(`${T}/${m.titleId}`);
    expect(res.json().playables).toHaveLength(1);
    expect((await app.inject(`${T}/999`)).statusCode).toBe(404);
    expect((await app.inject(`${T}/abc`)).statusCode).toBe(400);
  });
});

describe('listSeasons / listEpisodes', () => {
  it('lista temporadas e episódios com estado e reserva; 404 e paginação', async () => {
    const { app, db } = await makeApp();
    const e1 = seedEpisode(db, { episode: 1, state: 'ready' });
    const e2 = seedEpisode(db, { titleId: e1.titleId, episode: 2, withPlayable: false });
    seedEpisode(db, { titleId: e1.titleId, season: 2 });
    mediaDone(db, e1, { preview: true });

    const seasons = (await app.inject(`${T}/${e1.titleId}/seasons`)).json();
    expect(seasons.total).toBe(2);
    expect(seasons.items.map((s: { number: number }) => s.number)).toEqual([1, 2]);
    expect((await app.inject(`${T}/${e1.titleId}/seasons?page=2&pageSize=1`)).json().items).toHaveLength(1);
    expect((await app.inject(`${T}/999/seasons`)).statusCode).toBe(404);

    const eps = (await app.inject(`/api/v1/seasons/${e1.seasonId}/episodes`)).json();
    expect(eps.total).toBe(2);
    expect(eps.items[0]).toMatchObject({ id: e1.episodeId, playableId: e1.playableId, state: 'ready', previewUrl: `/media/${e1.playableId}/${e1.sourceId}/preview.mp4`, posterUrl: null });
    expect(eps.items[1]).toMatchObject({ id: e2.episodeId, playableId: null, state: null, previewUrl: null });
    expect((await app.inject('/api/v1/seasons/999/episodes')).statusCode).toBe(404);
    expect((await app.inject(`/api/v1/seasons/${e1.seasonId}/episodes?pageSize=0`)).statusCode).toBe(400);
  });
});

describe('updateEpisode', () => {
  const E = '/api/v1/episodes';
  it('atualiza e grava atividade', async () => {
    const { app, db, actorHeaders } = await makeApp();
    const { episodeId } = seedEpisode(db);
    const res = await app.inject({ method: 'PATCH', url: `${E}/${episodeId}`, headers: actorHeaders, payload: { name: 'Segredos', number: 5 } });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ name: 'Segredos', number: 5 });
    expect(activityOf(db)).toEqual([{ entity: 'episode', action: 'update', actor: 'Ana', summary: 'Episódio 5 "Segredos" atualizado' }]);
  });
  it('404, 400 sem ator, 400 de validação e 409 de número repetido', async () => {
    const { app, db, actorHeaders } = await makeApp();
    const a = seedEpisode(db, { episode: 1 });
    const b = seedEpisode(db, { titleId: a.titleId, episode: 2 });
    const patch = (id: number, payload: object, headers: Record<string, string> = actorHeaders) => app.inject({ method: 'PATCH', url: `${E}/${id}`, headers, payload });
    expect((await patch(999, { name: 'x' })).statusCode).toBe(404);
    expect((await patch(a.episodeId, { name: 'x' }, {})).statusCode).toBe(400);
    expect((await patch(a.episodeId, { number: -1 })).statusCode).toBe(400);
    const dup = await patch(b.episodeId, { number: 1 });
    expect(dup.statusCode).toBe(409);
    expect(dup.json().error.code).toBe('CONFLICT');
    expect(db.prepare('SELECT COUNT(*) n FROM activity').get()).toEqual({ n: 0 });
  });
});
