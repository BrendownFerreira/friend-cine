import { mkdtempSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { buildApp } from '../../src/app.js';
import { loadConfig } from '../../src/config.js';
import { createTmdbClient } from '../../src/tmdb/client.js';
import { tmdbRoutes } from '../../src/tmdb/routes.js';
import { adminSession } from '../auth.helpers.js';
import { testDb } from '../db.helpers.js';

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
const movie = { id: 1, title: 'Filme', original_title: 'Movie', release_date: '2010-05-01', overview: '', poster_path: '/p.jpg' };
const show = { id: 2, name: 'Série', original_name: 'Show', first_air_date: '2012-01-01', overview: 'Sinopse', poster_path: null };

let open: Awaited<ReturnType<typeof buildApp>> | undefined;
let openDb: Awaited<ReturnType<typeof testDb>> | undefined;
/** cookie de admin do último app montado (as buscas no TMDB pedem catalog.write) */
let auth: Record<string, string> = {};
afterEach(async () => {
  await open?.close();
  await openDb?.$disconnect();
  open = undefined;
  openDb = undefined;
});

const make = async (fetchImpl: typeof fetch, apiKey?: string) => {
  const tmdb = createTmdbClient({ apiKey, fetch: fetchImpl });
  const app = (open = await buildApp({
    config: loadConfig({ DATA_DIR: mkdtempSync(path.join(os.tmpdir(), 'fc-')), LOG_LEVEL: 'silent' }),
    db: (openDb = await testDb()),
  }));
  tmdbRoutes(app, tmdb);
  auth = (await adminSession(app, openDb!)).headers;
  return { app, tmdb };
};
const urlOf = (f: ReturnType<typeof vi.fn>, i = 0) => new URL(String(f.mock.calls[i]![0]));

describe('tmdb', () => {
  const colecao = { id: 131635, name: 'Jogos Vorazes: Coleção', poster_path: '/c.jpg', backdrop_path: null };

  it('detalhe do filme traz coleção e palavras-chave', async () => {
    const f = vi.fn(async () => json({ ...movie, belongs_to_collection: colecao, keywords: { keywords: [{ id: 4565, name: 'dystopia' }, null, { name: 'sem id' }] } }));
    const { app } = await make(f as never, 'k3y');
    const d = (await app.inject({ url: '/api/v1/tmdb/movie/1', headers: auth })).json();
    expect(d.collection).toEqual({ tmdbId: 131635, name: 'Jogos Vorazes: Coleção', posterPath: '/c.jpg', backdropPath: null });
    expect(d.keywords).toEqual([{ tmdbId: 4565, name: 'dystopia', tagId: null, tagName: null }]);
    expect(d.suggested).toEqual({ categoryIds: [], genreIds: [] });
    expect(urlOf(f).searchParams.get('append_to_response')).toBe('keywords,release_dates,credits,videos,images');
  });

  it('série lê keywords.results e não tem coleção', async () => {
    const f = vi.fn(async () => json({ ...show, keywords: { results: [{ id: 7, name: 'time travel' }] } }));
    const { app } = await make(f as never, 'k3y');
    const d = (await app.inject({ url: '/api/v1/tmdb/tv/2', headers: auth })).json();
    expect(d.collection).toBeNull();
    expect(d.keywords).toEqual([{ tmdbId: 7, name: 'time travel', tagId: null, tagName: null }]);
  });

  it('palavra-chave ligada a uma tag traz o id e o nome pt-BR dela', async () => {
    const f = vi.fn(async () => json({ ...movie, keywords: { keywords: [{ id: 4565, name: 'dystopia' }] } }));
    const { app } = await make(f as never, 'k3y');
    const tag = await openDb!.tag.create({
      data: {
        createdAt: new Date(), keywords: { create: { tmdbKeywordId: 4565 } },
        names: { create: [{ lang: 'en', name: 'dystopia', nameFold: 'dystopia' }, { lang: 'pt-BR', name: 'Distopia', nameFold: 'distopia' }] },
      },
    });
    expect((await app.inject({ url: '/api/v1/tmdb/movie/1', headers: auth })).json().keywords[0]).toMatchObject({ tagId: tag.id, tagName: 'Distopia' });
  });

  it('sugere categorias e gêneros do catálogo por ids; id do TMDB sem gênero no catálogo não sugere nem cria', async () => {
    const f = vi.fn(async () => json({ ...movie, original_language: 'ja', genres: [{ id: 16, name: 'Animação' }, { id: 10759, name: 'Ação e Aventura' }, { id: 10770, name: 'Cinema TV' }] }));
    const { app } = await make(f as never, 'k3y');
    const antes = await openDb!.genre.count();
    const d = (await app.inject({ url: '/api/v1/tmdb/movie/1', headers: auth })).json();
    const bySlug = async (slugs: string[]) => (await openDb!.genre.findMany({ where: { slug: { in: slugs } } })).map((g) => g.id).sort();
    const anime = await openDb!.category.findUniqueOrThrow({ where: { slug: 'anime' } });
    expect(d.suggested.categoryIds).toEqual([anime.id]);
    expect([...d.suggested.genreIds].sort()).toEqual(await bySlug(['animacao', 'acao', 'aventura']));
    expect(await openDb!.genre.count()).toBe(antes);
  });

  it('descarta item fora do contrato, corpo nulo vira lista vazia e runtime 0 vira null', async () => {
    const f = vi.fn(async (u: URL) =>
      String(u).includes('/search/') ? json({ results: [null, { ...movie, id: undefined }, { ...movie, id: 1.5 }, movie] })
      : json({ ...movie, runtime: 0, genres: [null, { name: 'Sem id' }, { id: 18, name: 'Drama' }] }));
    const { app } = await make(f as never, 'k3y');
    const s = await app.inject({ url: '/api/v1/tmdb/search?q=filme&kind=movie', headers: auth });
    expect(s.statusCode).toBe(200);
    expect(s.json().items.map((i: { tmdbId: number }) => i.tmdbId)).toEqual([1]);
    const d = await app.inject({ url: '/api/v1/tmdb/movie/1', headers: auth });
    expect(d.json()).toMatchObject({ runtime: null, genres: [{ tmdbId: 18, name: 'Drama' }] });
    const g = vi.fn(async () => new Response('null'));
    const { app: app2 } = await make(g as never, 'k3y');
    expect((await app2.inject({ url: '/api/v1/tmdb/search?q=x', headers: auth })).json()).toEqual({ items: [] });
  });

  it('busca filme com ano e mapeia', async () => {
    const f = vi.fn(async () => json({ results: [movie] }));
    const { app } = await make(f as never, 'k3y');
    const res = await app.inject({ url: '/api/v1/tmdb/search?q=filme&kind=movie&year=2010', headers: auth });
    expect(res.json().items).toEqual([
      { tmdbId: 1, tmdbKind: 'movie', name: 'Filme', originalName: 'Movie', year: 2010, overview: null, posterPath: '/p.jpg' },
    ]);
    const u = urlOf(f);
    expect(u.pathname).toBe('/3/search/movie');
    expect(u.searchParams.get('year')).toBe('2010');
    expect(u.searchParams.get('language')).toBe('pt-BR');
    expect(u.searchParams.get('api_key')).toBe('k3y');
  });

  it('busca série usa first_air_date_year', async () => {
    const f = vi.fn(async () => json({ results: [show] }));
    const { tmdb } = await make(f as never, 'k3y');
    const r = await tmdb.search('serie', { kind: 'tv', year: 2012 });
    expect(r[0]).toMatchObject({ tmdbKind: 'tv', name: 'Série', originalName: 'Show', year: 2012, overview: 'Sinopse', posterPath: null });
    expect(urlOf(f).searchParams.get('first_air_date_year')).toBe('2012');
  });

  it('multi filtra media_type e ano localmente', async () => {
    const f = vi.fn(async () =>
      json({ results: [{ ...movie, media_type: 'movie' }, { ...show, media_type: 'tv' }, { id: 3, name: 'Fulano', media_type: 'person' }] }),
    );
    const { tmdb } = await make(f as never, 'k3y');
    expect((await tmdb.search('x')).map((r) => r.tmdbId)).toEqual([1, 2]);
    expect(urlOf(f).pathname).toBe('/3/search/multi');
    expect((await tmdb.search('x', { year: 2012 })).map((r) => r.tmdbId)).toEqual([2]);
  });

  it('detalhes de filme e de série', async () => {
    const f = vi
      .fn()
      .mockResolvedValueOnce(json({ ...movie, runtime: 120, genres: [{ id: 1, name: 'Ação' }], backdrop_path: '/b.jpg', original_language: 'en' }))
      .mockResolvedValueOnce(json({ ...show, episode_run_time: [45], genres: [] }));
    const { app } = await make(f as never, 'k3y');
    const m = await app.inject({ url: '/api/v1/tmdb/movie/1', headers: auth });
    expect(m.json()).toMatchObject({ tmdbId: 1, genres: [{ tmdbId: 1, name: 'Ação' }], originalLanguage: 'en', runtime: 120, backdropPath: '/b.jpg' });
    const t = await app.inject({ url: '/api/v1/tmdb/tv/2', headers: auth });
    expect(t.json()).toMatchObject({ tmdbId: 2, tmdbKind: 'tv', originalLanguage: null, runtime: 45, backdropPath: null });
  });

  it('cacheia por URL e só sucesso', async () => {
    const f = vi.fn(async () => json({ results: [movie] }));
    const { tmdb } = await make(f as never, 'k3y');
    await tmdb.search('a', { kind: 'movie' });
    await tmdb.search('a', { kind: 'movie' });
    expect(f).toHaveBeenCalledTimes(1);
    f.mockResolvedValueOnce(json({}, 500));
    await expect(tmdb.search('b', { kind: 'movie' })).rejects.toMatchObject({ status: 503 });
    await tmdb.search('b', { kind: 'movie' });
    expect(f).toHaveBeenCalledTimes(3);
  });

  it('limite de entradas descarta a mais antiga', async () => {
    const f = vi.fn(async () => json({ results: [] }));
    const tmdb = createTmdbClient({ apiKey: 'k', fetch: f as never, maxEntries: 1 });
    await tmdb.search('a', { kind: 'tv' });
    await tmdb.search('b', { kind: 'tv' });
    await tmdb.search('a', { kind: 'tv' });
    expect(f).toHaveBeenCalledTimes(3);
  });

  it('token v4 vai em Bearer, sem api_key', async () => {
    const f = vi.fn(async () => json({ results: [] }));
    const { tmdb } = await make(f as never, 'eyJabc');
    await tmdb.search('x');
    expect(((f.mock.calls[0] as unknown as [unknown, { headers: Record<string, string> }])[1].headers.Authorization)).toBe('Bearer eyJabc');
    expect(urlOf(f).searchParams.has('api_key')).toBe(false);
  });

  it('sem chave: 503 TMDB_UNAVAILABLE e não chama fetch', async () => {
    const f = vi.fn();
    const { app, tmdb } = await make(f as never, undefined);
    expect(tmdb.available).toBe(false);
    const res = await app.inject({ url: '/api/v1/tmdb/search?q=x', headers: auth });
    expect(res.statusCode).toBe(503);
    expect(res.json().error.code).toBe('TMDB_UNAVAILABLE');
    expect(f).not.toHaveBeenCalled();
  });

  it('500, 401 e erro de rede viram 503; 404 vira 404', async () => {
    const f = vi.fn();
    const { app } = await make(f as never, 'k3y');
    f.mockResolvedValueOnce(json({}, 500));
    expect((await app.inject({ url: '/api/v1/tmdb/movie/1', headers: auth })).statusCode).toBe(503);
    f.mockResolvedValueOnce(json({}, 401));
    expect((await app.inject({ url: '/api/v1/tmdb/movie/1', headers: auth })).statusCode).toBe(503);
    f.mockRejectedValueOnce(new Error('rede'));
    expect((await app.inject({ url: '/api/v1/tmdb/movie/1', headers: auth })).json().error.code).toBe('TMDB_UNAVAILABLE');
    f.mockResolvedValueOnce(json({}, 404));
    const nf = await app.inject({ url: '/api/v1/tmdb/movie/1', headers: auth });
    expect(nf.statusCode).toBe(404);
    expect(nf.json().error.code).toBe('NOT_FOUND');
  });

  it('query e params inválidos dão 400', async () => {
    const { app } = await make(vi.fn() as never, 'k3y');
    expect((await app.inject({ url: '/api/v1/tmdb/search', headers: auth })).statusCode).toBe(400);
    expect((await app.inject({ url: '/api/v1/tmdb/search?q=x&kind=anime', headers: auth })).statusCode).toBe(400);
    expect((await app.inject({ url: '/api/v1/tmdb/movie/abc', headers: auth })).statusCode).toBe(400);
  });

  it('temporada traz episódios com nome, sinopse, imagem e data', async () => {
    const f = vi.fn(async () =>
      json({
        season_number: 1, name: 'Temporada 1', overview: 'S', poster_path: '/s.jpg',
        episodes: [{ episode_number: 1, name: 'Ep', overview: 'O', still_path: '/e.jpg', air_date: '2022-09-13' }, { episode_number: 'x' }],
      }),
    );
    const { tmdb } = await make(f as never, 'k3y');
    expect(await tmdb.season(105248, 1)).toEqual({
      number: 1, name: 'Temporada 1', overview: 'S', posterPath: '/s.jpg',
      episodes: [{ number: 1, name: 'Ep', overview: 'O', stillPath: '/e.jpg', airDate: '2022-09-13' }],
    });
    expect(urlOf(f).pathname).toBe('/3/tv/105248/season/1');
    expect(urlOf(f).searchParams.get('language')).toBe('pt-BR');
  });

  it('temporada em inglês pede language=en-US', async () => {
    const f = vi.fn(async () => json({ season_number: 1, episodes: [] }));
    const { tmdb } = await make(f as never, 'k3y');
    await tmdb.season(105248, 1, 'en-US');
    expect(urlOf(f).searchParams.get('language')).toBe('en-US');
  });

  it('temporada não usa o cache', async () => {
    const f = vi.fn(async () => json({ season_number: 1, episodes: [] }));
    const { tmdb } = await make(f as never, 'k3y');
    await tmdb.season(105248, 1);
    await tmdb.season(105248, 1);
    expect(f).toHaveBeenCalledTimes(2);
  });

  it('lista de temporadas da série', async () => {
    const f = vi.fn(async () => json({ ...show, seasons: [{ season_number: 0 }, { season_number: 1 }, { season_number: null }] }));
    const { tmdb } = await make(f as never, 'k3y');
    expect(await tmdb.tvSeasons(2)).toEqual([{ number: 0 }, { number: 1 }]);
    expect(urlOf(f).pathname).toBe('/3/tv/2');
  });

  it('lista de temporadas não usa o cache', async () => {
    const f = vi.fn(async () => json({ ...show, seasons: [] }));
    const { tmdb } = await make(f as never, 'k3y');
    await tmdb.tvSeasons(2);
    await tmdb.tvSeasons(2);
    expect(f).toHaveBeenCalledTimes(2);
  });
});
