import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Db } from '../../src/db/index.js';
import { insertIncoming, suggestFromFilename } from '../../src/catalog/incoming-store.js';
import { closeApps, makeApp, seedEpisode, seedMovie } from './helpers.js';

// ready() antes: a varredura inicial apaga linhas de importar/ sem arquivo, e os testes as criam depois
const mkApp = async (...a: Parameters<typeof makeApp>) => {
  const t = await makeApp(...a);
  await t.app.ready();
  return t;
};

afterEach(closeApps);

const IN = '/api/v1/incoming';

/** Cria o arquivo em disco e a linha de entrada. */
function addIncoming(db: Db, dataDir: string, rel: string, name = path.basename(rel), content = 'video') {
  const abs = path.join(dataDir, rel);
  mkdirSync(path.dirname(abs), { recursive: true });
  writeFileSync(abs, content);
  return insertIncoming(db, { path: rel, originalName: name, size: content.length, ...suggestFromFilename(name) });
}
const count = (db: Db, table: string) => (db.prepare(`SELECT COUNT(*) n FROM ${table}`).get() as { n: number }).n;

const tmdbFetch = (results: unknown[] | 'erro') =>
  vi.fn(async () => (results === 'erro' ? new Response('x', { status: 500 }) : new Response(JSON.stringify({ results }))));
const hit = { id: 438631, title: 'Duna', original_title: 'Dune', release_date: '2021-09-15', overview: 'o', poster_path: '/p.jpg' };

describe('listIncoming', () => {
  it('sem chave: sugestão do nome e tmdb null; pagina por id', async () => {
    const { app, db, dataDir } = await mkApp({ scanIntervalMs: 0 });
    addIncoming(db, dataDir, 'importar/Duna.2021.mkv');
    addIncoming(db, dataDir, 'importar/Dark.S01E02.mkv');
    const res = await app.inject({ url: `${IN}?pageSize=1&page=2` });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.total).toBe(2);
    expect(body.items).toHaveLength(1);
    expect(body.items[0]).toMatchObject({ filename: 'Dark.S01E02.mkv', suggestedKind: 'series', suggestion: { season: 1, episode: 2, tmdb: null } });
  });
  it('com chave: busca no TMDB (filme/tv), devolve e grava', async () => {
    const fetch = tmdbFetch([hit]);
    const { app, db, dataDir } = await mkApp({ scanIntervalMs: 0, fetch: fetch as never }, { TMDB_API_KEY: 'k' });
    addIncoming(db, dataDir, 'importar/Duna.2021.mkv');
    const res = await app.inject({ url: IN });
    expect(res.json().items[0].suggestion.tmdb).toMatchObject({ tmdbId: 438631, name: 'Duna', tmdbKind: 'movie' });
    expect(String((fetch.mock.calls as unknown[][])[0]![0])).toContain('/search/movie');
    const saved = JSON.parse((db.prepare('SELECT suggestion s FROM incoming_files').get() as { s: string }).s);
    expect(saved.tmdb.tmdbId).toBe(438631);
  });
  it('TMDB falhando não derruba a lista', async () => {
    const { app, db, dataDir } = await mkApp({ scanIntervalMs: 0, fetch: tmdbFetch('erro') as never }, { TMDB_API_KEY: 'k' });
    addIncoming(db, dataDir, 'importar/Duna.2021.mkv');
    const res = await app.inject({ url: IN });
    expect(res.statusCode).toBe(200);
    expect(res.json().items[0].suggestion.tmdb).toBeNull();
  });
});

describe('listIncoming com muitas linhas', () => {
  const seed = (db: Db, dataDir: string) => {
    for (let i = 0; i < 10; i++) addIncoming(db, dataDir, `importar/Filme${i}.2020.mkv`);
  };
  it('TMDB fora: no máximo 4 consultas e o resto fica null', async () => {
    const fetch = tmdbFetch('erro');
    const { app, db, dataDir } = await mkApp({ scanIntervalMs: 0, fetch: fetch as never }, { TMDB_API_KEY: 'k' });
    seed(db, dataDir);
    const res = await app.inject({ url: `${IN}?pageSize=50` });
    expect(res.statusCode).toBe(200);
    expect(fetch.mock.calls.length).toBeLessThanOrEqual(4);
    expect(res.json().items.every((i: { suggestion: { tmdb: unknown } }) => i.suggestion.tmdb === null)).toBe(true);
  });
  it('TMDB ok: as 10 sugestões são preenchidas', async () => {
    const { app, db, dataDir } = await mkApp({ scanIntervalMs: 0, fetch: tmdbFetch([hit]) as never }, { TMDB_API_KEY: 'k' });
    seed(db, dataDir);
    const res = await app.inject({ url: `${IN}?pageSize=50` });
    expect(res.json().items.filter((i: { suggestion: { tmdb: unknown } }) => i.suggestion.tmdb !== null)).toHaveLength(10);
  });
});

describe('classifyIncoming', () => {
  const classify = (app: import('fastify').FastifyInstance, id: number, payload: unknown, headers?: Record<string, string>) =>
    app.inject({ method: 'POST', url: `${IN}/${id}/classify`, headers, payload: payload as never });

  it('filme com título novo: move o arquivo, cria fonte e 5 versões, apaga a entrada, atividade e gancho', async () => {
    const onSourceCreated = vi.fn();
    const { app, db, dataDir, actorHeaders } = await mkApp({ scanIntervalMs: 0, hooks: { onSourceCreated } });
    const id = addIncoming(db, dataDir, 'importar/Duna.2021.MKV');
    const res = await classify(app, id, { newTitle: { kind: 'movie', name: 'Duna', year: 2021, posterPath: '/p.jpg' } }, actorHeaders);
    expect(res.statusCode).toBe(200);
    const p = res.json();
    expect(p).toMatchObject({ episodeId: null });
    const src = db.prepare('SELECT * FROM sources').get() as { id: number; role: string; path: string; size: number; playable_id: number };
    expect(src).toMatchObject({ role: 'original', path: `originals/${p.id}/${src.id}.mkv`, size: 5, playable_id: p.id });
    expect(existsSync(path.join(dataDir, src.path))).toBe(true);
    expect(existsSync(path.join(dataDir, 'importar/Duna.2021.MKV'))).toBe(false);
    expect(db.prepare('SELECT slot, state, source_id s FROM versions ORDER BY id').all()).toEqual([
      { slot: 'original', state: 'queued', s: src.id }, { slot: '2160p', state: 'off', s: null },
      { slot: '1080p', state: 'off', s: null }, { slot: '720p', state: 'off', s: null }, { slot: '360p', state: 'off', s: null },
    ]);
    expect(count(db, 'incoming_files')).toBe(0);
    expect(db.prepare('SELECT entity, action, entity_id e, actor, summary FROM activity').all()).toEqual([
      { entity: 'incoming', action: 'classify', e: id, actor: 'Ana', summary: 'Arquivo "Duna.2021.MKV" classificado em "Duna"' },
    ]);
    expect(db.prepare('SELECT poster_path p FROM titles').get()).toEqual({ p: 'tmdb/w500/p.jpg' });
    expect(onSourceCreated).toHaveBeenCalledWith({ id: src.id, playableId: p.id, role: 'original', slot: null });
  });

  it('episódio com titleId: cria temporada e episódio; o segundo reaproveita a temporada', async () => {
    const { app, db, dataDir, actorHeaders } = await mkApp({ scanIntervalMs: 0 });
    const { titleId } = seedEpisode(db, { season: 1, episode: 9, withPlayable: false });
    db.prepare('DELETE FROM seasons').run();
    const a = addIncoming(db, dataDir, 'importar/a.mp4');
    const b = addIncoming(db, dataDir, 'importar/b.mp4');
    const r1 = await classify(app, a, { titleId, seasonNumber: 2, episodeNumber: 1 }, actorHeaders);
    const r2 = await classify(app, b, { titleId, seasonNumber: 2, episodeNumber: 2 }, actorHeaders);
    expect([r1.statusCode, r2.statusCode]).toEqual([200, 200]);
    expect(r1.json().episodeId).not.toBeNull();
    expect(count(db, 'seasons')).toBe(1);
    expect(db.prepare('SELECT number FROM episodes ORDER BY number').all()).toEqual([{ number: 1 }, { number: 2 }]);
    expect(count(db, 'playables')).toBe(2);
    expect(db.prepare('SELECT path FROM sources ORDER BY id').all()).toEqual([
      { path: `originals/${r1.json().id}/1.mp4` }, { path: `originals/${r2.json().id}/2.mp4` },
    ]);
  });
  it('episódio já existente sem playable reaproveita o episódio e cria o playable', async () => {
    const { app, db, dataDir, actorHeaders } = await mkApp({ scanIntervalMs: 0 });
    const { titleId, episodeId } = seedEpisode(db, { withPlayable: false });
    const id = addIncoming(db, dataDir, 'importar/a');
    const res = await classify(app, id, { titleId, seasonNumber: 1, episodeNumber: 1 }, actorHeaders);
    expect(res.json().episodeId).toBe(episodeId);
    expect(count(db, 'episodes')).toBe(1);
    expect((db.prepare('SELECT path FROM sources').get() as { path: string }).path).toMatch(/\.mkv$/);
  });
  it('linha sem extensão e original_name sem extensão de vídeo vira .mkv', async () => {
    const { app, db, dataDir, actorHeaders } = await mkApp({ scanIntervalMs: 0 });
    const id = addIncoming(db, dataDir, 'incoming/abc', 'Vol.2');
    expect((await classify(app, id, { newTitle: { kind: 'movie', name: 'X' } }, actorHeaders)).statusCode).toBe(200);
    expect((db.prepare('SELECT path FROM sources').get() as { path: string }).path).toMatch(/\.mkv$/);
  });
  it('400 quando série/anime não traz temporada e episódio (nada gravado)', async () => {
    const { app, db, dataDir, actorHeaders } = await mkApp({ scanIntervalMs: 0 });
    const id = addIncoming(db, dataDir, 'importar/a.mkv');
    for (const body of [{ newTitle: { kind: 'series', name: 'X' } }, { newTitle: { kind: 'anime', name: 'X' }, seasonNumber: 1 }]) {
      const res = await classify(app, id, body, actorHeaders);
      expect(res.statusCode).toBe(400);
      expect(res.json().error.code).toBe('VALIDATION');
    }
    expect(count(db, 'titles')).toBe(0);
    expect(count(db, 'incoming_files')).toBe(1);
  });
  it('400 com titleId e newTitle juntos; 404 com titleId inexistente', async () => {
    const { app, db, dataDir, actorHeaders } = await mkApp({ scanIntervalMs: 0 });
    const id = addIncoming(db, dataDir, 'importar/a.mkv');
    expect((await classify(app, id, { titleId: 1, newTitle: { kind: 'movie', name: 'X' } }, actorHeaders)).statusCode).toBe(400);
    expect((await classify(app, id, { titleId: 99 }, actorHeaders)).statusCode).toBe(404);
  });
  it('409 quando o playable já tem original; nada muda', async () => {
    const { app, db, dataDir, actorHeaders } = await mkApp({ scanIntervalMs: 0 });
    const { titleId } = seedMovie(db);
    const id = addIncoming(db, dataDir, 'importar/a.mkv');
    const res = await classify(app, id, { titleId }, actorHeaders);
    expect(res.statusCode).toBe(409);
    expect(res.json().error.code).toBe('CONFLICT');
    expect(count(db, 'incoming_files')).toBe(1);
    expect(existsSync(path.join(dataDir, 'importar/a.mkv'))).toBe(true);
  });
  it('playable reaproveitado sem original: a original volta a queued com a nova fonte', async () => {
    const { app, db, dataDir, actorHeaders } = await mkApp({ scanIntervalMs: 0 });
    const { titleId, playableId, sourceId } = seedMovie(db);
    db.prepare('DELETE FROM sources WHERE id = ?').run(sourceId);
    const id = addIncoming(db, dataDir, 'importar/a.mkv');
    expect((await classify(app, id, { titleId }, actorHeaders)).json().id).toBe(playableId);
    const src = db.prepare('SELECT id FROM sources').get() as { id: number };
    expect(db.prepare(`SELECT state, source_id s FROM versions WHERE slot = 'original'`).get()).toEqual({ state: 'queued', s: src.id });
    expect(count(db, 'versions')).toBe(5);
  });
  it('gancho onSourceCreated que lança não derruba o classify; atividade sem caminho de disco', async () => {
    const { app, db, dataDir, actorHeaders } = await mkApp({ hooks: { onSourceCreated: () => { throw new Error('x'); } } });
    const id = addIncoming(db, dataDir, 'importar/a.mkv');
    const res = await classify(app, id, { newTitle: { kind: 'movie', name: 'A' } }, actorHeaders);
    expect(res.statusCode).toBe(200);
    const act = db.prepare(`SELECT before FROM activity WHERE action = 'classify'`).get() as { before: string };
    expect(JSON.parse(act.before)).toEqual({ id, filename: 'a.mkv', size: 5 });
  });

  it('id reaproveitado depois de apagar não sobrescreve o arquivo devolvido à entrada', async () => {
    const { app, db, dataDir, actorHeaders } = await mkApp();
    const classify = (id: number, name: string) => app.inject({
      method: 'POST', url: `${IN}/${id}/classify`, headers: actorHeaders, payload: { newTitle: { kind: 'movie', name } },
    });
    const a = await classify(addIncoming(db, dataDir, 'importar/a.mkv', 'a.mkv', 'PRIMEIRO'), 'A');
    const pa = a.json().id as number;
    expect((await app.inject({ method: 'DELETE', url: `/api/v1/playables/${pa}`, headers: actorHeaders })).statusCode).toBe(200);
    const devolvido = db.prepare('SELECT id, path FROM incoming_files').get() as { id: number; path: string };
    const b = await classify(addIncoming(db, dataDir, 'importar/b.mkv', 'b.mkv', 'SEGUNDO'), 'B');
    expect(b.statusCode).toBe(200);
    const novo = (db.prepare('SELECT path FROM sources WHERE playable_id = ?').get(b.json().id) as { path: string }).path;
    expect(novo).not.toBe(devolvido.path);
    expect(readFileSync(path.join(dataDir, devolvido.path), 'utf8')).toBe('PRIMEIRO');
    expect(readFileSync(path.join(dataDir, novo), 'utf8')).toBe('SEGUNDO');
  });

  it('409 com arquivo sumido e nada gravado', async () => {
    const { app, db, dataDir, actorHeaders } = await mkApp({ scanIntervalMs: 0 });
    const id = addIncoming(db, dataDir, 'importar/a.mkv');
    rmSync(path.join(dataDir, 'importar/a.mkv'));
    const res = await classify(app, id, { newTitle: { kind: 'movie', name: 'X' } }, actorHeaders);
    expect(res.statusCode).toBe(409);
    for (const t of ['titles', 'playables', 'sources', 'versions', 'activity']) expect(count(db, t), t).toBe(0);
    expect(count(db, 'incoming_files')).toBe(1);
  });
  it('404 e 400 sem ator', async () => {
    const { app, db, dataDir, actorHeaders } = await mkApp({ scanIntervalMs: 0 });
    const id = addIncoming(db, dataDir, 'importar/a.mkv');
    expect((await classify(app, 999, { titleId: 1 }, actorHeaders)).statusCode).toBe(404);
    expect((await classify(app, id, { newTitle: { kind: 'movie', name: 'X' } })).statusCode).toBe(400);
    expect(count(db, 'titles')).toBe(0);
  });
});

describe('discardIncoming', () => {
  it('apaga arquivo e linha e grava atividade', async () => {
    const { app, db, dataDir, actorHeaders } = await mkApp({ scanIntervalMs: 0 });
    const id = addIncoming(db, dataDir, 'importar/a.mkv');
    const res = await app.inject({ method: 'DELETE', url: `${IN}/${id}`, headers: actorHeaders });
    expect(res.json()).toEqual({ ok: true });
    expect(existsSync(path.join(dataDir, 'importar/a.mkv'))).toBe(false);
    expect(count(db, 'incoming_files')).toBe(0);
    expect(db.prepare('SELECT entity, action, entity_id e FROM activity').all()).toEqual([{ entity: 'incoming', action: 'discard', e: id }]);
  });
  it('409 e nada muda com caminho fora das pastas de entrada', async () => {
    const { app, db, dataDir, actorHeaders } = await mkApp({ scanIntervalMs: 0 });
    const id = addIncoming(db, dataDir, 'media/1/poster.mkv');
    const res = await app.inject({ method: 'DELETE', url: `${IN}/${id}`, headers: actorHeaders });
    expect(res.statusCode).toBe(409);
    expect(existsSync(path.join(dataDir, 'media/1/poster.mkv'))).toBe(true);
    expect(count(db, 'incoming_files')).toBe(1);
    expect(count(db, 'activity')).toBe(0);
  });
  it('409 e nada muda se uma fonte usa o mesmo caminho', async () => {
    const { app, db, dataDir, actorHeaders } = await mkApp({ scanIntervalMs: 0 });
    const { sourceId } = seedMovie(db);
    const id = addIncoming(db, dataDir, 'originals/9/9.mkv');
    db.prepare('UPDATE sources SET path = ? WHERE id = ?').run('originals/9/9.mkv', sourceId);
    const res = await app.inject({ method: 'DELETE', url: `${IN}/${id}`, headers: actorHeaders });
    expect(res.statusCode).toBe(409);
    expect(existsSync(path.join(dataDir, 'originals/9/9.mkv'))).toBe(true);
    expect(count(db, 'incoming_files')).toBe(1);
  });
  it('arquivo já ausente não é erro; 404; 400 sem ator', async () => {
    const { app, db, dataDir, actorHeaders } = await mkApp({ scanIntervalMs: 0 });
    const id = insertIncoming(db, { path: 'importar/some.mkv', originalName: 'some.mkv', size: 1, ...suggestFromFilename('some.mkv') });
    expect((await app.inject({ method: 'DELETE', url: `${IN}/${id}` })).statusCode).toBe(400);
    expect((await app.inject({ method: 'DELETE', url: `${IN}/${id}`, headers: actorHeaders })).statusCode).toBe(200);
    expect((await app.inject({ method: 'DELETE', url: `${IN}/${id}`, headers: actorHeaders })).statusCode).toBe(404);
    expect(dataDir).toBeTruthy();
  });
});
