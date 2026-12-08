import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { FastifyInstance } from 'fastify';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { insertIncoming, suggestFromFilename } from '../../src/catalog/incoming-store.js';
import type { Db } from '../../src/db/index.js';
import { closeApps, makeApp, seedEpisode } from './helpers.js';

afterEach(closeApps);

const mkApp = async (fetch: typeof globalThis.fetch) => {
  const t = await makeApp({ scanIntervalMs: 0, fetch }, { TMDB_API_TOKEN: 'k3y' });
  await t.app.ready();
  return t;
};

/** Fetch falso por caminho; o que o teste não prevê responde 500. */
const porCaminho = (spec: Record<string, unknown>) => {
  const calls: string[] = [];
  const fetch = vi.fn(async (input: URL | string | Request) => {
    const caminho = new URL(String(input)).pathname.replace('/3', '');
    calls.push(caminho);
    return spec[caminho] === undefined ? new Response('{}', { status: 500 }) : new Response(JSON.stringify(spec[caminho]));
  });
  return { fetch: fetch as unknown as typeof globalThis.fetch, calls };
};

const filme = {
  title: 'Duna', original_title: 'Dune', release_date: '2021-09-15', overview: 'Sinopse do TMDB', poster_path: '/p.jpg',
  backdrop_path: '/b.jpg', runtime: 155, genres: [], keywords: { keywords: [{ id: 4565, name: 'dystopia' }, { id: 9748, name: 'desert' }] },
  belongs_to_collection: { id: 726871, name: 'Duna: Coleção', poster_path: '/cp.jpg', backdrop_path: '/cb.jpg' },
};
const serie = {
  name: 'Cidade', original_name: 'City', first_air_date: '2022-01-01', overview: 'Sinopse da série', backdrop_path: '/sb.jpg',
  episode_run_time: [42], genres: [], keywords: { results: [{ id: 1, name: 'neon' }] }, seasons: [{ season_number: 1 }],
};

async function addIncoming(db: Db, dataDir: string, name: string) {
  const rel = `importar/${name}`;
  mkdirSync(path.dirname(path.join(dataDir, rel)), { recursive: true });
  writeFileSync(path.join(dataDir, rel), 'video');
  return insertIncoming(db, { path: rel, originalName: name, size: 5, ...suggestFromFilename(name) });
}
const classify = (app: FastifyInstance, id: number, payload: unknown, headers: Record<string, string>) =>
  app.inject({ method: 'POST', url: `/api/v1/incoming/${id}/classify`, headers, payload: payload as never });

describe('classify completa o título com os detalhes do TMDB', () => {
  it('título novo nasce com sinopse, nome original, fundo, duração, tags e coleção', async () => {
    const { fetch } = porCaminho({ '/movie/438631': filme });
    const { app, db, dataDir, actorHeaders } = await mkApp(fetch);
    const res = await classify(app, await addIncoming(db, dataDir, 'Duna.mkv'), { newTitle: { kind: 'movie', name: 'Duna', tmdbId: 438631, tmdbKind: 'movie' } }, actorHeaders);
    expect(res.statusCode).toBe(200);
    await vi.waitFor(async () => expect(await db.title.findFirstOrThrow()).toMatchObject({
      overview: 'Sinopse do TMDB', originalName: 'Dune', backdropPath: 'tmdb/w1280/b.jpg', runtime: 155,
    }), { timeout: 5000 });
    expect(await db.titleTag.count()).toBe(2);
    expect(await db.tagTmdbKeyword.count()).toBe(2);
    expect(await db.collection.findFirstOrThrow()).toMatchObject({ tmdbCollectionId: 726871 });
    expect(await db.collectionItem.count({ where: { titleId: (await db.title.findFirstOrThrow()).id } })).toBe(1);
  });

  it('o que a pessoa mandou no classify vale sobre o do TMDB', async () => {
    const { fetch } = porCaminho({ '/movie/438631': filme });
    const { app, db, dataDir, actorHeaders } = await mkApp(fetch);
    const newTitle = { kind: 'movie', name: 'Duna', tmdbId: 438631, tmdbKind: 'movie', overview: 'Minha sinopse', tags: [{ name: 'Minha tag' }] };
    expect((await classify(app, await addIncoming(db, dataDir, 'Duna.mkv'), { newTitle }, actorHeaders)).statusCode).toBe(200);
    await vi.waitFor(async () => expect((await db.title.findFirstOrThrow()).runtime).toBe(155), { timeout: 5000 });
    expect((await db.title.findFirstOrThrow()).overview).toBe('Minha sinopse');
    expect(await db.titleTag.count()).toBe(1);
  });

  it('título existente com TMDB completa só o vazio, sem sobrescrever', async () => {
    const { fetch } = porCaminho({ '/tv/105248': serie });
    const { app, db, dataDir, actorHeaders } = await mkApp(fetch);
    const { titleId } = await seedEpisode(db, { season: 1, episode: 1, withPlayable: false });
    await db.title.update({ where: { id: titleId }, data: { tmdbId: 105248, tmdbKind: 'tv', overview: 'Já escrita à mão' } });
    expect((await classify(app, await addIncoming(db, dataDir, 'Cidade.S01E01.mkv'), { titleId, seasonNumber: 1, episodeNumber: 1 }, actorHeaders)).statusCode).toBe(200);
    await vi.waitFor(async () => expect(await db.title.findUniqueOrThrow({ where: { id: titleId } })).toMatchObject({ runtime: 42, backdropPath: 'tmdb/w1280/sb.jpg' }), { timeout: 5000 });
    expect(await db.title.findUniqueOrThrow({ where: { id: titleId } })).toMatchObject({ overview: 'Já escrita à mão', originalName: 'City' });
    expect(await db.titleTag.count({ where: { titleId } })).toBe(1);
  });

  it('título existente sem vínculo com o TMDB não é tocado', async () => {
    const { fetch, calls } = porCaminho({ '/tv/105248': serie });
    const { app, db, dataDir, actorHeaders } = await mkApp(fetch);
    const { titleId } = await seedEpisode(db, { season: 1, episode: 1, withPlayable: false });
    expect((await classify(app, await addIncoming(db, dataDir, 'Cidade.S01E01.mkv'), { titleId, seasonNumber: 1, episodeNumber: 1 }, actorHeaders)).statusCode).toBe(200);
    await new Promise((r) => setTimeout(r, 300));
    expect(calls).toEqual([]);
    expect((await db.title.findUniqueOrThrow({ where: { id: titleId } })).overview).toBeNull();
  });

  it('TMDB fora do ar não derruba o classify', async () => {
    const { fetch, calls } = porCaminho({});
    const { app, db, dataDir, actorHeaders } = await mkApp(fetch);
    const res = await classify(app, await addIncoming(db, dataDir, 'Duna.mkv'), { newTitle: { kind: 'movie', name: 'Duna', tmdbId: 438631, tmdbKind: 'movie' } }, actorHeaders);
    expect(res.statusCode).toBe(200);
    await vi.waitFor(() => expect(calls).toContain('/movie/438631'), { timeout: 5000 });
    expect(await db.title.findFirstOrThrow()).toMatchObject({ name: 'Duna', overview: null });
    expect(await db.playable.count()).toBe(1);
  });
});

describe('título criado ou ligado ao TMDB pela API', () => {
  it('insertTitle grava tags e coleções do corpo', async () => {
    const { app, db, actorHeaders } = await mkApp(porCaminho({}).fetch);
    const res = await app.inject({
      method: 'POST', url: '/api/v1/titles', headers: actorHeaders,
      payload: { kind: 'movie', name: 'Matrix', tags: [{ name: 'Distopia' }], collections: [{ name: 'Saga X' }] },
    });
    expect(res.statusCode).toBe(200);
    expect(await db.titleTag.count()).toBe(1);
    expect(await db.collectionItem.count({ where: { titleId: res.json().id } })).toBe(1);
    expect(res.json()).toMatchObject({ tags: [{ name: 'Distopia' }], collections: [{ name: 'Saga X' }] });
  });

  it('PATCH que liga uma série ao TMDB dispara a sincronização das temporadas', async () => {
    const { fetch } = porCaminho({
      '/tv/105248': serie, '/tv/105248/season/1': { name: 'T1', overview: '', poster_path: null, episodes: [{ episode_number: 1, name: 'Um' }, { episode_number: 2, name: 'Dois' }] },
    });
    const { app, db, actorHeaders } = await mkApp(fetch);
    const { titleId } = await seedEpisode(db, { season: 1, episode: 1, withPlayable: false });
    const res = await app.inject({ method: 'PATCH', url: `/api/v1/titles/${titleId}`, headers: actorHeaders, payload: { tmdbId: 105248, tmdbKind: 'tv' } });
    expect(res.statusCode).toBe(200);
    await vi.waitFor(async () => expect(await db.episode.count()).toBe(2), { timeout: 5000 });
  });
});
