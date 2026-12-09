import { mkdtempSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { IMDB_UNKNOWN } from '@friend-cine/shared';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { buildApp } from '../../src/app.js';
import { loadConfig } from '../../src/config.js';
import { createTmdbClient } from '../../src/tmdb/client.js';
import { tmdbRoutes } from '../../src/tmdb/routes.js';
import { adminSession } from '../auth.helpers.js';
import { testDb } from '../db.helpers.js';

// respostas do TMDB medidas em 2026-12-08 (desenho do id forçado), reduzidas aos campos lidos
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
const serie = { id: 1409, name: 'Filhos da Anarquia', original_name: 'Sons of Anarchy', first_air_date: '2008-09-03', overview: 'Sinopse', poster_path: '/s.jpg' };
const vazio = { movie_results: [], person_results: [], tv_results: [], tv_episode_results: [], tv_season_results: [] };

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
  const app = (open = await buildApp({
    config: loadConfig({ DATA_DIR: mkdtempSync(path.join(os.tmpdir(), 'fc-')), LOG_LEVEL: 'silent' }),
    db: (openDb = await testDb()),
  }));
  tmdbRoutes(app, createTmdbClient({ apiKey, fetch: fetchImpl }));
  auth = (await adminSession(app, openDb!)).headers;
  return app;
};
const urlOf = (f: ReturnType<typeof vi.fn>, i = 0) => new URL(String(f.mock.calls[i]![0]));

describe('tmdb: busca pelo id do IMDb', () => {
  it('série: tv_results vira o resultado da série', async () => {
    const f = vi.fn(async () => json({ ...vazio, tv_results: [serie] }));
    const app = await make(f as never, 'k3y');
    const res = await app.inject({ url: '/api/v1/tmdb/find/tt1124373', headers: auth });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({
      imdbId: 'tt1124373',
      tmdb: { tmdbId: 1409, tmdbKind: 'tv', name: 'Filhos da Anarquia', originalName: 'Sons of Anarchy', year: 2008, overview: 'Sinopse', posterPath: '/s.jpg' },
      season: null, episode: null, episodeName: null,
    });
    expect(urlOf(f).pathname).toBe('/3/find/tt1124373');
    expect(urlOf(f).searchParams.get('external_source')).toBe('imdb_id');
  });

  it('episódio: busca a série pelo show_id e traz temporada e episódio', async () => {
    const f = vi.fn(async (u: string | URL) =>
      new URL(String(u)).pathname === '/3/tv/1409'
        ? json(serie)
        : json({ ...vazio, tv_episode_results: [{ id: 63924, name: 'Piloto', show_id: 1409, season_number: 1, episode_number: 1 }] }));
    const app = await make(f as never, 'k3y');
    const d = (await app.inject({ url: '/api/v1/tmdb/find/tt1284388', headers: auth })).json();
    expect(d.tmdb.tmdbId).toBe(1409);
    expect(d.tmdb.name).toBe('Filhos da Anarquia');
    expect(d).toMatchObject({ imdbId: 'tt1284388', season: 1, episode: 1, episodeName: 'Piloto' });
    expect(urlOf(f, 1).pathname).toBe('/3/tv/1409');
  });

  it('filme: movie_results', async () => {
    const f = vi.fn(async () => json({ ...vazio, movie_results: [{ id: 7, title: 'Filme', original_title: 'Movie', release_date: '2010-05-01', overview: '', poster_path: null }] }));
    const app = await make(f as never, 'k3y');
    const d = (await app.inject({ url: '/api/v1/tmdb/find/tt0000007', headers: auth })).json();
    expect(d.tmdb).toMatchObject({ tmdbId: 7, tmdbKind: 'movie', year: 2010 });
    expect(d).toMatchObject({ season: null, episode: null, episodeName: null });
  });

  it('endereço inteiro no parâmetro é lido', async () => {
    const f = vi.fn(async () => json({ ...vazio, tv_results: [serie] }));
    const app = await make(f as never, 'k3y');
    const res = await app.inject({ url: `/api/v1/tmdb/find/${encodeURIComponent('https://www.imdb.com/pt/title/tt1124373/')}`, headers: auth });
    expect(res.statusCode).toBe(200);
    expect(urlOf(f).pathname).toBe('/3/find/tt1124373');
  });

  it('nada encontrado: 404 com a mensagem do desenho', async () => {
    const f = vi.fn(async () => json(vazio));
    const app = await make(f as never, 'k3y');
    const res = await app.inject({ url: '/api/v1/tmdb/find/tt9999999', headers: auth });
    expect(res.statusCode).toBe(404);
    expect(res.json().error.message).toBe(IMDB_UNKNOWN);
  });

  it('sem credencial: 503 e nenhum pedido', async () => {
    const f = vi.fn(async () => json(vazio));
    const app = await make(f as never);
    const res = await app.inject({ url: '/api/v1/tmdb/find/tt1124373', headers: auth });
    expect(res.statusCode).toBe(503);
    expect(f).not.toHaveBeenCalled();
  });
});
