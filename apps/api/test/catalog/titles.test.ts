import { afterEach, describe, expect, it, vi } from 'vitest';
import { recordActivity } from '../../src/activity.js';
import { TITLE_INCLUDE } from '../../src/catalog/mappers.js';
import { closeApps, makeApp, seedEpisode, seedMovie, touch } from './helpers.js';
import type { Db } from '../../src/db/index.js';
import { isUniqueViolation, orConflict } from '../../src/catalog/conflict.js';
import { genreId } from '../../src/catalog/genres.js';

/** Nomes como a tela mostra (o título traz `{ id, name }`). */
const names = (list: { name: string }[]) => list.map((x) => x.name);
/** Nomes pt-BR dos gêneros gravados do título, na ordem. */
const genreNamesOf = async (db: Db, titleId: number) =>
  (await db.titleGenre.findMany({ where: { titleId }, orderBy: { position: 'asc' }, select: { genre: { select: { names: { where: { lang: 'pt-BR' } } } } } }))
    .map((g) => g.genre.names[0]?.name);

// recordActivity de verdade; `gravaEFalha` grava a atividade no cliente recebido e falha depois, como um erro no fim da transação
const real = vi.hoisted(() => ({ fn: undefined as undefined | typeof import('../../src/activity.js').recordActivity }));
vi.mock('../../src/activity.js', async (original) => {
  const m = await original<typeof import('../../src/activity.js')>();
  real.fn = m.recordActivity;
  return { ...m, recordActivity: vi.fn(m.recordActivity) };
});
const gravaEFalha = () => vi.mocked(recordActivity).mockImplementationOnce(async (tx, a) => {
  await real.fn!(tx, a);
  throw new Error('falha depois da atividade');
});

afterEach(closeApps);

const T = '/api/v1/titles';
/** O que a mídia grava na fonte quando o pôster/prévia ficam prontos (e só então). */
const mediaDone = (db: Db, s: { playableId: number | null; sourceId: number | null }, files: { poster?: boolean; preview?: boolean }) =>
  db.source.update({
    where: { id: s.sourceId! },
    data: {
      posterPath: files.poster ? `${s.playableId}/${s.sourceId}/poster.jpg` : null,
      previewPath: files.preview ? `${s.playableId}/${s.sourceId}/preview.mp4` : null,
    },
  });
/** link assinado de mídia (/s/<token>/<playable>/<source>/<arquivo>), como as leituras do catálogo entregam */
const signed = (playableId: number | null, sourceId: number | null, name: 'poster.jpg' | 'preview.mp4') =>
  expect.stringMatching(new RegExp(`^/s/[^/]+/${playableId}/${sourceId}/${name.replace('.', '\\.')}$`));
const activityOf = (db: Db) =>
  db.activity.findMany({ orderBy: { id: 'asc' }, select: { entity: true, action: true, actor: true, summary: true } });

describe('createTitle', () => {
  it('cria, normaliza imagens e grava atividade', async () => {
    const { app, db, actorHeaders } = await makeApp();
    const res = await app.inject({
      method: 'POST', url: T, headers: actorHeaders,
      payload: { kind: 'movie', name: 'Duna', year: 2021, genres: [{ name: 'Ficção' }], posterPath: '/abc_1.jpg', backdropPath: '/images/tmdb/w780/xyz.jpg' },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ name: 'Duna', posterUrl: '/images/tmdb/w500/abc_1.jpg', backdropUrl: '/images/tmdb/w780/xyz.jpg' });
    expect(names(res.json().genres)).toEqual(['Ficção']);
    expect(await db.title.findFirstOrThrow({ select: { posterPath: true, backdropPath: true } })).toEqual({ posterPath: 'tmdb/w500/abc_1.jpg', backdropPath: 'tmdb/w780/xyz.jpg' });
    expect(await activityOf(db)).toEqual([{ entity: 'title', action: 'create', actor: 'Ana', summary: 'Título "Duna" criado' }]);
  });
  it('fundo vindo do TMDB vira w1280', async () => {
    const { app, db, actorHeaders } = await makeApp();
    await app.inject({ method: 'POST', url: T, headers: actorHeaders, payload: { kind: 'movie', name: 'X', backdropPath: '/b.png' } });
    expect((await db.title.findFirstOrThrow()).backdropPath).toBe('tmdb/w1280/b.png');
  });
  it('401 sem sessão e nada gravado', async () => {
    const { app, db } = await makeApp();
    expect((await app.inject({ method: 'POST', url: T, payload: { kind: 'movie', name: 'X' } })).statusCode).toBe(401);
    expect(await db.title.count()).toBe(0);
  });
  it('400 com corpo inválido e com imagem fora do padrão (sem ficar nada gravado)', async () => {
    const { app, db, actorHeaders } = await makeApp();
    expect((await app.inject({ method: 'POST', url: T, headers: actorHeaders, payload: { kind: 'x', name: 'X' } })).statusCode).toBe(400);
    for (const posterPath of ['../x.jpg', 'http://evil/a.jpg', '/a/b.jpg', '/images/tmdb/w10/a.jpg', '/images/../a.jpg']) {
      const res = await app.inject({ method: 'POST', url: T, headers: actorHeaders, payload: { kind: 'movie', name: 'X', posterPath } });
      expect(res.statusCode, posterPath).toBe(400);
      expect(res.json().error.code).toBe('VALIDATION');
    }
    expect(await db.title.count()).toBe(0);
  });
  it('títulos: nome e nome original até 255 e gênero até 100 entram; acima → 400 nos dois bancos', async () => {
    const { app, db, actorHeaders } = await makeApp();
    const post = (payload: object) => app.inject({ method: 'POST', url: T, headers: actorHeaders, payload: { kind: 'movie', ...payload } });
    const ok = await post({ name: 'n'.repeat(255), originalName: 'o'.repeat(255), genres: [{ name: 'g'.repeat(100) }] });
    expect(ok.statusCode).toBe(200);
    for (const payload of [{ name: 'n'.repeat(256) }, { name: 'N', originalName: 'o'.repeat(256) }, { name: 'N', genres: [{ name: 'g'.repeat(101) }] }]) {
      const res = await post(payload);
      expect(res.statusCode, Object.keys(payload).join()).toBe(400);
      expect(res.json().error.code).toBe('VALIDATION');
    }
    const patch = await app.inject({ method: 'PATCH', url: `${T}/${ok.json().id}`, headers: actorHeaders, payload: { originalName: 'o'.repeat(256) } });
    expect(patch.statusCode).toBe(400);
    expect(await db.title.count()).toBe(1);
  });
});

describe('transação', () => {
  it('falha depois de gravar a atividade desfaz o título, os gêneros e a própria atividade', async () => {
    const { app, db, actorHeaders } = await makeApp();
    gravaEFalha();
    const res = await app.inject({ method: 'POST', url: T, headers: actorHeaders, payload: { kind: 'movie', name: 'X', genres: [{ name: 'A' }] } });
    expect(res.statusCode).toBe(500);
    expect(await db.title.count()).toBe(0);
    expect(await db.titleGenre.count()).toBe(0);
    expect(await db.activity.count()).toBe(0); // a atividade usa o mesmo tx
    const { titleId } = await seedMovie(db, { name: 'Antes', genres: ['G'] });
    gravaEFalha();
    const upd = await app.inject({ method: 'PATCH', url: `${T}/${titleId}`, headers: actorHeaders, payload: { name: 'Depois', genres: [{ name: 'H' }] } });
    expect(upd.statusCode).toBe(500);
    expect(await db.title.findUniqueOrThrow({ where: { id: titleId } })).toMatchObject({ name: 'Antes', nameFold: 'antes' });
    expect(await genreNamesOf(db, titleId)).toEqual(['G']);
    expect(await db.activity.count()).toBe(0);
  });
});

describe('updateTitle', () => {
  it('atualiza só o enviado, grava before/after', async () => {
    const { app, db, actorHeaders } = await makeApp();
    const { titleId } = await seedMovie(db, { name: 'Duna', year: 2021 });
    const res = await app.inject({ method: 'PATCH', url: `${T}/${titleId}`, headers: actorHeaders, payload: { name: 'Duna 2', overview: null, genres: [{ name: 'A' }], posterPath: '/p.webp' } });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ name: 'Duna 2', year: 2021, genres: [{ name: 'A' }], posterUrl: '/images/tmdb/w500/p.webp' });
    const act = await db.activity.findFirstOrThrow();
    expect(act.before).toMatchObject({ name: 'Duna' });
    expect(act.after).toMatchObject({ name: 'Duna 2', genres: [{ name: 'A' }] });
  });
  it('404, 401 sem sessão, 400 de validação', async () => {
    const { app, db, actorHeaders } = await makeApp();
    const { titleId } = await seedMovie(db);
    expect((await app.inject({ method: 'PATCH', url: `${T}/999`, headers: actorHeaders, payload: { name: 'x' } })).statusCode).toBe(404);
    expect((await app.inject({ method: 'PATCH', url: `${T}/${titleId}`, payload: { name: 'x' } })).statusCode).toBe(401);
    expect((await app.inject({ method: 'PATCH', url: `${T}/${titleId}`, headers: actorHeaders, payload: { name: '' } })).statusCode).toBe(400);
    expect((await app.inject({ method: 'PATCH', url: `${T}/${titleId}`, headers: actorHeaders, payload: { backdropPath: 'zzz' } })).statusCode).toBe(400);
    expect(await db.activity.count()).toBe(0);
  });
  it('409 ao trocar de grupo com playables; livre dentro do grupo ou sem playables', async () => {
    const { app, db, actorHeaders } = await makeApp();
    const { titleId } = await seedMovie(db);
    const patch = (id: number, kind: string) => app.inject({ method: 'PATCH', url: `${T}/${id}`, headers: actorHeaders, payload: { kind } });
    const res = await patch(titleId, 'series');
    expect(res.statusCode).toBe(409);
    expect(res.json().error.code).toBe('CONFLICT');
    expect((await patch(titleId, 'other')).statusCode).toBe(200);
    const empty = (await app.inject({ method: 'POST', url: T, headers: actorHeaders, payload: { kind: 'movie', name: 'V' } })).json();
    expect((await patch(empty.id, 'series')).statusCode).toBe(200);
    // o formato anime saiu do contrato (virou a categoria Anime)
    expect((await patch(empty.id, 'anime')).statusCode).toBe(400);
  });
  it('categorias: grava por id, devolve com slug e nome; id inexistente → 404 sem gravar', async () => {
    const { app, db, actorHeaders } = await makeApp();
    const { titleId } = await seedMovie(db);
    const anime = await db.category.findUniqueOrThrow({ where: { slug: 'anime' } });
    const patch = (categories: number[]) => app.inject({ method: 'PATCH', url: `${T}/${titleId}`, headers: actorHeaders, payload: { categories } });
    const res = await patch([anime.id, anime.id]);
    expect(res.statusCode).toBe(200);
    expect(res.json().categories).toEqual([{ id: anime.id, slug: 'anime', name: 'Anime' }]);
    expect((await patch([anime.id, 9999])).statusCode).toBe(404);
    expect(await db.titleCategory.count()).toBe(1);
    expect((await app.inject({ url: `${T}?category=anime`, headers: actorHeaders })).json().total).toBe(1);
    expect((await app.inject({ url: `${T}?category=documentario`, headers: actorHeaders })).json().total).toBe(0);
  });
  it('gêneros: id da semente ou nome novo (criado em pt-BR); id inexistente → 404', async () => {
    const { app, db, actorHeaders } = await makeApp();
    const { titleId } = await seedMovie(db);
    const drama = await genreId(db, 'Drama');
    const patch = (genres: unknown[]) => app.inject({ method: 'PATCH', url: `${T}/${titleId}`, headers: actorHeaders, payload: { genres } });
    const res = await patch([drama, { name: 'Cyberpunk' }, { name: 'drama' }]);
    expect(res.statusCode).toBe(200);
    expect(names(res.json().genres)).toEqual(['Drama', 'Cyberpunk']);
    expect((await db.genreName.findFirstOrThrow({ where: { name: 'Cyberpunk' } })).lang).toBe('pt-BR');
    expect((await patch([9999])).statusCode).toBe(404);
    expect(await genreNamesOf(db, titleId)).toEqual(['Drama', 'Cyberpunk']);
  });
});

describe('listTitles', () => {
  it('filtra por kind, genre, q (com curingas escapados) e year; pagina', async () => {
    const { app, db, actorHeaders } = await makeApp();
    await seedMovie(db, { name: 'Duna', year: 2021, genres: ['Ficção', 'Aventura'] });
    await seedMovie(db, { name: 'alien', year: 1979, genres: ['Terror'] });
    await seedMovie(db, { name: '100% Lobo', year: null, kind: 'other' });
    await seedMovie(db, { name: 'Lobo_x', year: 2020 });
    const list = async (qs: string) => (await app.inject({ url: `${T}?${qs}`, headers: actorHeaders })).json() as { items: { name: string }[]; total: number };
    expect((await list('kind=other')).items.map((i) => i.name)).toEqual(['100% Lobo']);
    expect((await list(`genre=${await genreId(db, 'Terror')}`)).items.map((i) => i.name)).toEqual(['alien']);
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
  it('títulos: gênero que se repete em outro título filtra pelos dois', async () => {
    const { app, db, actorHeaders } = await makeApp();
    await seedMovie(db, { name: 'Duna', genres: ['Ficção', 'Aventura'] });
    await seedMovie(db, { name: 'Matrix', genres: ['Ação', 'Ficção'] });
    await seedMovie(db, { name: 'Alien', genres: ['Terror'] });
    const list = async (qs: string) => (await app.inject({ url: `${T}?${qs}`, headers: actorHeaders })).json() as { items: { name: string }[]; total: number };
    const ficcao = await list(`genre=${await genreId(db, 'Ficção')}`);
    expect(ficcao.items.map((i) => i.name)).toEqual(['Duna', 'Matrix']);
    expect(ficcao.total).toBe(2);
    expect((await list(`genre=${await genreId(db, 'Terror')}`)).items.map((i) => i.name)).toEqual(['Alien']);
    expect((await list('genre=9999')).total).toBe(0);
  });
  it('títulos: gêneros voltam na ordem gravada', async () => {
    const { app, db, actorHeaders } = await makeApp();
    const created = (await app.inject({ method: 'POST', url: T, headers: actorHeaders, payload: { kind: 'movie', name: 'X', genres: [{ name: 'Zebra' }, { name: 'Ação' }, { name: 'Drama' }] } })).json();
    expect(names(created.genres)).toEqual(['Zebra', 'Ação', 'Drama']);
    expect(names((await app.inject({ url: `${T}/${created.id}`, headers: actorHeaders })).json().genres)).toEqual(['Zebra', 'Ação', 'Drama']);
    expect(names((await app.inject({ url: T, headers: actorHeaders })).json().items[0].genres)).toEqual(['Zebra', 'Ação', 'Drama']);
    const [drama, zebra] = [await genreId(db, 'Drama'), await genreId(db, 'Zebra')];
    const upd = (await app.inject({ method: 'PATCH', url: `${T}/${created.id}`, headers: actorHeaders, payload: { genres: [drama, zebra] } })).json();
    expect(names(upd.genres)).toEqual(['Drama', 'Zebra']);
    expect(await genreNamesOf(db, created.id)).toEqual(['Drama', 'Zebra']);
  });
  it('títulos: a ordem vem de position, não da ordem de inserção nem do id', async () => {
    const { app, db, actorHeaders } = await makeApp();
    const { titleId } = await seedMovie(db, { name: 'Ordem' });
    // posição 1 entra antes da 0 (id menor para a posição maior)
    await db.titleGenre.create({ data: { titleId, position: 1, genreId: await genreId(db, 'Segundo') } });
    await db.titleGenre.create({ data: { titleId, position: 0, genreId: await genreId(db, 'Primeiro') } });
    expect(names((await app.inject({ url: `${T}/${titleId}`, headers: actorHeaders })).json().genres)).toEqual(['Primeiro', 'Segundo']);
    expect(names((await app.inject({ url: T, headers: actorHeaders })).json().items[0].genres)).toEqual(['Primeiro', 'Segundo']);
    // o índice único (title_id, position) já devolve nessa ordem por acaso; o contrato é o orderBy explícito
    expect(TITLE_INCLUDE.genres.orderBy).toEqual({ position: 'asc' });
  });
  it('títulos: o filtro de gênero é pelo id (o nome muda com o idioma); texto no lugar do id → 400', async () => {
    const { app, db, actorHeaders } = await makeApp();
    await seedMovie(db, { name: 'Duna', genres: ['Ficção'] });
    const res = async (genre: string) => app.inject({ url: `${T}?genre=${encodeURIComponent(genre)}`, headers: actorHeaders });
    expect((await (await res(String(await genreId(db, 'Ficção')))).json()).total).toBe(1);
    expect((await res(String(await genreId(db, 'Drama')))).json().total).toBe(0);
    expect((await res('Ficção')).statusCode).toBe(400);
  });
  it('ordena e busca ignorando acento e caixa', async () => {
    const { app, db, actorHeaders } = await makeApp();
    for (const name of ['Zorro', 'Étoile', 'Ação', 'avatar', 'Órfãos', 'banana']) await seedMovie(db, { name });
    const names = async (qs: string) => (await app.inject({ url: `${T}?${qs}`, headers: actorHeaders })).json().items.map((i: { name: string }) => i.name);
    expect(await names('')).toEqual(['Ação', 'avatar', 'banana', 'Étoile', 'Órfãos', 'Zorro']);
    expect(await names('q=acao')).toEqual(['Ação']);
    expect(await names('q=%C3%81%C3%87%C3%83O')).toEqual(['Ação']);
  });
  it('409 ao trocar série com temporadas (sem vídeo) para filme', async () => {
    const { app, db, actorHeaders } = await makeApp();
    const { titleId } = await seedEpisode(db, { withPlayable: false });
    const res = await app.inject({ method: 'PATCH', url: `${T}/${titleId}`, headers: actorHeaders, payload: { kind: 'movie' } });
    expect(res.statusCode).toBe(409);
  });
  it('400 com query inválida', async () => {
    const { app, actorHeaders } = await makeApp();
    expect((await app.inject({ url: `${T}?kind=zzz`, headers: actorHeaders })).statusCode).toBe(400);
    expect((await app.inject({ url: `${T}?pageSize=1000`, headers: actorHeaders })).statusCode).toBe(400);
  });
  it('pôster de reserva e prévia vêm do primeiro playable com original', async () => {
    const { app, db, dataDir, actorHeaders } = await makeApp();
    const { titleId, playableId, sourceId } = await seedMovie(db, { name: 'Sem pôster' });
    const { titleId: other } = await seedMovie(db, { name: 'Com pôster', posterPath: 'tmdb/w500/p.jpg' });
    let items = (await app.inject({ url: T, headers: actorHeaders })).json().items as { id: number; posterUrl: string | null; previewUrl: string | null }[];
    expect(items.find((i) => i.id === titleId)).toMatchObject({ posterUrl: null, previewUrl: null });
    // arquivo no disco sem o registro da mídia (truncado, ou o FFmpeg ainda escrevendo) não vira URL
    touch(dataDir, `media/${playableId}/${sourceId}/poster.jpg`);
    touch(dataDir, `media/${playableId}/${sourceId}/preview.mp4`);
    items = (await app.inject({ url: T, headers: actorHeaders })).json().items;
    expect(items.find((i) => i.id === titleId)).toMatchObject({ posterUrl: null, previewUrl: null });
    await mediaDone(db, { playableId, sourceId }, { poster: true, preview: true });
    items = (await app.inject({ url: T, headers: actorHeaders })).json().items;
    expect(items.find((i) => i.id === titleId)).toMatchObject({
      posterUrl: signed(playableId, sourceId, 'poster.jpg'), previewUrl: signed(playableId, sourceId, 'preview.mp4'),
    });
    expect(items.find((i) => i.id === other)!.posterUrl).toBe('/images/tmdb/w500/p.jpg');
  });
  it('série usa o episódio de menor temporada/número', async () => {
    const { app, db, actorHeaders } = await makeApp();
    const e2 = await seedEpisode(db, { season: 1, episode: 2 });
    const e1 = await seedEpisode(db, { titleId: e2.titleId, season: 1, episode: 1 });
    await mediaDone(db, e1, { preview: true });
    await mediaDone(db, e2, { preview: true });
    const item = (await app.inject({ url: T, headers: actorHeaders })).json().items[0];
    expect(item.previewUrl).toEqual(signed(e1.playableId, e1.sourceId, 'preview.mp4'));
  });
});

describe('getTitle', () => {
  it('devolve playables ordenados com fonte original, estado e reserva', async () => {
    const { app, db, actorHeaders } = await makeApp();
    const e2 = await seedEpisode(db, { season: 1, episode: 2, state: 'ready' });
    const e1 = await seedEpisode(db, { titleId: e2.titleId, season: 1, episode: 1 });
    const s2 = await seedEpisode(db, { titleId: e2.titleId, season: 2, episode: 1 });
    await mediaDone(db, e2, { poster: true });
    const res = await app.inject({ url: `${T}/${e2.titleId}`, headers: actorHeaders });
    expect(res.statusCode).toBe(200);
    const { playables } = res.json();
    expect(playables.map((p: { id: number }) => p.id)).toEqual([e1.playableId, e2.playableId, s2.playableId]);
    expect(playables[1]).toEqual({
      id: e2.playableId, episodeId: e2.episodeId, originalSourceId: e2.sourceId, originalState: 'ready',
      posterUrl: signed(e2.playableId, e2.sourceId, 'poster.jpg'), previewUrl: null,
    });
    expect(playables[0]).toMatchObject({ originalState: 'queued', posterUrl: null });
  });
  it('filme vem antes de episódios e 404 quando não existe', async () => {
    const { app, db, actorHeaders } = await makeApp();
    const m = await seedMovie(db);
    const res = await app.inject({ url: `${T}/${m.titleId}`, headers: actorHeaders });
    expect(res.json().playables).toHaveLength(1);
    expect((await app.inject({ url: `${T}/999`, headers: actorHeaders })).statusCode).toBe(404);
    expect((await app.inject({ url: `${T}/abc`, headers: actorHeaders })).statusCode).toBe(400);
  });
});

describe('listSeasons / listEpisodes', () => {
  it('lista temporadas e episódios com estado e reserva; 404 e paginação', async () => {
    const { app, db, actorHeaders } = await makeApp();
    const e1 = await seedEpisode(db, { episode: 1, state: 'ready' });
    const e2 = await seedEpisode(db, { titleId: e1.titleId, episode: 2, withPlayable: false });
    await seedEpisode(db, { titleId: e1.titleId, season: 2 });
    await mediaDone(db, e1, { preview: true });

    const seasons = (await app.inject({ url: `${T}/${e1.titleId}/seasons`, headers: actorHeaders })).json();
    expect(seasons.total).toBe(2);
    expect(seasons.items.map((s: { number: number }) => s.number)).toEqual([1, 2]);
    expect((await app.inject({ url: `${T}/${e1.titleId}/seasons?page=2&pageSize=1`, headers: actorHeaders })).json().items).toHaveLength(1);
    expect((await app.inject({ url: `${T}/999/seasons`, headers: actorHeaders })).statusCode).toBe(404);

    const eps = (await app.inject({ url: `/api/v1/seasons/${e1.seasonId}/episodes`, headers: actorHeaders })).json();
    expect(eps.total).toBe(2);
    expect(eps.items[0]).toMatchObject({ id: e1.episodeId, playableId: e1.playableId, state: 'ready', previewUrl: signed(e1.playableId, e1.sourceId, 'preview.mp4'), posterUrl: null });
    expect(eps.items[1]).toMatchObject({ id: e2.episodeId, playableId: null, state: null, previewUrl: null });
    expect((await app.inject({ url: '/api/v1/seasons/999/episodes', headers: actorHeaders })).statusCode).toBe(404);
    expect((await app.inject({ url: `/api/v1/seasons/${e1.seasonId}/episodes?pageSize=0`, headers: actorHeaders })).statusCode).toBe(400);
  });

  it('cada temporada traz quantos episódios têm arquivo: só a fonte original conta', async () => {
    const { app, db, actorHeaders } = await makeApp();
    const t = new Date();
    // T1: um episódio sem playable e outro com playable que só tem fonte `custom` (não tem arquivo original)
    const e1 = await seedEpisode(db, { season: 1, episode: 1, withPlayable: false });
    const e2 = await seedEpisode(db, { titleId: e1.titleId, season: 1, episode: 2, withPlayable: false });
    const { id: playableId } = await db.playable.create({ data: { titleId: e1.titleId, episodeId: e2.episodeId, createdAt: t, updatedAt: t } });
    await db.source.create({ data: { playableId, role: 'custom', slot: '720p', path: `originals/${playableId}/2.mp4`, size: 1n, createdAt: t, updatedAt: t } });
    // T2: temporada sem episódios
    await db.season.create({ data: { titleId: e1.titleId, number: 2, createdAt: t, updatedAt: t } });
    // T3 (o par positivo): dois episódios com original e um sem playable
    await seedEpisode(db, { titleId: e1.titleId, season: 3, episode: 1 });
    await seedEpisode(db, { titleId: e1.titleId, season: 3, episode: 2, state: 'ready' });
    await seedEpisode(db, { titleId: e1.titleId, season: 3, episode: 3, withPlayable: false });
    // outro título: as contagens não vazam entre títulos
    await seedEpisode(db, { name: 'Outra', season: 1, episode: 1 });

    const { items } = (await app.inject({ url: `${T}/${e1.titleId}/seasons`, headers: actorHeaders })).json();
    expect(items.map((s: { number: number; episodesWithFile: number }) => [s.number, s.episodesWithFile])).toEqual([[1, 0], [2, 0], [3, 2]]);
    // a contagem vem na página pedida, não só na primeira
    expect((await app.inject({ url: `${T}/${e1.titleId}/seasons?page=3&pageSize=1`, headers: actorHeaders })).json().items[0]).toMatchObject({ number: 3, episodesWithFile: 2 });
  });
});

describe('updateEpisode', () => {
  const E = '/api/v1/episodes';
  it('atualiza e grava atividade', async () => {
    const { app, db, actorHeaders } = await makeApp();
    const { episodeId } = await seedEpisode(db);
    const res = await app.inject({ method: 'PATCH', url: `${E}/${episodeId}`, headers: actorHeaders, payload: { name: 'Segredos', number: 5 } });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ name: 'Segredos', number: 5 });
    expect(await activityOf(db)).toEqual([{ entity: 'episode', action: 'update', actor: 'Ana', summary: 'Episódio 5 "Segredos" atualizado' }]);
  });
  it('temporada repetida → 409', async () => {
    const { app, db } = await makeApp();
    await app.ready(); // sem pedido, o close() dispararia o ready junto com a remoção da pasta
    const { titleId } = await seedEpisode(db);
    const err = await db.season.create({ data: { titleId, number: 1, createdAt: new Date(), updatedAt: new Date() } }).catch((e: unknown) => e);
    expect(isUniqueViolation(err)).toBe(true);
    const conflito = await orConflict('Temporada repetida', async () => { throw err; }).catch((e: unknown) => e);
    expect(conflito).toMatchObject({ status: 409, code: 'CONFLICT', message: 'Temporada repetida' });
  });
  it('404, 401 sem sessão, 400 de validação e 409 de número repetido', async () => {
    const { app, db, actorHeaders } = await makeApp();
    const a = await seedEpisode(db, { episode: 1 });
    const b = await seedEpisode(db, { titleId: a.titleId, episode: 2 });
    const patch = (id: number, payload: object, headers: Record<string, string> = actorHeaders) => app.inject({ method: 'PATCH', url: `${E}/${id}`, headers, payload });
    expect((await patch(999, { name: 'x' })).statusCode).toBe(404);
    expect((await patch(a.episodeId, { name: 'x' }, {})).statusCode).toBe(401);
    expect((await patch(a.episodeId, { number: -1 })).statusCode).toBe(400);
    const dup = await patch(b.episodeId, { number: 1 });
    expect(dup.statusCode).toBe(409);
    expect(dup.json().error.code).toBe('CONFLICT');
    expect(dup.json().error.message).toBe('Já existe um episódio com esse número na temporada');
    expect(await db.activity.count()).toBe(0);
  });
});
