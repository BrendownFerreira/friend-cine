import { existsSync } from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { Db } from '../../src/db/index.js';
import { closeApps, makeApp, seedEpisode, seedMovie, touch } from './helpers.js';

afterEach(closeApps);

const exists = (dataDir: string, rel: string) => existsSync(path.join(dataDir, rel));
const incoming = (db: Db) => db.incomingFile.findMany({ orderBy: { id: 'asc' }, select: { path: true, originalName: true } });
const activity = (db: Db) => db.activity.findMany({ orderBy: { id: 'asc' }, select: { entity: true, action: true, actor: true, before: true, summary: true } });
const count = (db: Db, table: 'title' | 'season' | 'episode' | 'playable' | 'source' | 'version') => (db[table] as { count(): Promise<number> }).count();

/** Arquivos em disco de um playable semeado: original, mídia derivada. */
function files(dataDir: string, p: number, s: number) {
  touch(dataDir, `originals/${p}/1.mkv`);
  touch(dataDir, `media/${p}/${s}/hls/index.m3u8`);
  touch(dataDir, `media/${p}/poster.jpg`);
}

describe('deleteTitle', () => {
  it('padrão: devolve a fonte à entrada, remove a mídia e grava atividade', async () => {
    const calls: string[] = [];
    const pending: Promise<unknown>[] = [];
    const { app, db, dataDir, actorHeaders } = await makeApp({
      hooks: {
        beforeDeleteMedia: async (t) => { calls.push(`before ${t.playableIds} ${t.sourceIds} rows=${await count(db, 'title')}`); },
        onPlayablesDeleted: (ids) => { pending.push(count(db, 'title').then((n) => calls.push(`after ${ids} rows=${n}`))); },
      },
    });
    const { titleId, playableId, sourceId } = await seedMovie(db, { name: 'Duna', year: 2021 });
    files(dataDir, playableId, sourceId);
    const res = await app.inject({ method: 'DELETE', url: `/api/v1/titles/${titleId}`, headers: actorHeaders });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ ok: true });
    await Promise.all(pending);
    expect(calls).toEqual([`before ${playableId} ${sourceId} rows=1`, `after ${playableId} rows=0`]);
    expect(await incoming(db)).toEqual([{ path: `originals/${playableId}/1.mkv`, originalName: 'Duna (2021).mkv' }]);
    expect(exists(dataDir, `originals/${playableId}/1.mkv`)).toBe(true);
    expect(exists(dataDir, `media/${playableId}`)).toBe(false);
    for (const t of ['title', 'playable', 'source', 'version'] as const) expect(await count(db, t), t).toBe(0);
    const [a] = await activity(db);
    expect(a).toMatchObject({ entity: 'title', action: 'delete', actor: 'Ana' });
    expect((a!.before as { name: string }).name).toBe('Duna');
  });
  it('deleteOriginals=true apaga o arquivo e a pasta, sem linha de entrada', async () => {
    const { app, db, dataDir, actorHeaders } = await makeApp();
    const { titleId, playableId, sourceId } = await seedMovie(db);
    files(dataDir, playableId, sourceId);
    const res = await app.inject({ method: 'DELETE', url: `/api/v1/titles/${titleId}?deleteOriginals=true`, headers: actorHeaders });
    expect(res.statusCode).toBe(200);
    expect(exists(dataDir, `originals/${playableId}`)).toBe(false);
    expect(exists(dataDir, `media/${playableId}`)).toBe(false);
    expect(await incoming(db)).toEqual([]);
  });
  it('série com vários episódios: todos os playables, ganchos com todos os ids', async () => {
    let seen: { playableIds: number[]; sourceIds: number[] } | undefined;
    let deleted: number[] = [];
    const { app, db, dataDir, actorHeaders } = await makeApp({
      hooks: { beforeDeleteMedia: async (t) => { seen = t; }, onPlayablesDeleted: (ids) => { deleted = ids; } },
    });
    const e1 = await seedEpisode(db, { name: 'Dark', episode: 1 });
    const e2 = await seedEpisode(db, { titleId: e1.titleId, episode: 2 });
    files(dataDir, e1.playableId!, e1.sourceId!);
    files(dataDir, e2.playableId!, e2.sourceId!);
    expect((await app.inject({ method: 'DELETE', url: `/api/v1/titles/${e1.titleId}`, headers: actorHeaders })).statusCode).toBe(200);
    expect(seen!.playableIds.sort()).toEqual([e1.playableId, e2.playableId].sort());
    expect(seen!.sourceIds.sort()).toEqual([e1.sourceId, e2.sourceId].sort());
    expect(deleted.sort()).toEqual(seen!.playableIds.sort());
    expect(await incoming(db)).toEqual([
      { path: `originals/${e1.playableId}/1.mkv`, originalName: 'Dark S01E01.mkv' },
      { path: `originals/${e2.playableId}/1.mkv`, originalName: 'Dark S01E02.mkv' },
    ]);
    for (const t of ['title', 'season', 'episode', 'playable', 'source'] as const) expect(await count(db, t), t).toBe(0);
  });
  it('título sem vídeo apaga e não chama onPlayablesDeleted com ids', async () => {
    const { app, db, actorHeaders } = await makeApp();
    const { titleId } = await seedEpisode(db, { withPlayable: false });
    expect((await app.inject({ method: 'DELETE', url: `/api/v1/titles/${titleId}`, headers: actorHeaders })).statusCode).toBe(200);
    expect(await count(db, 'title')).toBe(0);
  });
  it('se beforeDeleteMedia lançar, nada muda', async () => {
    const { app, db, dataDir, actorHeaders } = await makeApp({
      hooks: { beforeDeleteMedia: async () => { throw new Error('processo preso'); } },
    });
    const { titleId, playableId, sourceId } = await seedMovie(db);
    files(dataDir, playableId, sourceId);
    const res = await app.inject({ method: 'DELETE', url: `/api/v1/titles/${titleId}`, headers: actorHeaders });
    expect(res.statusCode).toBe(500);
    expect(await count(db, 'title')).toBe(1);
    expect(await incoming(db)).toEqual([]);
    expect(await activity(db)).toEqual([]);
    expect(exists(dataDir, `media/${playableId}/poster.jpg`)).toBe(true);
  });
  it('404, 401 sem sessão e 400 com deleteOriginals inválido', async () => {
    const { app, db, actorHeaders } = await makeApp();
    const { titleId } = await seedMovie(db);
    expect((await app.inject({ method: 'DELETE', url: '/api/v1/titles/999', headers: actorHeaders })).statusCode).toBe(404);
    expect((await app.inject({ method: 'DELETE', url: `/api/v1/titles/${titleId}` })).statusCode).toBe(401);
    expect((await app.inject({ method: 'DELETE', url: `/api/v1/titles/${titleId}?deleteOriginals=xyz`, headers: actorHeaders })).statusCode).toBe(400);
    expect(await count(db, 'title')).toBe(1);
  });
});

describe('deletePlayable', () => {
  it('apaga só o episódio pedido, mantém o título; padrão devolve à entrada', async () => {
    const calls: string[] = [];
    const { app, db, dataDir, actorHeaders } = await makeApp({
      hooks: { beforeDeleteMedia: async (t) => { calls.push(`before ${t.playableIds}/${t.sourceIds}`); }, onPlayablesDeleted: (i) => { calls.push(`after ${i}`); } },
    });
    const e1 = await seedEpisode(db, { name: 'Dark', episode: 1 });
    const e2 = await seedEpisode(db, { titleId: e1.titleId, episode: 2 });
    files(dataDir, e1.playableId!, e1.sourceId!);
    files(dataDir, e2.playableId!, e2.sourceId!);
    const res = await app.inject({ method: 'DELETE', url: `/api/v1/playables/${e1.playableId}`, headers: actorHeaders });
    expect(res.statusCode).toBe(200);
    expect(calls).toEqual([`before ${e1.playableId}/${e1.sourceId}`, `after ${e1.playableId}`]);
    expect(await count(db, 'title')).toBe(1);
    expect(await count(db, 'playable')).toBe(1);
    expect(await incoming(db)).toEqual([{ path: `originals/${e1.playableId}/1.mkv`, originalName: 'Dark S01E01.mkv' }]);
    expect(exists(dataDir, `originals/${e1.playableId}/1.mkv`)).toBe(true);
    expect(exists(dataDir, `media/${e1.playableId}`)).toBe(false);
    expect(exists(dataDir, `media/${e2.playableId}/poster.jpg`)).toBe(true);
    expect(await activity(db)).toMatchObject([{ entity: 'playable', action: 'delete', actor: 'Ana' }]);
  });
  it('deleteOriginals=true apaga o arquivo', async () => {
    const { app, db, dataDir, actorHeaders } = await makeApp();
    const { playableId, sourceId } = await seedMovie(db);
    files(dataDir, playableId, sourceId);
    await app.inject({ method: 'DELETE', url: `/api/v1/playables/${playableId}?deleteOriginals=true`, headers: actorHeaders });
    expect(exists(dataDir, `originals/${playableId}`)).toBe(false);
    expect(await incoming(db)).toEqual([]);
  });
  it('se beforeDeleteMedia lançar, nada muda; 404; 401 sem sessão', async () => {
    const { app, db, actorHeaders } = await makeApp({ hooks: { beforeDeleteMedia: async () => { throw new Error('x'); } } });
    const { playableId } = await seedMovie(db);
    expect((await app.inject({ method: 'DELETE', url: `/api/v1/playables/${playableId}`, headers: actorHeaders })).statusCode).toBe(500);
    expect(await count(db, 'playable')).toBe(1);
    expect((await app.inject({ method: 'DELETE', url: '/api/v1/playables/999', headers: actorHeaders })).statusCode).toBe(404);
    expect((await app.inject({ method: 'DELETE', url: `/api/v1/playables/${playableId}` })).statusCode).toBe(401);
  });
});

/** Acrescenta uma fonte custom 720p ligada à versão 720p do playable. */
async function addCustom(db: Db, playableId: number) {
  const t = new Date();
  const { id } = await db.source.create({
    data: { playableId, role: 'custom', slot: '720p', path: `originals/${playableId}/2.mp4`, size: 1n, createdAt: t, updatedAt: t },
  });
  await db.version.update({
    where: { playableId_slot: { playableId, slot: '720p' } }, data: { state: 'ready', origin: 'custom', sourceId: id, hlsDir: 'x' },
  });
  return id;
}

describe('deleteSource', () => {
  it('custom: versão volta a off, arquivo vai para a entrada, media/<p>/<s> sai', async () => {
    const calls: string[] = [];
    const { app, db, dataDir, actorHeaders } = await makeApp({
      hooks: { beforeDeleteMedia: async (t) => { calls.push(`before ${t.playableIds.length}/${t.sourceIds}`); }, onPlayablesDeleted: () => { calls.push('after'); } },
    });
    const { playableId, sourceId } = await seedMovie(db, { name: 'Duna', year: 2021 });
    files(dataDir, playableId, sourceId);
    const custom = await addCustom(db, playableId);
    touch(dataDir, `originals/${playableId}/2.mp4`);
    touch(dataDir, `media/${playableId}/${custom}/hls/index.m3u8`);
    const res = await app.inject({ method: 'DELETE', url: `/api/v1/sources/${custom}`, headers: actorHeaders });
    expect(res.statusCode).toBe(200);
    expect(calls).toEqual([`before 0/${custom}`]);
    expect(await db.version.findUnique({ where: { playableId_slot: { playableId, slot: '720p' } }, select: { state: true, sourceId: true, hlsDir: true } }))
      .toEqual({ state: 'off', sourceId: null, hlsDir: null });
    expect(await incoming(db)).toEqual([{ path: `originals/${playableId}/2.mp4`, originalName: 'Duna (2021).mp4' }]);
    expect(exists(dataDir, `originals/${playableId}/2.mp4`)).toBe(true);
    expect(exists(dataDir, `media/${playableId}/${custom}`)).toBe(false);
    expect(exists(dataDir, `media/${playableId}/${sourceId}/hls/index.m3u8`)).toBe(true);
    expect(await count(db, 'playable')).toBe(1);
    expect(await activity(db)).toMatchObject([{ entity: 'source', action: 'delete', actor: 'Ana' }]);
  });
  it('apagar arquivo próprio remove os .vtt/.m3u8 das legendas enviadas dele', async () => {
    const { app, db, dataDir, actorHeaders } = await makeApp();
    const { playableId, sourceId } = await seedMovie(db, { name: 'Duna', year: 2021 });
    files(dataDir, playableId, sourceId);
    const custom = await addCustom(db, playableId);
    touch(dataDir, `originals/${playableId}/2.mp4`);
    const t = new Date();
    const mk = (sid: number, uuid: string) => db.subtitleTrack.create({
      data: { sourceId: sid, streamIndex: null, language: 'pt', vttPath: `${playableId}/legendas/${uuid}.vtt`, state: 'ready', createdAt: t, updatedAt: t },
    });
    await mk(custom, 'a');
    await mk(sourceId, 'b'); // de outra fonte: fica
    for (const u of ['a', 'b']) for (const e of ['vtt', 'm3u8']) touch(dataDir, `media/${playableId}/legendas/${u}.${e}`);
    const res = await app.inject({ method: 'DELETE', url: `/api/v1/sources/${custom}`, headers: actorHeaders });
    expect(res.statusCode).toBe(200);
    expect(exists(dataDir, `media/${playableId}/legendas/a.vtt`)).toBe(false);
    expect(exists(dataDir, `media/${playableId}/legendas/a.m3u8`)).toBe(false);
    expect(exists(dataDir, `media/${playableId}/legendas/b.vtt`)).toBe(true);
    expect(exists(dataDir, `media/${playableId}/legendas/b.m3u8`)).toBe(true);
  });

  it('custom: sem gancho de playables apagados; deleteQuery não existe (sempre devolve à entrada)', async () => {
    const { app, db, dataDir, actorHeaders } = await makeApp();
    const { playableId } = await seedMovie(db);
    const custom = await addCustom(db, playableId);
    touch(dataDir, `originals/${playableId}/2.mp4`);
    await app.inject({ method: 'DELETE', url: `/api/v1/sources/${custom}?deleteOriginals=true`, headers: actorHeaders });
    expect(exists(dataDir, `originals/${playableId}/2.mp4`)).toBe(true);
    expect(await incoming(db)).toHaveLength(1);
  });
  it('original → 400 e nada muda; 404; 401 sem sessão', async () => {
    const { app, db, actorHeaders } = await makeApp();
    const { playableId, sourceId } = await seedMovie(db);
    const res = await app.inject({ method: 'DELETE', url: `/api/v1/sources/${sourceId}`, headers: actorHeaders });
    expect(res.statusCode).toBe(400);
    expect(res.json().error.code).toBe('VALIDATION');
    expect(await count(db, 'source')).toBe(1);
    expect((await app.inject({ method: 'DELETE', url: '/api/v1/sources/999', headers: actorHeaders })).statusCode).toBe(404);
    expect((await app.inject({ method: 'DELETE', url: `/api/v1/sources/${playableId}` })).statusCode).toBe(401);
  });
  it('se beforeDeleteMedia lançar, nada muda', async () => {
    const { app, db, actorHeaders } = await makeApp({ hooks: { beforeDeleteMedia: async () => { throw new Error('x'); } } });
    const { playableId } = await seedMovie(db);
    const custom = await addCustom(db, playableId);
    expect((await app.inject({ method: 'DELETE', url: `/api/v1/sources/${custom}`, headers: actorHeaders })).statusCode).toBe(500);
    expect(await count(db, 'source')).toBe(2);
    expect(await incoming(db)).toEqual([]);
  });
});

const slow = async () => { await new Promise((r) => setTimeout(r, 20)); };

describe('robustez do apagar', () => {
  it('fonte criada durante o gancho: 409 e nada é apagado', async () => {
    const h = { pid: 0 };
    const ctx = await makeApp({ hooks: { beforeDeleteMedia: async () => { await addCustom(ctx.db, h.pid); } } });
    const { db } = ctx;
    const { titleId, playableId, sourceId } = await seedMovie(db);
    h.pid = playableId;
    files(ctx.dataDir, playableId, sourceId);
    const res = await ctx.app.inject({ method: 'DELETE', url: `/api/v1/titles/${titleId}`, headers: ctx.actorHeaders });
    expect(res.statusCode).toBe(409);
    expect(res.json().error.code).toBe('CONFLICT');
    expect(await count(db, 'title')).toBe(1);
    expect(await count(db, 'source')).toBe(2);
    expect(await incoming(db)).toEqual([]);
    expect(await activity(db)).toEqual([]);
    expect(exists(ctx.dataDir, `originals/${playableId}/1.mkv`)).toBe(true);
  });
  it.each([false, true])('dois DELETE simultâneos (deleteOriginals=%s): um 200, um 404, uma atividade', async (del) => {
    const { app, db, dataDir, actorHeaders } = await makeApp({ hooks: { beforeDeleteMedia: slow } });
    const { titleId, playableId, sourceId } = await seedMovie(db);
    files(dataDir, playableId, sourceId);
    const url = `/api/v1/titles/${titleId}?deleteOriginals=${del}`;
    const res = await Promise.all([1, 2].map(() => app.inject({ method: 'DELETE', url, headers: actorHeaders })));
    expect(res.map((r) => r.statusCode).sort()).toEqual([200, 404]);
    expect(await activity(db)).toHaveLength(1);
    expect(await incoming(db)).toHaveLength(del ? 0 : 1);
  });
  it('linha de entrada já existente com o mesmo path: 409 e nada apagado', async () => {
    const { app, db, dataDir, actorHeaders } = await makeApp();
    const { titleId, playableId, sourceId } = await seedMovie(db);
    files(dataDir, playableId, sourceId);
    const t = new Date();
    await db.incomingFile.create({
      data: { path: `originals/${playableId}/1.mkv`, originalName: 'x.mkv', size: 1n, suggestedKind: 'movie', suggestion: {}, createdAt: t, updatedAt: t },
    });
    const res = await app.inject({ method: 'DELETE', url: `/api/v1/titles/${titleId}`, headers: actorHeaders });
    expect(res.statusCode).toBe(409);
    expect(await count(db, 'title')).toBe(1);
    expect(await activity(db)).toEqual([]);
    expect(exists(dataDir, `media/${playableId}/poster.jpg`)).toBe(true);
  });
  it('onPlayablesDeleted que lança não derruba a resposta', async () => {
    const { app, db, actorHeaders } = await makeApp({ hooks: { onPlayablesDeleted: () => { throw new Error('sala'); } } });
    const { titleId } = await seedMovie(db);
    expect((await app.inject({ method: 'DELETE', url: `/api/v1/titles/${titleId}`, headers: actorHeaders })).statusCode).toBe(200);
    expect(await count(db, 'title')).toBe(0);
  });
  it('path da fonte que escapa de originals/ não apaga o arquivo de fora', async () => {
    const { app, db, dataDir, actorHeaders } = await makeApp();
    const { titleId, playableId, sourceId } = await seedMovie(db);
    files(dataDir, playableId, sourceId);
    touch(dataDir, 'importar/keep.mkv');
    await db.source.update({ where: { id: sourceId }, data: { path: 'originals/../importar/keep.mkv' } });
    const res = await app.inject({ method: 'DELETE', url: `/api/v1/titles/${titleId}?deleteOriginals=true`, headers: actorHeaders });
    expect(res.statusCode).toBe(200);
    expect(exists(dataDir, 'importar/keep.mkv')).toBe(true);
  });
  it('fonte sem arquivo no disco: apaga sem criar linha fantasma na entrada', async () => {
    const { app, db, actorHeaders } = await makeApp();
    const { titleId } = await seedMovie(db);
    expect((await app.inject({ method: 'DELETE', url: `/api/v1/titles/${titleId}`, headers: actorHeaders })).statusCode).toBe(200);
    expect(await incoming(db)).toEqual([]);
  });
});

describe('pai e filho ao mesmo tempo', () => {
  // só morde no MariaDB (REPEATABLE READ, linhas de tabelas diferentes sem trava entre si); no SQLite as escritas já são em série
  const barrier = (n: number) => {
    let release!: () => void;
    const p = new Promise<void>((r) => (release = r));
    let c = 0;
    return async () => { if (++c === n) release(); await p; };
  };
  it.each([[false, true], [true, false], [false, false], [true, true]])(
    'título (deleteOriginals=%s) e vídeo 1 (deleteOriginals=%s): nenhum 500 e nenhuma entrada apontando para arquivo apagado',
    async (tDel, pDel) => {
      for (const ordem of [[0, 1], [1, 0]]) {
        const { app, db, dataDir, actorHeaders } = await makeApp({ hooks: { beforeDeleteMedia: barrier(2) } });
        const e1 = await seedEpisode(db, { name: 'Dark', episode: 1 });
        const e2 = await seedEpisode(db, { titleId: e1.titleId, episode: 2 });
        for (const e of [e1, e2]) touch(dataDir, `originals/${e.playableId}/1.mkv`);
        const reqs = [
          () => app.inject({ method: 'DELETE', url: `/api/v1/titles/${e1.titleId}?deleteOriginals=${tDel}`, headers: actorHeaders }),
          () => app.inject({ method: 'DELETE', url: `/api/v1/playables/${e1.playableId}?deleteOriginals=${pDel}`, headers: actorHeaders }),
        ];
        const res = await Promise.all(ordem.map((k) => reqs[k]!()));
        expect(res.map((r) => r.statusCode).filter((c) => c >= 500), JSON.stringify(res.map((r) => r.body))).toEqual([]);
        for (const r of await db.incomingFile.findMany({ select: { path: true } })) expect(exists(dataDir, r.path), r.path).toBe(true);
        await closeApps();
      }
    },
  );
});
