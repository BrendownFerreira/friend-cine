import { existsSync } from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { Db } from '../../src/db/index.js';
import { closeApps, makeApp, seedEpisode, seedMovie, touch } from './helpers.js';

afterEach(closeApps);

const exists = (dataDir: string, rel: string) => existsSync(path.join(dataDir, rel));
const incoming = (db: Db) => db.prepare('SELECT path, original_name AS name FROM incoming_files ORDER BY id').all();
const activity = (db: Db) => db.prepare('SELECT entity, action, actor, before, summary FROM activity ORDER BY id').all() as
  { entity: string; action: string; actor: string; before: string; summary: string }[];
const count = (db: Db, table: string) => (db.prepare(`SELECT COUNT(*) n FROM ${table}`).get() as { n: number }).n;

/** Arquivos em disco de um playable semeado: original, mídia derivada. */
function files(dataDir: string, p: number, s: number) {
  touch(dataDir, `originals/${p}/1.mkv`);
  touch(dataDir, `media/${p}/${s}/hls/index.m3u8`);
  touch(dataDir, `media/${p}/poster.jpg`);
}

describe('deleteTitle', () => {
  it('padrão: devolve a fonte à entrada, remove a mídia e grava atividade', async () => {
    const calls: string[] = [];
    const { app, db, dataDir, actorHeaders } = await makeApp({
      hooks: {
        beforeDeleteMedia: async (t) => { calls.push(`before ${t.playableIds} ${t.sourceIds} rows=${count(db, 'titles')}`); },
        onPlayablesDeleted: (ids) => { calls.push(`after ${ids} rows=${count(db, 'titles')}`); },
      },
    });
    const { titleId, playableId, sourceId } = seedMovie(db, { name: 'Duna', year: 2021 });
    files(dataDir, playableId, sourceId);
    const res = await app.inject({ method: 'DELETE', url: `/api/v1/titles/${titleId}`, headers: actorHeaders });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ ok: true });
    expect(calls).toEqual([`before ${playableId} ${sourceId} rows=1`, `after ${playableId} rows=0`]);
    expect(incoming(db)).toEqual([{ path: `originals/${playableId}/1.mkv`, name: 'Duna (2021).mkv' }]);
    expect(exists(dataDir, `originals/${playableId}/1.mkv`)).toBe(true);
    expect(exists(dataDir, `media/${playableId}`)).toBe(false);
    for (const t of ['titles', 'playables', 'sources', 'versions']) expect(count(db, t), t).toBe(0);
    const [a] = activity(db);
    expect(a).toMatchObject({ entity: 'title', action: 'delete', actor: 'Ana' });
    expect(JSON.parse(a!.before).name).toBe('Duna');
  });
  it('deleteOriginals=true apaga o arquivo e a pasta, sem linha de entrada', async () => {
    const { app, db, dataDir, actorHeaders } = await makeApp();
    const { titleId, playableId, sourceId } = seedMovie(db);
    files(dataDir, playableId, sourceId);
    const res = await app.inject({ method: 'DELETE', url: `/api/v1/titles/${titleId}?deleteOriginals=true`, headers: actorHeaders });
    expect(res.statusCode).toBe(200);
    expect(exists(dataDir, `originals/${playableId}`)).toBe(false);
    expect(exists(dataDir, `media/${playableId}`)).toBe(false);
    expect(incoming(db)).toEqual([]);
  });
  it('série com vários episódios: todos os playables, ganchos com todos os ids', async () => {
    let seen: { playableIds: number[]; sourceIds: number[] } | undefined;
    let deleted: number[] = [];
    const { app, db, dataDir, actorHeaders } = await makeApp({
      hooks: { beforeDeleteMedia: async (t) => { seen = t; }, onPlayablesDeleted: (ids) => { deleted = ids; } },
    });
    const e1 = seedEpisode(db, { name: 'Dark', episode: 1 });
    const e2 = seedEpisode(db, { titleId: e1.titleId, episode: 2 });
    files(dataDir, e1.playableId!, e1.sourceId!);
    files(dataDir, e2.playableId!, e2.sourceId!);
    expect((await app.inject({ method: 'DELETE', url: `/api/v1/titles/${e1.titleId}`, headers: actorHeaders })).statusCode).toBe(200);
    expect(seen!.playableIds.sort()).toEqual([e1.playableId, e2.playableId].sort());
    expect(seen!.sourceIds.sort()).toEqual([e1.sourceId, e2.sourceId].sort());
    expect(deleted.sort()).toEqual(seen!.playableIds.sort());
    expect(incoming(db)).toEqual([
      { path: `originals/${e1.playableId}/1.mkv`, name: 'Dark S01E01.mkv' },
      { path: `originals/${e2.playableId}/1.mkv`, name: 'Dark S01E02.mkv' },
    ]);
    for (const t of ['titles', 'seasons', 'episodes', 'playables', 'sources']) expect(count(db, t), t).toBe(0);
  });
  it('título sem vídeo apaga e não chama onPlayablesDeleted com ids', async () => {
    const { app, db, actorHeaders } = await makeApp();
    const { titleId } = seedEpisode(db, { withPlayable: false });
    expect((await app.inject({ method: 'DELETE', url: `/api/v1/titles/${titleId}`, headers: actorHeaders })).statusCode).toBe(200);
    expect(count(db, 'titles')).toBe(0);
  });
  it('se beforeDeleteMedia lançar, nada muda', async () => {
    const { app, db, dataDir, actorHeaders } = await makeApp({
      hooks: { beforeDeleteMedia: async () => { throw new Error('processo preso'); } },
    });
    const { titleId, playableId, sourceId } = seedMovie(db);
    files(dataDir, playableId, sourceId);
    const res = await app.inject({ method: 'DELETE', url: `/api/v1/titles/${titleId}`, headers: actorHeaders });
    expect(res.statusCode).toBe(500);
    expect(count(db, 'titles')).toBe(1);
    expect(incoming(db)).toEqual([]);
    expect(activity(db)).toEqual([]);
    expect(exists(dataDir, `media/${playableId}/poster.jpg`)).toBe(true);
  });
  it('404, 400 sem ator e 400 com deleteOriginals inválido', async () => {
    const { app, db, actorHeaders } = await makeApp();
    const { titleId } = seedMovie(db);
    expect((await app.inject({ method: 'DELETE', url: '/api/v1/titles/999', headers: actorHeaders })).statusCode).toBe(404);
    expect((await app.inject({ method: 'DELETE', url: `/api/v1/titles/${titleId}` })).statusCode).toBe(400);
    expect((await app.inject({ method: 'DELETE', url: `/api/v1/titles/${titleId}?deleteOriginals=xyz`, headers: actorHeaders })).statusCode).toBe(400);
    expect(count(db, 'titles')).toBe(1);
  });
});

describe('deletePlayable', () => {
  it('apaga só o episódio pedido, mantém o título; padrão devolve à entrada', async () => {
    const calls: string[] = [];
    const { app, db, dataDir, actorHeaders } = await makeApp({
      hooks: { beforeDeleteMedia: async (t) => { calls.push(`before ${t.playableIds}/${t.sourceIds}`); }, onPlayablesDeleted: (i) => { calls.push(`after ${i}`); } },
    });
    const e1 = seedEpisode(db, { name: 'Dark', episode: 1 });
    const e2 = seedEpisode(db, { titleId: e1.titleId, episode: 2 });
    files(dataDir, e1.playableId!, e1.sourceId!);
    files(dataDir, e2.playableId!, e2.sourceId!);
    const res = await app.inject({ method: 'DELETE', url: `/api/v1/playables/${e1.playableId}`, headers: actorHeaders });
    expect(res.statusCode).toBe(200);
    expect(calls).toEqual([`before ${e1.playableId}/${e1.sourceId}`, `after ${e1.playableId}`]);
    expect(count(db, 'titles')).toBe(1);
    expect(count(db, 'playables')).toBe(1);
    expect(incoming(db)).toEqual([{ path: `originals/${e1.playableId}/1.mkv`, name: 'Dark S01E01.mkv' }]);
    expect(exists(dataDir, `originals/${e1.playableId}/1.mkv`)).toBe(true);
    expect(exists(dataDir, `media/${e1.playableId}`)).toBe(false);
    expect(exists(dataDir, `media/${e2.playableId}/poster.jpg`)).toBe(true);
    expect(activity(db)).toMatchObject([{ entity: 'playable', action: 'delete', actor: 'Ana' }]);
  });
  it('deleteOriginals=true apaga o arquivo', async () => {
    const { app, db, dataDir, actorHeaders } = await makeApp();
    const { playableId, sourceId } = seedMovie(db);
    files(dataDir, playableId, sourceId);
    await app.inject({ method: 'DELETE', url: `/api/v1/playables/${playableId}?deleteOriginals=true`, headers: actorHeaders });
    expect(exists(dataDir, `originals/${playableId}`)).toBe(false);
    expect(incoming(db)).toEqual([]);
  });
  it('se beforeDeleteMedia lançar, nada muda; 404; 400 sem ator', async () => {
    const { app, db, actorHeaders } = await makeApp({ hooks: { beforeDeleteMedia: async () => { throw new Error('x'); } } });
    const { playableId } = seedMovie(db);
    expect((await app.inject({ method: 'DELETE', url: `/api/v1/playables/${playableId}`, headers: actorHeaders })).statusCode).toBe(500);
    expect(count(db, 'playables')).toBe(1);
    expect((await app.inject({ method: 'DELETE', url: '/api/v1/playables/999', headers: actorHeaders })).statusCode).toBe(404);
    expect((await app.inject({ method: 'DELETE', url: `/api/v1/playables/${playableId}` })).statusCode).toBe(400);
  });
});

/** Acrescenta uma fonte custom 720p ligada à versão 720p do playable. */
function addCustom(db: Db, playableId: number) {
  const t = new Date().toISOString();
  const id = Number(db.prepare(
    `INSERT INTO sources (playable_id, role, slot, path, size, created_at, updated_at) VALUES (?, 'custom', '720p', ?, 1, ?, ?)`,
  ).run(playableId, `originals/${playableId}/2.mp4`, t, t).lastInsertRowid);
  db.prepare(`UPDATE versions SET state = 'ready', origin = 'custom', source_id = ?, hls_dir = 'x' WHERE playable_id = ? AND slot = '720p'`).run(id, playableId);
  return id;
}

describe('deleteSource', () => {
  it('custom: versão volta a off, arquivo vai para a entrada, media/<p>/<s> sai', async () => {
    const calls: string[] = [];
    const { app, db, dataDir, actorHeaders } = await makeApp({
      hooks: { beforeDeleteMedia: async (t) => { calls.push(`before ${t.playableIds.length}/${t.sourceIds}`); }, onPlayablesDeleted: () => { calls.push('after'); } },
    });
    const { playableId, sourceId } = seedMovie(db, { name: 'Duna', year: 2021 });
    files(dataDir, playableId, sourceId);
    const custom = addCustom(db, playableId);
    touch(dataDir, `originals/${playableId}/2.mp4`);
    touch(dataDir, `media/${playableId}/${custom}/hls/index.m3u8`);
    const res = await app.inject({ method: 'DELETE', url: `/api/v1/sources/${custom}`, headers: actorHeaders });
    expect(res.statusCode).toBe(200);
    expect(calls).toEqual([`before 0/${custom}`]);
    expect(db.prepare(`SELECT state, source_id AS s, hls_dir AS h FROM versions WHERE playable_id = ? AND slot = '720p'`).get(playableId))
      .toEqual({ state: 'off', s: null, h: null });
    expect(incoming(db)).toEqual([{ path: `originals/${playableId}/2.mp4`, name: 'Duna (2021).mp4' }]);
    expect(exists(dataDir, `originals/${playableId}/2.mp4`)).toBe(true);
    expect(exists(dataDir, `media/${playableId}/${custom}`)).toBe(false);
    expect(exists(dataDir, `media/${playableId}/${sourceId}/hls/index.m3u8`)).toBe(true);
    expect(count(db, 'playables')).toBe(1);
    expect(activity(db)).toMatchObject([{ entity: 'source', action: 'delete', actor: 'Ana' }]);
  });
  it('custom: sem gancho de playables apagados; deleteQuery não existe (sempre devolve à entrada)', async () => {
    const { app, db, dataDir, actorHeaders } = await makeApp();
    const { playableId } = seedMovie(db);
    const custom = addCustom(db, playableId);
    touch(dataDir, `originals/${playableId}/2.mp4`);
    await app.inject({ method: 'DELETE', url: `/api/v1/sources/${custom}?deleteOriginals=true`, headers: actorHeaders });
    expect(exists(dataDir, `originals/${playableId}/2.mp4`)).toBe(true);
    expect(incoming(db)).toHaveLength(1);
  });
  it('original → 400 e nada muda; 404; 400 sem ator', async () => {
    const { app, db, actorHeaders } = await makeApp();
    const { playableId, sourceId } = seedMovie(db);
    const res = await app.inject({ method: 'DELETE', url: `/api/v1/sources/${sourceId}`, headers: actorHeaders });
    expect(res.statusCode).toBe(400);
    expect(res.json().error.code).toBe('VALIDATION');
    expect(count(db, 'sources')).toBe(1);
    expect((await app.inject({ method: 'DELETE', url: '/api/v1/sources/999', headers: actorHeaders })).statusCode).toBe(404);
    expect((await app.inject({ method: 'DELETE', url: `/api/v1/sources/${playableId}` })).statusCode).toBe(400);
  });
  it('se beforeDeleteMedia lançar, nada muda', async () => {
    const { app, db, actorHeaders } = await makeApp({ hooks: { beforeDeleteMedia: async () => { throw new Error('x'); } } });
    const { playableId } = seedMovie(db);
    const custom = addCustom(db, playableId);
    expect((await app.inject({ method: 'DELETE', url: `/api/v1/sources/${custom}`, headers: actorHeaders })).statusCode).toBe(500);
    expect(count(db, 'sources')).toBe(2);
    expect(incoming(db)).toEqual([]);
  });
});

const slow = async () => { await new Promise((r) => setTimeout(r, 20)); };

describe('robustez do apagar', () => {
  it('fonte criada durante o gancho: 409 e nada é apagado', async () => {
    const h = { pid: 0 };
    const ctx = await makeApp({ hooks: { beforeDeleteMedia: async () => { addCustom(ctx.db, h.pid); } } });
    const { db } = ctx;
    const { titleId, playableId, sourceId } = seedMovie(db);
    h.pid = playableId;
    files(ctx.dataDir, playableId, sourceId);
    const res = await ctx.app.inject({ method: 'DELETE', url: `/api/v1/titles/${titleId}`, headers: ctx.actorHeaders });
    expect(res.statusCode).toBe(409);
    expect(res.json().error.code).toBe('CONFLICT');
    expect(count(db, 'titles')).toBe(1);
    expect(count(db, 'sources')).toBe(2);
    expect(incoming(db)).toEqual([]);
    expect(activity(db)).toEqual([]);
    expect(exists(ctx.dataDir, `originals/${playableId}/1.mkv`)).toBe(true);
  });
  it.each([false, true])('dois DELETE simultâneos (deleteOriginals=%s): um 200, um 404, uma atividade', async (del) => {
    const { app, db, dataDir, actorHeaders } = await makeApp({ hooks: { beforeDeleteMedia: slow } });
    const { titleId, playableId, sourceId } = seedMovie(db);
    files(dataDir, playableId, sourceId);
    const url = `/api/v1/titles/${titleId}?deleteOriginals=${del}`;
    const res = await Promise.all([1, 2].map(() => app.inject({ method: 'DELETE', url, headers: actorHeaders })));
    expect(res.map((r) => r.statusCode).sort()).toEqual([200, 404]);
    expect(activity(db)).toHaveLength(1);
    expect(incoming(db)).toHaveLength(del ? 0 : 1);
  });
  it('linha de entrada já existente com o mesmo path: 409 e nada apagado', async () => {
    const { app, db, dataDir, actorHeaders } = await makeApp();
    const { titleId, playableId, sourceId } = seedMovie(db);
    files(dataDir, playableId, sourceId);
    const t = new Date().toISOString();
    db.prepare(`INSERT INTO incoming_files (path, original_name, size, suggested_kind, suggestion, created_at, updated_at) VALUES (?, 'x.mkv', 1, 'movie', '{}', ?, ?)`)
      .run(`originals/${playableId}/1.mkv`, t, t);
    const res = await app.inject({ method: 'DELETE', url: `/api/v1/titles/${titleId}`, headers: actorHeaders });
    expect(res.statusCode).toBe(409);
    expect(count(db, 'titles')).toBe(1);
    expect(activity(db)).toEqual([]);
    expect(exists(dataDir, `media/${playableId}/poster.jpg`)).toBe(true);
  });
  it('onPlayablesDeleted que lança não derruba a resposta', async () => {
    const { app, db, actorHeaders } = await makeApp({ hooks: { onPlayablesDeleted: () => { throw new Error('sala'); } } });
    const { titleId } = seedMovie(db);
    expect((await app.inject({ method: 'DELETE', url: `/api/v1/titles/${titleId}`, headers: actorHeaders })).statusCode).toBe(200);
    expect(count(db, 'titles')).toBe(0);
  });
  it('path da fonte que escapa de originals/ não apaga o arquivo de fora', async () => {
    const { app, db, dataDir, actorHeaders } = await makeApp();
    const { titleId, playableId, sourceId } = seedMovie(db);
    files(dataDir, playableId, sourceId);
    touch(dataDir, 'importar/keep.mkv');
    db.prepare('UPDATE sources SET path = ? WHERE id = ?').run('originals/../importar/keep.mkv', sourceId);
    const res = await app.inject({ method: 'DELETE', url: `/api/v1/titles/${titleId}?deleteOriginals=true`, headers: actorHeaders });
    expect(res.statusCode).toBe(200);
    expect(exists(dataDir, 'importar/keep.mkv')).toBe(true);
  });
  it('fonte sem arquivo no disco: apaga sem criar linha fantasma na entrada', async () => {
    const { app, db, actorHeaders } = await makeApp();
    const { titleId } = seedMovie(db);
    expect((await app.inject({ method: 'DELETE', url: `/api/v1/titles/${titleId}`, headers: actorHeaders })).statusCode).toBe(200);
    expect(incoming(db)).toEqual([]);
  });
});
