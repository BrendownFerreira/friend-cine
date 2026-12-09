import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Db } from '../../src/db/index.js';
import { isUniqueViolation } from '../../src/catalog/conflict.js';
import { insertIncoming, suggestFromFilename } from '../../src/catalog/incoming-store.js';
import { syncSeasons } from '../../src/catalog/tmdb-sync.js';
import { closeApps, makeApp, seedEpisode, seedMovie } from './helpers.js';

// espião com a implementação real: os testes do gatilho do classify observam a CHAMADA, não o fetch (o sync de filme e de instalação sem chave falha antes dele)
vi.mock('../../src/catalog/tmdb-sync.js', async (original) => {
  const real = await original<typeof import('../../src/catalog/tmdb-sync.js')>();
  return { ...real, syncSeasons: vi.fn(real.syncSeasons) };
});

// ready() antes: a varredura inicial apaga linhas de importar/ sem arquivo, e os testes as criam depois
/** cookie de admin do último app montado (a lista da Entrada pede incoming.manage) */
let auth: Record<string, string> = {};
const mkApp = async (...a: Parameters<typeof makeApp>) => {
  const t = await makeApp(...a);
  await t.app.ready();
  auth = t.actorHeaders;
  return t;
};

afterEach(closeApps);
afterEach(() => vi.mocked(syncSeasons).mockClear());

const IN = '/api/v1/incoming';

/** Cria o arquivo em disco e a linha de entrada. */
async function addIncoming(db: Db, dataDir: string, rel: string, name = path.basename(rel), content = 'video') {
  const abs = path.join(dataDir, rel);
  mkdirSync(path.dirname(abs), { recursive: true });
  writeFileSync(abs, content);
  return insertIncoming(db, { path: rel, originalName: name, size: content.length, ...suggestFromFilename(name) });
}
const versions = (db: Db) => db.version.findMany({ orderBy: { id: 'asc' }, select: { slot: true, state: true, sourceId: true } });

const tmdbFetch = (results: unknown[] | 'erro') =>
  vi.fn(async () => (results === 'erro' ? new Response('x', { status: 500 }) : new Response(JSON.stringify({ results }))));
const hit = { id: 438631, title: 'Duna', original_title: 'Dune', release_date: '2021-09-15', overview: 'o', poster_path: '/p.jpg' };

/**
 * Fetch falso por caminho (`/tv/ID`, `/tv/ID/season/N`, `/search/tv`...); `calls` guarda os caminhos pedidos.
 * Corpo função: roda na hora do pedido (o teste segura a resposta). Caminho que o teste não prevê responde 500.
 */
const tmdbPorCaminho = (spec: Record<string, unknown | (() => Response | Promise<Response>)>) => {
  const calls: string[] = [];
  const fn = vi.fn(async (input: URL | string | Request) => {
    const caminho = new URL(String(input)).pathname.replace('/3', '');
    calls.push(caminho);
    const body = spec[caminho];
    if (typeof body === 'function') return (body as () => Response | Promise<Response>)();
    return body === undefined ? new Response('{}', { status: 500 }) : new Response(JSON.stringify(body));
  });
  return { fetch: fn as unknown as typeof fetch, calls };
};

describe('listIncoming', () => {
  it('sem chave: sugestão do nome e tmdb null; pagina por id', async () => {
    const { app, db, dataDir } = await mkApp({ scanIntervalMs: 0 });
    await addIncoming(db, dataDir, 'importar/Duna.2021.mkv');
    await addIncoming(db, dataDir, 'importar/Dark.S01E02.mkv');
    const res = await app.inject({ url: `${IN}?pageSize=1&page=2`, headers: auth });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.total).toBe(2);
    expect(body.items).toHaveLength(1);
    expect(body.items[0]).toMatchObject({ filename: 'Dark.S01E02.mkv', suggestedKind: 'series', suggestion: { season: 1, episode: 2, tmdb: null } });
  });
  it('com chave: busca no TMDB (filme/tv), devolve e grava', async () => {
    const fetch = tmdbFetch([hit]);
    const { app, db, dataDir } = await mkApp({ scanIntervalMs: 0, fetch: fetch as never }, { TMDB_API_KEY: 'k' });
    await addIncoming(db, dataDir, 'importar/Duna.2021.mkv');
    const res = await app.inject({ url: IN, headers: auth });
    expect(res.json().items[0].suggestion.tmdb).toMatchObject({ tmdbId: 438631, name: 'Duna', tmdbKind: 'movie' });
    expect(String((fetch.mock.calls as unknown[][])[0]![0])).toContain('/search/movie');
    const saved = (await db.incomingFile.findFirstOrThrow()).suggestion as { tmdb: { tmdbId: number } };
    expect(saved.tmdb.tmdbId).toBe(438631);
  });
  it('TMDB falhando não derruba a lista', async () => {
    const { app, db, dataDir } = await mkApp({ scanIntervalMs: 0, fetch: tmdbFetch('erro') as never }, { TMDB_API_KEY: 'k' });
    await addIncoming(db, dataDir, 'importar/Duna.2021.mkv');
    const res = await app.inject({ url: IN, headers: auth });
    expect(res.statusCode).toBe(200);
    expect(res.json().items[0].suggestion.tmdb).toBeNull();
  });
});

describe('insertIncoming', () => {
  it('mesmo caminho duas vezes: a segunda lança P2002 e fica uma linha só', async () => {
    const { db } = await mkApp({ scanIntervalMs: 0 });
    const i = { path: 'importar/a.mkv', originalName: 'a.mkv', size: 1, ...suggestFromFilename('a.mkv') };
    await insertIncoming(db, i);
    await expect(insertIncoming(db, i)).rejects.toSatisfy(isUniqueViolation);
    expect(await db.incomingFile.count()).toBe(1);
  });
});

describe('caminhos exatos', () => {
  it('só caixa ou acento diferente: as duas linhas entram (sem colisão de collation)', async () => {
    const { db } = await mkApp({ scanIntervalMs: 0 });
    for (const p of ['importar/Amelie.mkv', 'importar/amélie.mkv', 'importar/AMELIE.mkv'])
      await insertIncoming(db, { path: p, originalName: p, size: 1, ...suggestFromFilename(p) });
    expect(await db.incomingFile.count()).toBe(3);
    expect(await db.incomingFile.findFirst({ where: { path: 'importar/amelie.mkv' } })).toBeNull();
  });
});

describe('listIncoming: título do acervo com o mesmo TMDB', () => {
  const tmdbDe = (tmdbId: number, tmdbKind: 'tv' | 'movie' = 'tv') => ({ tmdbId, tmdbKind, name: 'Cidade', originalName: null, year: 2022, overview: null, posterPath: null });
  /** Entrada com a sugestão já trazendo o TMDB (sem depender de busca na rede). */
  async function addComTmdb(db: Db, dataDir: string, name: string, tmdb: ReturnType<typeof tmdbDe> | null) {
    const id = await addIncoming(db, dataDir, `importar/${name}`);
    const row = await db.incomingFile.findUniqueOrThrow({ where: { id } });
    await db.incomingFile.update({ where: { id }, data: { suggestion: { ...(row.suggestion as object), tmdb } } });
    return id;
  }
  const existingDe = async (app: import('fastify').FastifyInstance) =>
    (await app.inject({ url: `${IN}?pageSize=50`, headers: auth })).json().items.map((i: { filename: string; existing: unknown }) => [i.filename, i.existing]);

  it('listagem aponta o título do acervo com o mesmo TMDB e diz se o episódio já tem arquivo', async () => {
    const { app, db, dataDir } = await mkApp({ scanIntervalMs: 0 });
    const { titleId } = await seedEpisode(db, { name: 'Cidade', season: 1, episode: 1 });
    await seedEpisode(db, { titleId, season: 1, episode: 2, withPlayable: false });
    await db.title.update({ where: { id: titleId }, data: { tmdbId: 105248, tmdbKind: 'tv' } });
    await addComTmdb(db, dataDir, 'Cidade.S01E01.mkv', tmdbDe(105248));
    await addComTmdb(db, dataDir, 'Cidade.S01E02.mkv', tmdbDe(105248));
    await addIncoming(db, dataDir, 'importar/Outra.S01E01.mkv');
    expect(await existingDe(app)).toEqual([
      ['Cidade.S01E01.mkv', { titleId, name: 'Cidade', kind: 'series', episodeHasFile: true }],
      ['Cidade.S01E02.mkv', { titleId, name: 'Cidade', kind: 'series', episodeHasFile: false }],
      ['Outra.S01E01.mkv', null],
    ]);
  });
  it('mais de um título com o mesmo TMDB: o de menor id', async () => {
    const { app, db, dataDir } = await mkApp({ scanIntervalMs: 0 });
    const a = (await seedEpisode(db, { name: 'Cidade', season: 1, episode: 1 })).titleId;
    const b = (await seedEpisode(db, { name: 'Cidade Copia', season: 1, episode: 2 })).titleId;
    await db.title.updateMany({ where: { id: { in: [a, b] } }, data: { tmdbId: 105248, tmdbKind: 'tv' } });
    await addComTmdb(db, dataDir, 'Cidade.S01E01.mkv', tmdbDe(105248));
    expect(await existingDe(app)).toEqual([['Cidade.S01E01.mkv', { titleId: Math.min(a, b), name: 'Cidade', kind: 'series', episodeHasFile: true }]]);
  });
  it('o tipo do TMDB conta: filme e série com o mesmo número não se confundem', async () => {
    const { app, db, dataDir } = await mkApp({ scanIntervalMs: 0 });
    const { titleId } = await seedMovie(db, { name: 'Cidade' });
    await db.title.update({ where: { id: titleId }, data: { tmdbId: 105248, tmdbKind: 'movie' } });
    await addComTmdb(db, dataDir, 'Cidade.S01E01.mkv', tmdbDe(105248, 'tv'));
    await addComTmdb(db, dataDir, 'Cidade.2022.mkv', tmdbDe(105248, 'movie'));
    expect(await existingDe(app)).toEqual([
      ['Cidade.S01E01.mkv', null],
      ['Cidade.2022.mkv', { titleId, name: 'Cidade', kind: 'movie', episodeHasFile: false }],
    ]);
  });
  it('a original de outra série ou de outro episódio não conta: só a do episódio sugerido', async () => {
    const { app, db, dataDir } = await mkApp({ scanIntervalMs: 0 });
    const { titleId } = await seedEpisode(db, { name: 'Cidade', season: 1, episode: 1 });
    await seedEpisode(db, { titleId, season: 2, episode: 1, withPlayable: false });
    await seedEpisode(db, { name: 'Outra', season: 2, episode: 1 });
    await db.title.update({ where: { id: titleId }, data: { tmdbId: 105248, tmdbKind: 'tv' } });
    await addComTmdb(db, dataDir, 'Cidade.S02E01.mkv', tmdbDe(105248));
    expect(await existingDe(app)).toEqual([['Cidade.S02E01.mkv', { titleId, name: 'Cidade', kind: 'series', episodeHasFile: false }]]);
  });
  it('playable do episódio sem fonte original (original trocada/apagada) não conta como arquivo, e o par com original conta', async () => {
    const { app, db, dataDir } = await mkApp({ scanIntervalMs: 0 });
    const { titleId } = await seedEpisode(db, { name: 'Cidade', season: 1, episode: 1 });
    const sem = await seedEpisode(db, { titleId, season: 1, episode: 2 });
    await db.source.deleteMany({ where: { playableId: sem.playableId! } });
    expect(await db.playable.count({ where: { id: sem.playableId! } })).toBe(1); // o playable segue, só a fonte saiu
    await db.title.update({ where: { id: titleId }, data: { tmdbId: 105248, tmdbKind: 'tv' } });
    await addComTmdb(db, dataDir, 'Cidade.S01E01.mkv', tmdbDe(105248));
    await addComTmdb(db, dataDir, 'Cidade.S01E02.mkv', tmdbDe(105248));
    expect(await existingDe(app)).toEqual([
      ['Cidade.S01E01.mkv', { titleId, name: 'Cidade', kind: 'series', episodeHasFile: true }],
      ['Cidade.S01E02.mkv', { titleId, name: 'Cidade', kind: 'series', episodeHasFile: false }],
    ]);
  });
});

describe('listIncoming com muitas linhas', () => {
  const seed = async (db: Db, dataDir: string) => {
    for (let i = 0; i < 10; i++) await addIncoming(db, dataDir, `importar/Filme${i}.2020.mkv`);
  };
  it('TMDB fora: no máximo 4 consultas e o resto fica null', async () => {
    const fetch = tmdbFetch('erro');
    const { app, db, dataDir } = await mkApp({ scanIntervalMs: 0, fetch: fetch as never }, { TMDB_API_KEY: 'k' });
    await seed(db, dataDir);
    const res = await app.inject({ url: `${IN}?pageSize=50`, headers: auth });
    expect(res.statusCode).toBe(200);
    expect(fetch.mock.calls.length).toBeLessThanOrEqual(4);
    expect(res.json().items.every((i: { suggestion: { tmdb: unknown } }) => i.suggestion.tmdb === null)).toBe(true);
  });
  it('TMDB ok: as 10 sugestões são preenchidas', async () => {
    const { app, db, dataDir } = await mkApp({ scanIntervalMs: 0, fetch: tmdbFetch([hit]) as never }, { TMDB_API_KEY: 'k' });
    await seed(db, dataDir);
    const res = await app.inject({ url: `${IN}?pageSize=50`, headers: auth });
    expect(res.json().items.filter((i: { suggestion: { tmdb: unknown } }) => i.suggestion.tmdb !== null)).toHaveLength(10);
  });
});

describe('classifyIncoming', () => {
  const classify = (app: import('fastify').FastifyInstance, id: number, payload: unknown, headers?: Record<string, string>) =>
    app.inject({ method: 'POST', url: `${IN}/${id}/classify`, headers, payload: payload as never });

  it('filme com título novo: move o arquivo, cria fonte e 5 versões, apaga a entrada, atividade e gancho', async () => {
    const onSourceCreated = vi.fn();
    const { app, db, dataDir, actorHeaders } = await mkApp({ scanIntervalMs: 0, hooks: { onSourceCreated } });
    const id = await addIncoming(db, dataDir, 'importar/Duna.2021.MKV');
    const res = await classify(app, id, { newTitle: { kind: 'movie', name: 'Duna', year: 2021, posterPath: '/p.jpg' } }, actorHeaders);
    expect(res.statusCode).toBe(200);
    const p = res.json();
    expect(p).toMatchObject({ episodeId: null });
    const src = await db.source.findFirstOrThrow();
    expect(src).toMatchObject({ role: 'original', path: `originals/${p.id}/${src.id}.mkv`, size: 5n, playableId: p.id });
    expect(existsSync(path.join(dataDir, src.path))).toBe(true);
    expect(existsSync(path.join(dataDir, 'importar/Duna.2021.MKV'))).toBe(false);
    expect(await versions(db)).toEqual([
      { slot: 'original', state: 'queued', sourceId: src.id }, { slot: '2160p', state: 'off', sourceId: null },
      { slot: '1080p', state: 'off', sourceId: null }, { slot: '720p', state: 'off', sourceId: null }, { slot: '360p', state: 'off', sourceId: null },
    ]);
    expect(await db.incomingFile.count()).toBe(0);
    expect(await db.activity.findMany({ select: { entity: true, action: true, entityId: true, actor: true, summary: true } })).toEqual([
      { entity: 'incoming', action: 'classify', entityId: id, actor: 'Ana', summary: 'Arquivo "Duna.2021.MKV" classificado em "Duna"' },
    ]);
    expect(await db.title.findFirstOrThrow({ select: { posterPath: true } })).toEqual({ posterPath: 'tmdb/w500/p.jpg' });
    expect(onSourceCreated).toHaveBeenCalledWith({ id: src.id, playableId: p.id, role: 'original', slot: null });
  });

  it('episódio com titleId: cria temporada e episódio; o segundo reaproveita a temporada', async () => {
    const { app, db, dataDir, actorHeaders } = await mkApp({ scanIntervalMs: 0 });
    const { titleId } = await seedEpisode(db, { season: 1, episode: 9, withPlayable: false });
    await db.season.deleteMany();
    const a = await addIncoming(db, dataDir, 'importar/a.mp4');
    const b = await addIncoming(db, dataDir, 'importar/b.mp4');
    const r1 = await classify(app, a, { titleId, seasonNumber: 2, episodeNumber: 1 }, actorHeaders);
    const r2 = await classify(app, b, { titleId, seasonNumber: 2, episodeNumber: 2 }, actorHeaders);
    expect([r1.statusCode, r2.statusCode]).toEqual([200, 200]);
    expect(r1.json().episodeId).not.toBeNull();
    expect(await db.season.count()).toBe(1);
    expect(await db.episode.findMany({ orderBy: { number: 'asc' }, select: { number: true } })).toEqual([{ number: 1 }, { number: 2 }]);
    expect(await db.playable.count()).toBe(2);
    expect(await db.source.findMany({ orderBy: { id: 'asc' }, select: { path: true } })).toEqual([
      { path: `originals/${r1.json().id}/1.mp4` }, { path: `originals/${r2.json().id}/2.mp4` },
    ]);
  });
  // só morde no MariaDB (npm run test:mysql): lá as duas transações correm juntas e a segunda esbarra na temporada da primeira
  it('dois arquivos ao mesmo tempo na mesma temporada nova: os dois entram, uma temporada só', async () => {
    const { app, db, dataDir, actorHeaders } = await mkApp({ scanIntervalMs: 0 });
    const { titleId } = await seedEpisode(db, { season: 1, episode: 1, withPlayable: false });
    const ids = [await addIncoming(db, dataDir, 'importar/a.mkv'), await addIncoming(db, dataDir, 'importar/b.mkv')];
    const res = await Promise.all(ids.map((id, i) => classify(app, id, { titleId, seasonNumber: 2, episodeNumber: i + 1 }, actorHeaders)));
    expect(res.map((r) => r.statusCode)).toEqual([200, 200]);
    expect(await db.season.count({ where: { titleId, number: 2 } })).toBe(1);
    expect(await db.playable.count()).toBe(2);
    expect(await db.incomingFile.count()).toBe(0);
  });
  it('série nova com o mesmo TMDB de uma que já existe: o episódio entra nela, sem título duplicado', async () => {
    const { app, db, dataDir, actorHeaders } = await mkApp({ scanIntervalMs: 0 });
    const a = await addIncoming(db, dataDir, 'importar/Cyberpunk.S01E01.mkv');
    const b = await addIncoming(db, dataDir, 'importar/Cyberpunk.S01E02.mkv');
    const tmdb = { tmdbId: 105248, tmdbKind: 'tv' } as const;
    const r1 = await classify(app, a, { newTitle: { kind: 'series', name: 'Cyberpunk: Mercenários', ...tmdb }, seasonNumber: 1, episodeNumber: 1 }, actorHeaders);
    const r2 = await classify(app, b, { newTitle: { kind: 'series', name: 'Cyberpunk Mercenarios', ...tmdb }, seasonNumber: 1, episodeNumber: 2 }, actorHeaders);
    expect([r1.statusCode, r2.statusCode]).toEqual([200, 200]);
    expect(await db.title.findMany({ select: { name: true } })).toEqual([{ name: 'Cyberpunk: Mercenários' }]);
    expect(r2.json().titleId).toBe(r1.json().titleId);
    expect(await db.season.count()).toBe(1);
    expect(await db.episode.count()).toBe(2);
  });
  it('filme novo com o mesmo TMDB de um que já existe continua virando outro título', async () => {
    const { app, db, dataDir, actorHeaders } = await mkApp({ scanIntervalMs: 0 });
    const tmdb = { tmdbId: 70160, tmdbKind: 'movie' } as const;
    for (const f of ['importar/a.mkv', 'importar/b.mkv'])
      expect((await classify(app, await addIncoming(db, dataDir, f), { newTitle: { kind: 'movie', name: 'Jogos Vorazes', ...tmdb } }, actorHeaders)).statusCode).toBe(200);
    expect(await db.title.count()).toBe(2);
  });
  it('episódio já existente sem playable reaproveita o episódio e cria o playable', async () => {
    const { app, db, dataDir, actorHeaders } = await mkApp({ scanIntervalMs: 0 });
    const { titleId, episodeId } = await seedEpisode(db, { withPlayable: false });
    const id = await addIncoming(db, dataDir, 'importar/a');
    const res = await classify(app, id, { titleId, seasonNumber: 1, episodeNumber: 1 }, actorHeaders);
    expect(res.json().episodeId).toBe(episodeId);
    expect(await db.episode.count()).toBe(1);
    expect((await db.source.findFirstOrThrow()).path).toMatch(/\.mkv$/);
  });
  it('linha sem extensão e original_name sem extensão de vídeo vira .mkv', async () => {
    const { app, db, dataDir, actorHeaders } = await mkApp({ scanIntervalMs: 0 });
    const id = await addIncoming(db, dataDir, 'incoming/abc', 'Vol.2');
    expect((await classify(app, id, { newTitle: { kind: 'movie', name: 'X' } }, actorHeaders)).statusCode).toBe(200);
    expect((await db.source.findFirstOrThrow()).path).toMatch(/\.mkv$/);
  });
  it('400 quando série/anime não traz temporada e episódio (nada gravado)', async () => {
    const { app, db, dataDir, actorHeaders } = await mkApp({ scanIntervalMs: 0 });
    const id = await addIncoming(db, dataDir, 'importar/a.mkv');
    for (const body of [{ newTitle: { kind: 'series', name: 'X' } }, { newTitle: { kind: 'anime', name: 'X' }, seasonNumber: 1 }]) {
      const res = await classify(app, id, body, actorHeaders);
      expect(res.statusCode).toBe(400);
      expect(res.json().error.code).toBe('VALIDATION');
    }
    expect(await db.title.count()).toBe(0);
    expect(await db.incomingFile.count()).toBe(1);
  });
  it('400 com titleId e newTitle juntos; 404 com titleId inexistente', async () => {
    const { app, db, dataDir, actorHeaders } = await mkApp({ scanIntervalMs: 0 });
    const id = await addIncoming(db, dataDir, 'importar/a.mkv');
    expect((await classify(app, id, { titleId: 1, newTitle: { kind: 'movie', name: 'X' } }, actorHeaders)).statusCode).toBe(400);
    expect((await classify(app, id, { titleId: 99 }, actorHeaders)).statusCode).toBe(404);
  });
  it('409 quando o playable já tem original; nada muda', async () => {
    const { app, db, dataDir, actorHeaders } = await mkApp({ scanIntervalMs: 0 });
    const { titleId } = await seedMovie(db);
    const id = await addIncoming(db, dataDir, 'importar/a.mkv');
    const res = await classify(app, id, { titleId }, actorHeaders);
    expect(res.statusCode).toBe(409);
    expect(res.json().error.code).toBe('CONFLICT');
    expect(await db.incomingFile.count()).toBe(1);
    expect(existsSync(path.join(dataDir, 'importar/a.mkv'))).toBe(true);
  });
  it('playable reaproveitado sem original: a original volta a queued com a nova fonte', async () => {
    const { app, db, dataDir, actorHeaders } = await mkApp({ scanIntervalMs: 0 });
    const { titleId, playableId, sourceId } = await seedMovie(db);
    await db.source.delete({ where: { id: sourceId } });
    const id = await addIncoming(db, dataDir, 'importar/a.mkv');
    expect((await classify(app, id, { titleId }, actorHeaders)).json().id).toBe(playableId);
    const src = await db.source.findFirstOrThrow();
    expect(await db.version.findFirst({ where: { slot: 'original' }, select: { state: true, sourceId: true } })).toEqual({ state: 'queued', sourceId: src.id });
    expect(await db.version.count()).toBe(5);
  });
  describe('conflito de gravação (P2002/P2034)', () => {
    // dublê: só o $transaction falha `vezes` vezes; depois chama o de verdade
    const comFalhas = (db: Db, codigo: string, vezes: number) => {
      const real = db.$transaction.bind(db) as (...a: unknown[]) => Promise<unknown>;
      let n = 0;
      return vi.spyOn(db, '$transaction').mockImplementation(((...a: unknown[]) =>
        n++ < vezes ? Promise.reject(Object.assign(new Error('conflito simulado'), { code: codigo })) : real(...a)) as never);
    };
    const novo = { newTitle: { kind: 'movie', name: 'X' } };

    it('duas falhas seguidas e depois sucesso: 200 na terceira tentativa, com o arquivo movido', async () => {
      const { app, db, dataDir, actorHeaders } = await mkApp({ scanIntervalMs: 0 });
      const id = await addIncoming(db, dataDir, 'importar/a.mkv');
      const tx = comFalhas(db, 'P2034', 2);
      const res = await classify(app, id, novo, actorHeaders);
      expect(res.statusCode, res.body).toBe(200);
      expect(tx).toHaveBeenCalledTimes(3);
      expect(await db.incomingFile.count()).toBe(0);
      expect(existsSync(path.join(dataDir, 'importar/a.mkv'))).toBe(false);
    });
    it('três falhas: 409 e o arquivo continua na entrada', async () => {
      const { app, db, dataDir, actorHeaders } = await mkApp({ scanIntervalMs: 0 });
      const id = await addIncoming(db, dataDir, 'importar/a.mkv');
      const tx = comFalhas(db, 'P2002', 3);
      const res = await classify(app, id, novo, actorHeaders);
      expect(res.statusCode).toBe(409);
      expect(res.json().error.message).toBe('Outro pedido mexeu no mesmo item; tente de novo');
      expect(tx).toHaveBeenCalledTimes(3);
      expect(await db.incomingFile.count()).toBe(1);
      expect(existsSync(path.join(dataDir, 'importar/a.mkv'))).toBe(true);
    });
    it('erro que não é P2002/P2034 não repete', async () => {
      const { app, db, dataDir, actorHeaders } = await mkApp({ scanIntervalMs: 0 });
      const id = await addIncoming(db, dataDir, 'importar/a.mkv');
      const tx = comFalhas(db, 'P2003', 5);
      expect((await classify(app, id, novo, actorHeaders)).statusCode).toBe(500);
      expect(tx).toHaveBeenCalledTimes(1);
    });
  });
  it('gancho onSourceCreated que lança não derruba o classify; atividade sem caminho de disco', async () => {
    const { app, db, dataDir, actorHeaders } = await mkApp({ hooks: { onSourceCreated: () => { throw new Error('x'); } } });
    const id = await addIncoming(db, dataDir, 'importar/a.mkv');
    const res = await classify(app, id, { newTitle: { kind: 'movie', name: 'A' } }, actorHeaders);
    expect(res.statusCode).toBe(200);
    const act = await db.activity.findFirstOrThrow({ where: { action: 'classify' } });
    expect(act.before).toEqual({ id, filename: 'a.mkv', size: 5 });
  });

  it('classificar depois de apagar não sobrescreve o arquivo devolvido à entrada', async () => {
    const { app, db, dataDir, actorHeaders } = await mkApp();
    const classify = (id: number, name: string) => app.inject({
      method: 'POST', url: `${IN}/${id}/classify`, headers: actorHeaders, payload: { newTitle: { kind: 'movie', name } },
    });
    const a = await classify(await addIncoming(db, dataDir, 'importar/a.mkv', 'a.mkv', 'PRIMEIRO'), 'A');
    const pa = a.json().id as number;
    expect((await app.inject({ method: 'DELETE', url: `/api/v1/playables/${pa}`, headers: actorHeaders })).statusCode).toBe(200);
    const devolvido = await db.incomingFile.findFirstOrThrow();
    const b = await classify(await addIncoming(db, dataDir, 'importar/b.mkv', 'b.mkv', 'SEGUNDO'), 'B');
    expect(b.statusCode).toBe(200);
    const novo = (await db.source.findFirstOrThrow({ where: { playableId: b.json().id } })).path;
    expect(novo).not.toBe(devolvido.path);
    expect(readFileSync(path.join(dataDir, devolvido.path), 'utf8')).toBe('PRIMEIRO');
    expect(readFileSync(path.join(dataDir, novo), 'utf8')).toBe('SEGUNDO');
  });

  it('409 com arquivo sumido e nada gravado', async () => {
    const { app, db, dataDir, actorHeaders } = await mkApp({ scanIntervalMs: 0 });
    const id = await addIncoming(db, dataDir, 'importar/a.mkv');
    rmSync(path.join(dataDir, 'importar/a.mkv'));
    const res = await classify(app, id, { newTitle: { kind: 'movie', name: 'X' } }, actorHeaders);
    expect(res.statusCode).toBe(409);
    for (const m of ['title', 'playable', 'source', 'version', 'activity'] as const) expect(await (db[m] as { count(): Promise<number> }).count(), m).toBe(0);
    expect(await db.incomingFile.count()).toBe(1);
  });
  it('404 e 401 sem sessão', async () => {
    const { app, db, dataDir, actorHeaders } = await mkApp({ scanIntervalMs: 0 });
    const id = await addIncoming(db, dataDir, 'importar/a.mkv');
    expect((await classify(app, 999, { titleId: 1 }, actorHeaders)).statusCode).toBe(404);
    expect((await classify(app, id, { newTitle: { kind: 'movie', name: 'X' } })).statusCode).toBe(401);
    expect(await db.title.count()).toBe(0);
  });

  describe('sincroniza as temporadas pelo TMDB', () => {
    const TMDB_ID = 105248;
    const ep = (n: number, name = `Ep ${n}`) => ({ episode_number: n, name, overview: `Sinopse ${n}`, still_path: '/e.jpg', air_date: '2024-05-0' + n });
    const temporada = (episodes: unknown[]) => ({ name: 'Temporada', overview: 'Sinopse da temporada', poster_path: '/p.jpg', episodes });
    const serieDoTmdb = { [`/tv/${TMDB_ID}`]: { seasons: [{ season_number: 1 }] }, [`/tv/${TMDB_ID}/season/1`]: temporada([ep(1, 'Nome do TMDB'), ep(2), ep(3)]) };
    const withToken = (fetch: typeof globalThis.fetch) => mkApp({ scanIntervalMs: 0, fetch }, { TMDB_API_TOKEN: 'k3y' });
    const serie = async (db: Db) => {
      const s = await seedEpisode(db, { season: 1, episode: 1, withPlayable: false });
      await db.title.update({ where: { id: s.titleId }, data: { tmdbId: TMDB_ID, tmdbKind: 'tv' } });
      return s;
    };

    it('episódio numa série com TMDB puxa as temporadas sozinho', async () => {
      const { app, db, dataDir, actorHeaders } = await withToken(tmdbPorCaminho(serieDoTmdb).fetch);
      const { titleId, episodeId } = await serie(db);
      const id = await addIncoming(db, dataDir, 'importar/a.mkv');
      const res = await classify(app, id, { titleId, seasonNumber: 1, episodeNumber: 1 }, actorHeaders);
      expect(res.statusCode).toBe(200);
      await vi.waitFor(async () => expect(await db.episode.count()).toBe(3), { timeout: 5000 });
      expect(await db.episode.findUniqueOrThrow({ where: { id: episodeId } })).toMatchObject({ name: 'Nome do TMDB' });
    });
    it('série nova escolhida do TMDB já nasce com todas as temporadas', async () => {
      const { app, db, dataDir, actorHeaders } = await withToken(tmdbPorCaminho(serieDoTmdb).fetch);
      const id = await addIncoming(db, dataDir, 'importar/a.mkv');
      const res = await classify(app, id, { newTitle: { kind: 'series', name: 'Cyberpunk', tmdbId: TMDB_ID, tmdbKind: 'tv' }, seasonNumber: 1, episodeNumber: 1 }, actorHeaders);
      expect(res.statusCode).toBe(200);
      await vi.waitFor(async () => expect(await db.episode.count()).toBe(3), { timeout: 5000 });
      expect(await db.playable.count()).toBe(1);
    });
    it('dois classify com a primeira sincronização ainda rodando dividem uma só', async () => {
      let soltar!: () => void;
      const porta = new Promise<void>((r) => { soltar = r; });
      const f = tmdbPorCaminho({ ...serieDoTmdb, [`/tv/${TMDB_ID}`]: async () => { await porta; return new Response(JSON.stringify({ seasons: [{ season_number: 1 }] })); } });
      const { app, db, dataDir, actorHeaders } = await withToken(f.fetch);
      const { titleId } = await serie(db);
      const a = await addIncoming(db, dataDir, 'importar/a.mkv');
      const b = await addIncoming(db, dataDir, 'importar/b.mkv');
      expect((await classify(app, a, { titleId, seasonNumber: 1, episodeNumber: 1 }, actorHeaders)).statusCode).toBe(200);
      expect((await classify(app, b, { titleId, seasonNumber: 1, episodeNumber: 2 }, actorHeaders)).statusCode).toBe(200);
      soltar();
      await vi.waitFor(async () => expect(await db.episode.count()).toBe(3), { timeout: 5000 });
      // a temporada é pedida uma vez só (o /tv/ID também é lido pelo completar do título, por isso não entra na conta)
      expect(f.calls.filter((c) => c === `/tv/${TMDB_ID}/season/1`)).toHaveLength(1);
    });
    it('TMDB fora não atrapalha o classify', async () => {
      const fetch = vi.fn(async () => { throw new Error('rede caiu'); });
      const { app, db, dataDir, actorHeaders } = await withToken(fetch as never);
      const { titleId } = await serie(db);
      const id = await addIncoming(db, dataDir, 'importar/a.mkv');
      const res = await classify(app, id, { titleId, seasonNumber: 1, episodeNumber: 1 }, actorHeaders);
      expect(res.statusCode).toBe(200);
      expect(await db.playable.count()).toBe(1);
      await vi.waitFor(() => expect(fetch).toHaveBeenCalled()); // o fundo roda antes de o app fechar
    });
    it('filme não dispara a sincronização', async () => {
      const { app, db, dataDir, actorHeaders } = await withToken(tmdbPorCaminho({}).fetch);
      const id = await addIncoming(db, dataDir, 'importar/a.mkv');
      const res = await classify(app, id, { newTitle: { kind: 'movie', name: 'Duna', tmdbId: 438631, tmdbKind: 'movie' } }, actorHeaders);
      expect(res.statusCode).toBe(200);
      expect(syncSeasons).not.toHaveBeenCalled();
    });
    it('série sem TMDB não dispara a sincronização', async () => {
      const { app, db, dataDir, actorHeaders } = await withToken(tmdbPorCaminho({}).fetch);
      const { titleId } = await seedEpisode(db, { season: 1, episode: 1, withPlayable: false });
      const id = await addIncoming(db, dataDir, 'importar/a.mkv');
      expect((await classify(app, id, { titleId, seasonNumber: 1, episodeNumber: 1 }, actorHeaders)).statusCode).toBe(200);
      expect(syncSeasons).not.toHaveBeenCalled();
    });
    it('série com TMDB mas sem chave não dispara a sincronização', async () => {
      const { app, db, dataDir, actorHeaders } = await mkApp({ scanIntervalMs: 0, fetch: tmdbPorCaminho({}).fetch });
      const { titleId } = await serie(db);
      const id = await addIncoming(db, dataDir, 'importar/a.mkv');
      expect((await classify(app, id, { titleId, seasonNumber: 1, episodeNumber: 1 }, actorHeaders)).statusCode).toBe(200);
      expect(syncSeasons).not.toHaveBeenCalled();
    });
    it('a leitura do título falhando depois do commit não vira 500', async () => {
      const { app, db, dataDir, actorHeaders } = await withToken(tmdbPorCaminho({}).fetch);
      const { titleId } = await serie(db);
      const id = await addIncoming(db, dataDir, 'importar/a.mkv');
      // a leitura do classify dentro da transação usa `tx`; a única chamada em `db.title` é a do gatilho
      vi.spyOn(db.title, 'findUnique').mockRejectedValueOnce(new Error('banco caiu'));
      const res = await classify(app, id, { titleId, seasonNumber: 1, episodeNumber: 1 }, actorHeaders);
      expect(res.statusCode).toBe(200);
      expect(await db.playable.count()).toBe(1);
      expect(syncSeasons).not.toHaveBeenCalled();
    });
  });
});

describe('discardIncoming', () => {
  it('apaga arquivo e linha e grava atividade', async () => {
    const { app, db, dataDir, actorHeaders } = await mkApp({ scanIntervalMs: 0 });
    const id = await addIncoming(db, dataDir, 'importar/a.mkv');
    const res = await app.inject({ method: 'DELETE', url: `${IN}/${id}`, headers: actorHeaders });
    expect(res.json()).toEqual({ ok: true });
    expect(existsSync(path.join(dataDir, 'importar/a.mkv'))).toBe(false);
    expect(await db.incomingFile.count()).toBe(0);
    expect(await db.activity.findMany({ select: { entity: true, action: true, entityId: true } })).toEqual([{ entity: 'incoming', action: 'discard', entityId: id }]);
  });
  it('409 e nada muda com caminho fora das pastas de entrada', async () => {
    const { app, db, dataDir, actorHeaders } = await mkApp({ scanIntervalMs: 0 });
    const id = await addIncoming(db, dataDir, 'media/1/poster.mkv');
    const res = await app.inject({ method: 'DELETE', url: `${IN}/${id}`, headers: actorHeaders });
    expect(res.statusCode).toBe(409);
    expect(existsSync(path.join(dataDir, 'media/1/poster.mkv'))).toBe(true);
    expect(await db.incomingFile.count()).toBe(1);
    expect(await db.activity.count()).toBe(0);
  });
  it('descartar um arquivo de torrents/ apaga o arquivo e a linha, e uma pasta de torrent já limpa some', async () => {
    const { app, db, dataDir, actorHeaders } = await mkApp({ scanIntervalMs: 0 });
    const now = new Date();
    const { id: torrentId } = await db.torrent.create({
      data: { infoHash: 'b'.repeat(40), name: 'T', origin: 'file', state: 'done', addedBy: 'Ana', createdAt: now, updatedAt: now },
    });
    const a = await addIncoming(db, dataDir, `torrents/${torrentId}/A.2020.mkv`);
    const b = await addIncoming(db, dataDir, `torrents/${torrentId}/B.2021.mkv`);
    for (const [i, incomingId] of [a, b].entries())
      await db.torrentFile.create({
        data: { torrentId, fileIndex: i, path: `${'AB'[i]}.202${i}.mkv`, size: 5n, kind: 'video', chosen: 1, incomingId, createdAt: now },
      });
    writeFileSync(path.join(dataDir, 'torrents', `${torrentId}.torrent`), 'x');
    const dir = path.join(dataDir, 'torrents', String(torrentId));

    expect((await app.inject({ method: 'DELETE', url: `${IN}/${a}`, headers: actorHeaders })).json()).toEqual({ ok: true });
    expect(existsSync(path.join(dir, 'A.2020.mkv'))).toBe(false);
    expect(await db.incomingFile.count({ where: { id: a } })).toBe(0);
    expect(existsSync(dir)).toBe(true); // o outro vídeo ainda espera

    expect((await app.inject({ method: 'DELETE', url: `${IN}/${b}`, headers: actorHeaders })).statusCode).toBe(200);
    expect(existsSync(dir)).toBe(false);
    expect(existsSync(path.join(dataDir, 'torrents', `${torrentId}.torrent`))).toBe(false);
    expect(await db.torrent.count({ where: { id: torrentId } })).toBe(1); // o card continua
  });
  it('o descarte continua recusando caminhos fora de importar/, incoming/, originals/ e torrents/', async () => {
    const { app, db, dataDir, actorHeaders } = await mkApp({ scanIntervalMs: 0 });
    for (const rel of ['media/1/a.mkv', 'torrentsx/a.mkv', 'Torrents/a.mkv', 'torrents/../media/b.mkv', 'torrents/../../fora.mkv']) {
      const abs = path.join(dataDir, rel);
      mkdirSync(path.dirname(abs), { recursive: true });
      writeFileSync(abs, 'x');
      const id = await insertIncoming(db, { path: rel, originalName: 'a.mkv', size: 1, ...suggestFromFilename('a.mkv') });
      const res = await app.inject({ method: 'DELETE', url: `${IN}/${id}`, headers: actorHeaders });
      expect(res.statusCode, rel).toBe(409);
      expect(existsSync(abs), rel).toBe(true);
      expect(await db.incomingFile.count({ where: { id } })).toBe(1);
    }
    rmSync(path.join(dataDir, '..', 'fora.mkv'), { force: true });
  });
  it('o descarte recusa caminho que sai do prefixo por .. e os legítimos de cada prefixo seguem 200', async () => {
    const { app, db, dataDir, actorHeaders } = await mkApp({ scanIntervalMs: 0 });
    const alvo = path.join(dataDir, 'media/z.mkv');
    mkdirSync(path.dirname(alvo), { recursive: true });
    writeFileSync(alvo, 'x');
    for (const p of ['incoming', 'importar', 'originals']) {
      const id = await insertIncoming(db, { path: `${p}/../media/z.mkv`, originalName: 'z.mkv', size: 1, ...suggestFromFilename('z.mkv') });
      const res = await app.inject({ method: 'DELETE', url: `${IN}/${id}`, headers: actorHeaders });
      expect(res.statusCode, p).toBe(409);
      expect(existsSync(alvo), p).toBe(true);
      expect(await db.incomingFile.count({ where: { id } })).toBe(1);
    }
    for (const rel of ['incoming/ok.mkv', 'importar/sub/ok.mkv', 'originals/1/ok.mkv']) {
      const id = await addIncoming(db, dataDir, rel);
      expect((await app.inject({ method: 'DELETE', url: `${IN}/${id}`, headers: actorHeaders })).statusCode, rel).toBe(200);
      expect(existsSync(path.join(dataDir, rel)), rel).toBe(false);
    }
  });
  it('409 e nada muda se uma fonte usa o mesmo caminho', async () => {
    const { app, db, dataDir, actorHeaders } = await mkApp({ scanIntervalMs: 0 });
    const { sourceId } = await seedMovie(db);
    const id = await addIncoming(db, dataDir, 'originals/9/9.mkv');
    await db.source.update({ where: { id: sourceId }, data: { path: 'originals/9/9.mkv' } });
    const res = await app.inject({ method: 'DELETE', url: `${IN}/${id}`, headers: actorHeaders });
    expect(res.statusCode).toBe(409);
    expect(existsSync(path.join(dataDir, 'originals/9/9.mkv'))).toBe(true);
    expect(await db.incomingFile.count()).toBe(1);
  });
  it('dois descartes simultâneos: um 200 e um 404, uma atividade', async () => {
    const { app, db, dataDir, actorHeaders } = await mkApp({ scanIntervalMs: 0 });
    const id = await addIncoming(db, dataDir, 'importar/a.mkv');
    const res = await Promise.all([1, 2].map(() => app.inject({ method: 'DELETE', url: `${IN}/${id}`, headers: actorHeaders })));
    expect(res.map((r) => r.statusCode).sort()).toEqual([200, 404]);
    expect(await db.activity.count()).toBe(1);
  });
  it('arquivo já ausente não é erro; 404; 401 sem sessão', async () => {
    const { app, db, dataDir, actorHeaders } = await mkApp({ scanIntervalMs: 0 });
    const id = await insertIncoming(db, { path: 'importar/some.mkv', originalName: 'some.mkv', size: 1, ...suggestFromFilename('some.mkv') });
    expect((await app.inject({ method: 'DELETE', url: `${IN}/${id}` })).statusCode).toBe(401);
    expect((await app.inject({ method: 'DELETE', url: `${IN}/${id}`, headers: actorHeaders })).statusCode).toBe(200);
    expect((await app.inject({ method: 'DELETE', url: `${IN}/${id}`, headers: actorHeaders })).statusCode).toBe(404);
    expect(dataDir).toBeTruthy();
  });
});
