import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Db } from '../../src/db/index.js';
import { retryOnConflict } from '../../src/catalog/conflict.js';
import { syncSeasons } from '../../src/catalog/tmdb-sync.js';
import { createTmdbClient } from '../../src/tmdb/client.js';
import { closeApps, makeApp, seedEpisode, seedMovie } from './helpers.js';

afterEach(closeApps);

const TMDB_ID = 105248;
const SYNC = (id: number) => `/api/v1/titles/${id}/tmdb-sync`;
const SUMMARY = 'Temporadas e episódios atualizados pelo TMDB';

const ep = (number: number, extra: Record<string, unknown> = {}) => ({
  episode_number: number, name: `Ep ${number}`, overview: `Sinopse ${number}`, still_path: '/e.jpg', air_date: '2024-05-0' + number, ...extra,
});
const temporada = (episodes: unknown[], extra: Record<string, unknown> = {}) => ({ name: 'Temporada', overview: 'Sinopse da temporada', poster_path: '/p.jpg', episodes, ...extra });

type Body = unknown | number | (() => Response | Promise<Response>);
/**
 * Fetch falso por caminho: `/tv/ID`, `/tv/ID/season/N` e a mesma com `@en` para o pedido em en-US.
 * Caminho que o teste não prevê responde 500, e o teste falha pelo 503 em vez de passar sem querer.
 */
function tmdbFalso(spec: Record<string, Body>) {
  const calls: string[] = [];
  const fn = vi.fn(async (input: URL | string | Request) => {
    const url = new URL(String(input));
    const key = url.pathname.replace('/3', '') + (url.searchParams.get('language') === 'en-US' ? '@en' : '');
    calls.push(key);
    const body = spec[key];
    if (typeof body === 'function') return body();
    if (typeof body === 'number') return new Response('{}', { status: body });
    if (body === undefined) return new Response('{}', { status: 500 });
    return new Response(JSON.stringify(body));
  });
  return { fetch: fn as unknown as typeof fetch, calls };
}
const tv = (...numbers: number[]) => ({ seasons: numbers.map((season_number) => ({ season_number })) });

async function serie(db: Db, o: { season?: number; episode?: number; name?: string; withPlayable?: boolean } = {}) {
  const s = await seedEpisode(db, { season: o.season ?? 1, episode: o.episode ?? 1, withPlayable: o.withPlayable });
  await db.title.update({ where: { id: s.titleId }, data: { tmdbId: TMDB_ID, tmdbKind: 'tv' } });
  if (o.name) await db.episode.update({ where: { id: s.episodeId }, data: { name: o.name } });
  return s;
}
const montar = (spec: Record<string, Body>) => {
  const f = tmdbFalso(spec);
  return { f, app: makeApp({ fetch: f.fetch, scanIntervalMs: 0 }, { TMDB_API_TOKEN: 'k3y' }) };
};
const contagens = async (db: Db) => ({ seasons: await db.season.count(), episodes: await db.episode.count() });
const atividades = (db: Db) => db.activity.findMany({ where: { entity: 'title', summary: SUMMARY } });

describe('POST /titles/:id/tmdb-sync', () => {
  it('cria temporadas e episódios que faltam e regrava os que existem', async () => {
    const { f, app } = montar({
      [`/tv/${TMDB_ID}`]: tv(1, 2),
      [`/tv/${TMDB_ID}/season/1`]: temporada([ep(1, { name: 'Nome do TMDB' }), ep(2)]),
      [`/tv/${TMDB_ID}/season/2`]: temporada([ep(1)]),
    });
    const { app: server, db, actorHeaders } = await app;
    const s = await serie(db, { name: 'meu nome' });
    const res = await server.inject({ method: 'POST', url: SYNC(s.titleId), headers: actorHeaders });
    expect(res.statusCode, res.body).toBe(200);
    expect(res.json()).toEqual({ seasonsCreated: 1, seasonsUpdated: 1, episodesCreated: 2, episodesUpdated: 1 });

    const t1e1 = await db.episode.findUniqueOrThrow({ where: { id: s.episodeId }, include: { playables: true } });
    expect(t1e1).toMatchObject({ name: 'Nome do TMDB', overview: 'Sinopse 1', stillPath: 'tmdb/w500/e.jpg', airDate: '2024-05-01' });
    expect(t1e1.playables).toHaveLength(1); // o arquivo continua ligado ao episódio
    const eps = await db.episode.findMany({ include: { season: true, playables: true }, orderBy: [{ season: { number: 'asc' } }, { number: 'asc' }] });
    expect(eps.map((e) => [e.season.number, e.number, e.playables.length])).toEqual([[1, 1, 1], [1, 2, 0], [2, 1, 0]]);
    expect(eps[1]).toMatchObject({ name: 'Ep 2', stillPath: 'tmdb/w500/e.jpg' });
    expect(await db.season.findFirstOrThrow({ where: { titleId: s.titleId, number: 2 } })).toMatchObject({ name: 'Temporada', posterPath: 'tmdb/w500/p.jpg' });

    const acts = await atividades(db);
    expect(acts).toHaveLength(1);
    expect(acts[0]).toMatchObject({ actor: 'Ana', action: 'update', entityId: s.titleId, summary: SUMMARY });
    expect(f.calls.every((c) => !c.endsWith('@en'))).toBe(true); // nada vazio, nenhuma chamada em inglês
  });

  it('a segunda sincronização com os mesmos dados não conta nem grava nada', async () => {
    const { app } = await montar({
      [`/tv/${TMDB_ID}`]: tv(1),
      [`/tv/${TMDB_ID}/season/1`]: temporada([ep(1), ep(2)]),
    });
    const { app: server, db, actorHeaders } = await app;
    const s = await serie(db);
    const post = () => server.inject({ method: 'POST', url: SYNC(s.titleId), headers: actorHeaders });
    expect((await post()).json()).toEqual({ seasonsCreated: 0, seasonsUpdated: 1, episodesCreated: 1, episodesUpdated: 1 });
    const linhas = async () => ({ seasons: await db.season.findMany({ orderBy: { id: 'asc' } }), episodes: await db.episode.findMany({ orderBy: { id: 'asc' } }) });
    const antes = await linhas();
    expect(await atividades(db)).toHaveLength(1);

    await new Promise((r) => setTimeout(r, 5)); // o updatedAt regravado seria diferente
    expect((await post()).json()).toEqual({ seasonsCreated: 0, seasonsUpdated: 0, episodesCreated: 0, episodesUpdated: 0 });
    expect(await linhas()).toEqual(antes); // inclusive o updatedAt
    expect(await atividades(db)).toHaveLength(1); // nenhuma atividade nova
  });

  it('mudar só o nome de um episódio no TMDB conta um atualizado e grava só ele', async () => {
    let nome = 'Ep 2';
    const { app } = await montar({
      [`/tv/${TMDB_ID}`]: tv(1),
      [`/tv/${TMDB_ID}/season/1`]: () => new Response(JSON.stringify(temporada([ep(1), ep(2, { name: nome })]))),
    });
    const { app: server, db, actorHeaders } = await app;
    const s = await serie(db);
    const post = () => server.inject({ method: 'POST', url: SYNC(s.titleId), headers: actorHeaders });
    await post();
    const antes = await db.episode.findMany({ orderBy: { number: 'asc' } });

    nome = 'Ep 2 renomeado';
    await new Promise((r) => setTimeout(r, 5));
    expect((await post()).json()).toEqual({ seasonsCreated: 0, seasonsUpdated: 0, episodesCreated: 0, episodesUpdated: 1 });
    const depois = await db.episode.findMany({ orderBy: { number: 'asc' } });
    expect(depois[0]).toEqual(antes[0]); // o episódio 1 ficou intocado
    expect(depois[1]).toMatchObject({ name: 'Ep 2 renomeado' });
    expect(depois[1]!.updatedAt.getTime()).toBeGreaterThan(antes[1]!.updatedAt.getTime());
    expect(await atividades(db)).toHaveLength(2); // a primeira e a da mudança
  });

  it('o TMDB sem texto não conta como mudança quando o local já tem texto', async () => {
    const vazia = () => new Response(JSON.stringify(temporada([ep(1, { name: '', overview: '' })], { name: '', overview: '' })));
    const { app } = await montar({ [`/tv/${TMDB_ID}`]: tv(1), [`/tv/${TMDB_ID}/season/1`]: vazia, [`/tv/${TMDB_ID}/season/1@en`]: vazia });
    const { app: server, db, actorHeaders } = await app;
    const s = await serie(db, { name: 'meu nome' });
    await db.episode.update({ where: { id: s.episodeId }, data: { overview: 'minha sinopse', stillPath: 'tmdb/w500/e.jpg', airDate: '2024-05-01' } });
    await db.season.update({ where: { id: s.seasonId }, data: { name: 'Minha', overview: 'Minha sinopse', posterPath: 'tmdb/w500/p.jpg' } });
    const res = await server.inject({ method: 'POST', url: SYNC(s.titleId), headers: actorHeaders });
    expect(res.json()).toEqual({ seasonsCreated: 0, seasonsUpdated: 0, episodesCreated: 0, episodesUpdated: 0 });
    expect(await atividades(db)).toHaveLength(0);
  });

  it('temporada e episódio que o TMDB não tem ficam como estão', async () => {
    const { app } = await montar({ [`/tv/${TMDB_ID}`]: tv(1), [`/tv/${TMDB_ID}/season/1`]: temporada([ep(1)]) });
    const { app: server, db, actorHeaders } = await app;
    const s = await serie(db, { season: 5, episode: 9 });
    const res = await server.inject({ method: 'POST', url: SYNC(s.titleId), headers: actorHeaders });
    expect(res.json()).toEqual({ seasonsCreated: 1, seasonsUpdated: 0, episodesCreated: 1, episodesUpdated: 0 });
    const local = await db.episode.findUniqueOrThrow({ where: { id: s.episodeId }, include: { playables: true, season: true } });
    expect([local.season.number, local.number, local.playables.length]).toEqual([5, 9, 1]);
    expect(await contagens(db)).toEqual({ seasons: 2, episodes: 2 });
  });

  it('temporada 0 só entra se já existe', async () => {
    const { f, app } = montar({
      [`/tv/${TMDB_ID}`]: tv(0, 1),
      [`/tv/${TMDB_ID}/season/0`]: temporada([ep(1, { name: 'Especial' })], { name: 'Especiais' }),
      [`/tv/${TMDB_ID}/season/1`]: temporada([ep(1)]),
    });
    const { app: server, db, actorHeaders } = await app;
    const s = await serie(db);
    const first = await server.inject({ method: 'POST', url: SYNC(s.titleId), headers: actorHeaders });
    expect(first.json()).toMatchObject({ seasonsCreated: 0, seasonsUpdated: 1 });
    expect(await db.season.findFirst({ where: { titleId: s.titleId, number: 0 } })).toBeNull();
    expect(f.calls).not.toContain(`/tv/${TMDB_ID}/season/0`); // nem pede a temporada que não entraria

    await seedEpisode(db, { titleId: s.titleId, season: 0, episode: 1, withPlayable: false });
    const second = await server.inject({ method: 'POST', url: SYNC(s.titleId), headers: actorHeaders });
    // a temporada 1 e o episódio 1 já estavam iguais ao TMDB desde a primeira: só o que veio da temporada 0 conta
    expect(second.json()).toEqual({ seasonsCreated: 0, seasonsUpdated: 1, episodesCreated: 0, episodesUpdated: 1 });
    expect(await db.season.findFirstOrThrow({ where: { titleId: s.titleId, number: 0 } })).toMatchObject({ name: 'Especiais' });
  });

  it('nome vazio em português cai para o inglês', async () => {
    const { f, app } = montar({
      [`/tv/${TMDB_ID}`]: tv(1),
      [`/tv/${TMDB_ID}/season/1`]: temporada([ep(1, { name: '' })], { overview: '' }),
      [`/tv/${TMDB_ID}/season/1@en`]: temporada([ep(1, { name: 'Pilot' }), ep(2, { name: 'Fora' })], { overview: 'Season overview', name: 'Season One' }),
    });
    const { app: server, db, actorHeaders } = await app;
    const s = await serie(db);
    const res = await server.inject({ method: 'POST', url: SYNC(s.titleId), headers: actorHeaders });
    expect(res.statusCode, res.body).toBe(200);
    expect(res.json()).toMatchObject({ episodesCreated: 0, episodesUpdated: 1 }); // o episódio 2 existe só em inglês: não entra
    expect(await db.episode.findUniqueOrThrow({ where: { id: s.episodeId } })).toMatchObject({ name: 'Pilot', overview: 'Sinopse 1' });
    // o nome da temporada veio em português; só a sinopse vazia cai para o inglês
    expect(await db.season.findUniqueOrThrow({ where: { id: s.seasonId } })).toMatchObject({ name: 'Temporada', overview: 'Season overview' });
    expect(f.calls.filter((c) => c.endsWith('@en'))).toHaveLength(1);
  });

  it('o TMDB sem nome ou sinopse (nas duas línguas) não apaga o texto local; com valor, troca', async () => {
    let vazio = true;
    const resposta = (extra: Record<string, unknown>, e: Record<string, unknown>) => () =>
      new Response(JSON.stringify(vazio ? temporada([ep(1, { name: '', overview: '', ...e })], { name: '', overview: '', ...extra }) : temporada([ep(1)])));
    const { app } = await montar({
      [`/tv/${TMDB_ID}`]: tv(1),
      [`/tv/${TMDB_ID}/season/1`]: resposta({}, {}),
      [`/tv/${TMDB_ID}/season/1@en`]: resposta({}, {}),
    });
    const { app: server, db, actorHeaders } = await app;
    const s = await serie(db, { name: 'meu nome' });
    await db.episode.update({ where: { id: s.episodeId }, data: { overview: 'minha sinopse' } });
    await db.season.update({ where: { id: s.seasonId }, data: { name: 'Minha temporada', overview: 'Minha sinopse da temporada' } });
    const post = () => server.inject({ method: 'POST', url: SYNC(s.titleId), headers: actorHeaders });

    expect((await post()).json()).toMatchObject({ seasonsUpdated: 1, episodesUpdated: 1 });
    expect(await db.episode.findUniqueOrThrow({ where: { id: s.episodeId } })).toMatchObject({
      name: 'meu nome', overview: 'minha sinopse', stillPath: 'tmdb/w500/e.jpg', airDate: '2024-05-01', // imagem e data seguem o TMDB
    });
    expect(await db.season.findUniqueOrThrow({ where: { id: s.seasonId } })).toMatchObject({
      name: 'Minha temporada', overview: 'Minha sinopse da temporada', posterPath: 'tmdb/w500/p.jpg',
    });

    vazio = false; // o mesmo cenário com valor no TMDB: troca o texto escrito à mão
    await post();
    expect(await db.episode.findUniqueOrThrow({ where: { id: s.episodeId } })).toMatchObject({ name: 'Ep 1', overview: 'Sinopse 1' });
    expect(await db.season.findUniqueOrThrow({ where: { id: s.seasonId } })).toMatchObject({ name: 'Temporada', overview: 'Sinopse da temporada' });
  });

  it('episódio criado sem nome nem sinopse no TMDB nasce com null', async () => {
    const vazia = () => new Response(JSON.stringify(temporada([ep(1, { name: '', overview: '' })], { name: '', overview: '' })));
    const { app } = await montar({ [`/tv/${TMDB_ID}`]: tv(2), [`/tv/${TMDB_ID}/season/2`]: vazia, [`/tv/${TMDB_ID}/season/2@en`]: vazia });
    const { app: server, db, actorHeaders } = await app;
    const s = await serie(db);
    const res = await server.inject({ method: 'POST', url: SYNC(s.titleId), headers: actorHeaders });
    expect(res.json()).toMatchObject({ seasonsCreated: 1, episodesCreated: 1 });
    const novo = await db.episode.findFirstOrThrow({ where: { season: { titleId: s.titleId, number: 2 } } });
    expect([novo.name, novo.overview]).toEqual([null, null]);
  });

  it('TMDB fora no meio não grava nada', async () => {
    const { app } = await montar({
      [`/tv/${TMDB_ID}`]: tv(1, 2),
      [`/tv/${TMDB_ID}/season/1`]: temporada([ep(1), ep(2)]),
      [`/tv/${TMDB_ID}/season/2`]: 500,
    });
    const { app: server, db, actorHeaders } = await app;
    const s = await serie(db, { name: 'meu nome' });
    const antes = await contagens(db);
    const res = await server.inject({ method: 'POST', url: SYNC(s.titleId), headers: actorHeaders });
    expect(res.statusCode).toBe(503);
    expect(await contagens(db)).toEqual(antes);
    expect((await db.episode.findUniqueOrThrow({ where: { id: s.episodeId } })).name).toBe('meu nome');
    expect(await atividades(db)).toHaveLength(0);
  });

  it('409 em filme e em série sem TMDB; 404 em título inexistente; 401 sem sessão', async () => {
    const { app } = await montar({});
    const { app: server, db, actorHeaders } = await app;
    const filme = await seedMovie(db);
    const semTmdb = await seedEpisode(db, { name: 'Outra' });
    await db.title.update({ where: { id: filme.titleId }, data: { tmdbId: 1, tmdbKind: 'movie' } });
    const post = (id: number, headers: Record<string, string> | undefined = actorHeaders) => server.inject({ method: 'POST', url: SYNC(id), headers });

    const f = await post(filme.titleId);
    expect(f.statusCode).toBe(409);
    expect(f.json().error.message).toBe('Este título não tem série do TMDB');
    expect((await post(semTmdb.titleId)).statusCode).toBe(409);
    const n = await post(9999);
    expect(n.statusCode).toBe(404);
    expect(n.json().error.message).toBe('Título não encontrado');
    expect((await post(9999, {})).statusCode).toBe(401); // a sessão vem antes de tudo
    expect((await post(semTmdb.titleId, {})).statusCode).toBe(401);
  });

  it('o TMDB sem a temporada (404) a pula; sem a série (404) a rota dá 404', async () => {
    const { app } = await montar({
      [`/tv/${TMDB_ID}`]: tv(1, 2),
      [`/tv/${TMDB_ID}/season/1`]: 404,
      [`/tv/${TMDB_ID}/season/2`]: temporada([ep(1)]),
    });
    const { app: server, db, actorHeaders } = await app;
    const s = await serie(db);
    const res = await server.inject({ method: 'POST', url: SYNC(s.titleId), headers: actorHeaders });
    expect(res.json()).toEqual({ seasonsCreated: 1, seasonsUpdated: 0, episodesCreated: 1, episodesUpdated: 0 });
    expect((await db.episode.findUniqueOrThrow({ where: { id: s.episodeId } })).name).toBeNull(); // a temporada 1 ficou como estava

    const gone = await montar({ [`/tv/${TMDB_ID}`]: 404 });
    const g = await gone.app;
    const t = await serie(g.db);
    const r = await g.app.inject({ method: 'POST', url: SYNC(t.titleId), headers: g.actorHeaders });
    expect(r.statusCode).toBe(404);
    expect(r.json().error.message).toBe('Não encontrado no TMDB');
    expect(await atividades(g.db)).toHaveLength(0);
  });

  it('imagem fora do formato vira null e o resto do episódio é gravado', async () => {
    const { app } = await montar({
      [`/tv/${TMDB_ID}`]: tv(1),
      [`/tv/${TMDB_ID}/season/1`]: temporada([ep(1, { still_path: '/a/b.jpg' })], { poster_path: '/x/y.png' }),
    });
    const { app: server, db, actorHeaders } = await app;
    const s = await serie(db);
    const res = await server.inject({ method: 'POST', url: SYNC(s.titleId), headers: actorHeaders });
    expect(res.statusCode, res.body).toBe(200);
    expect(await db.episode.findUniqueOrThrow({ where: { id: s.episodeId } })).toMatchObject({ name: 'Ep 1', stillPath: null });
    expect((await db.season.findUniqueOrThrow({ where: { id: s.seasonId } })).posterPath).toBeNull();
  });

  it('sem temporadas na resposta ou sem nada gravado: quatro zeros e nenhuma atividade', async () => {
    const vazia = await (await montar({ [`/tv/${TMDB_ID}`]: {} }).app);
    const a = await serie(vazia.db);
    const r1 = await vazia.app.inject({ method: 'POST', url: SYNC(a.titleId), headers: vazia.actorHeaders });
    expect(r1.json()).toEqual({ seasonsCreated: 0, seasonsUpdated: 0, episodesCreated: 0, episodesUpdated: 0 });
    expect(await atividades(vazia.db)).toHaveLength(0);
    expect(await contagens(vazia.db)).toEqual({ seasons: 1, episodes: 1 }); // "sem seasons" não apaga nada

    const sem404 = await (await montar({ [`/tv/${TMDB_ID}`]: tv(1), [`/tv/${TMDB_ID}/season/1`]: 404 }).app);
    const b = await serie(sem404.db);
    const r2 = await sem404.app.inject({ method: 'POST', url: SYNC(b.titleId), headers: sem404.actorHeaders });
    expect(r2.json()).toEqual({ seasonsCreated: 0, seasonsUpdated: 0, episodesCreated: 0, episodesUpdated: 0 });
    expect(await atividades(sem404.db)).toHaveLength(0);
  });
});

describe('syncSeasons: concorrência', () => {
  const base = (spec: Record<string, Body>) => {
    const f = tmdbFalso(spec);
    return { f, tmdb: createTmdbClient({ apiKey: 'k3y', fetch: f.fetch }) };
  };
  const tvCalls = (calls: string[]) => calls.filter((c) => c === `/tv/${TMDB_ID}`).length;

  it('duas chamadas ao mesmo tempo dividem uma sincronização só, e a guarda é liberada ao terminar', async () => {
    const { f, tmdb } = base({ [`/tv/${TMDB_ID}`]: tv(1), [`/tv/${TMDB_ID}/season/1`]: temporada([ep(1), ep(2)]) });
    const { db } = await makeApp({ scanIntervalMs: 0 });
    const s = await serie(db);
    const a = syncSeasons(db, tmdb, s.titleId, { name: 'Ana', accountId: null });
    const b = syncSeasons(db, tmdb, s.titleId, { name: 'Bia', accountId: null });
    expect(b).toBe(a);
    expect(await Promise.all([a, b])).toEqual([
      { seasonsCreated: 0, seasonsUpdated: 1, episodesCreated: 1, episodesUpdated: 1 },
      { seasonsCreated: 0, seasonsUpdated: 1, episodesCreated: 1, episodesUpdated: 1 },
    ]);
    expect(tvCalls(f.calls)).toBe(1);
    expect(await atividades(db)).toHaveLength(1);

    const c = await syncSeasons(db, tmdb, s.titleId, { name: 'Ana', accountId: null }); // a guarda soltou: lê de novo
    expect(tvCalls(f.calls)).toBe(2);
    expect(c).toEqual({ seasonsCreated: 0, seasonsUpdated: 0, episodesCreated: 0, episodesUpdated: 0 }); // nada mudou desde a primeira
  });

  it('a guarda também é liberada quando a sincronização falha', async () => {
    const { f, tmdb } = base({ [`/tv/${TMDB_ID}`]: 500 });
    const { db } = await makeApp({ scanIntervalMs: 0 });
    const s = await serie(db);
    await expect(syncSeasons(db, tmdb, s.titleId, { name: 'Ana', accountId: null })).rejects.toMatchObject({ status: 503 });
    await expect(syncSeasons(db, tmdb, s.titleId, { name: 'Ana', accountId: null })).rejects.toMatchObject({ status: 503 });
    expect(tvCalls(f.calls)).toBe(2);
  });

  // dublê: só o $transaction falha; o resto do cliente do banco é o de verdade
  const comFalhas = (db: Db, codigo: string, vezes: number) => {
    let falhas = 0;
    const tx = vi.fn(async (...args: unknown[]) => {
      if (falhas++ < vezes) throw Object.assign(new Error('conflito simulado'), { code: codigo });
      return (db.$transaction as (...a: unknown[]) => Promise<unknown>)(...args);
    });
    const proxy = new Proxy(db, {
      get: (target, key) => (key === '$transaction' ? tx : (Reflect.get(target, key) as unknown)),
    });
    return { proxy, tx };
  };

  it.each(['P2002', 'P2034'])('conflito %s na transação: repete e dá certo', async (codigo) => {
    const { tmdb } = base({ [`/tv/${TMDB_ID}`]: tv(1), [`/tv/${TMDB_ID}/season/1`]: temporada([ep(1)]) });
    const { db } = await makeApp({ scanIntervalMs: 0 });
    const s = await serie(db);
    const { proxy, tx } = comFalhas(db, codigo, 1);
    expect(await syncSeasons(proxy, tmdb, s.titleId, { name: 'Ana', accountId: null })).toMatchObject({ seasonsUpdated: 1, episodesUpdated: 1 });
    expect(tx).toHaveBeenCalledTimes(2);
  });

  it('duas falhas seguidas e depois sucesso: dá certo na terceira tentativa', async () => {
    const { tmdb } = base({ [`/tv/${TMDB_ID}`]: tv(1), [`/tv/${TMDB_ID}/season/1`]: temporada([ep(1)]) });
    const { db } = await makeApp({ scanIntervalMs: 0 });
    const s = await serie(db);
    const { proxy, tx } = comFalhas(db, 'P2002', 2);
    expect(await syncSeasons(proxy, tmdb, s.titleId, { name: 'Ana', accountId: null })).toMatchObject({ seasonsUpdated: 1, episodesUpdated: 1 });
    expect(tx).toHaveBeenCalledTimes(3);
  });

  it('conflito que persiste vira 409, nunca 500, depois de três tentativas', async () => {
    const { tmdb } = base({ [`/tv/${TMDB_ID}`]: tv(1), [`/tv/${TMDB_ID}/season/1`]: temporada([ep(1)]) });
    const { db } = await makeApp({ scanIntervalMs: 0 });
    const s = await serie(db);
    const { proxy, tx } = comFalhas(db, 'P2002', 5);
    await expect(syncSeasons(proxy, tmdb, s.titleId, { name: 'Ana', accountId: null })).rejects.toMatchObject({ status: 409, code: 'CONFLICT' });
    expect(tx).toHaveBeenCalledTimes(3); // duas repetições, não um laço
  });

  it('erro que não é conflito não repete', async () => {
    const { tmdb } = base({ [`/tv/${TMDB_ID}`]: tv(1), [`/tv/${TMDB_ID}/season/1`]: temporada([ep(1)]) });
    const { db } = await makeApp({ scanIntervalMs: 0 });
    const s = await serie(db);
    const { proxy, tx } = comFalhas(db, 'P2003', 5);
    await expect(syncSeasons(proxy, tmdb, s.titleId, { name: 'Ana', accountId: null })).rejects.toMatchObject({ code: 'P2003' });
    expect(tx).toHaveBeenCalledTimes(1);
  });
});

describe('retryOnConflict', () => {
  afterEach(() => vi.useRealTimers());

  it('espera 50 ms vezes o número da tentativa antes de cada repetição', async () => {
    vi.useFakeTimers();
    const inicio = Date.now();
    const quando: number[] = [];
    const fn = vi.fn(async () => {
      quando.push(Date.now() - inicio);
      if (quando.length < 3) throw Object.assign(new Error('x'), { code: 'P2034' });
      return 'ok';
    });
    const resultado = retryOnConflict(fn);
    await vi.advanceTimersByTimeAsync(150);
    expect(await resultado).toBe('ok');
    expect(quando).toEqual([0, 50, 150]);
  });
});
