import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Db } from '../../src/db/index.js';
import { closeApps, makeApp, seedMovie } from './helpers.js';

afterEach(closeApps);

const b64 = (s: string) => Buffer.from(s).toString('base64');
const metaHeader = (m: Record<string, string>) => Object.entries(m).map(([k, v]) => `${k} ${b64(v)}`).join(',');

/** Sobe um servidor real: o tus lê o stream cru, então fetch é mais fiel que inject. */
async function mk(opts: Parameters<typeof makeApp>[0] = {}) {
  const t = await makeApp({ scanIntervalMs: 0, ...opts });
  const base = await t.app.listen({ port: 0, host: '127.0.0.1' });
  const create = (meta: Record<string, string>, length: number, headers: Record<string, string> = t.actorHeaders) =>
    fetch(`${base}/uploads`, {
      method: 'POST',
      headers: { 'Tus-Resumable': '1.0.0', 'Upload-Length': String(length), 'Upload-Metadata': metaHeader(meta), ...headers },
    });
  const patch = (location: string, body: Buffer) =>
    fetch(new URL(location, base), {
      method: 'PATCH',
      headers: { 'Tus-Resumable': '1.0.0', 'Content-Type': 'application/offset+octet-stream', 'Upload-Offset': '0' },
      body,
    });
  /** Cria e envia tudo; devolve a resposta do PATCH. */
  const upload = async (meta: Record<string, string>, content: string) => {
    const res = await create(meta, content.length);
    expect(res.status).toBe(201);
    return patch(res.headers.get('location')!, Buffer.from(content));
  };
  return { ...t, base, create, patch, upload };
}

const rows = <T>(db: Db, sql: string, ...p: unknown[]) => db.prepare(sql).all(...p) as T[];
const versionsOf = (db: Db, playableId: number) =>
  Object.fromEntries(rows<{ slot: string; state: string; source_id: number | null; origin: string | null }>(
    db, 'SELECT slot, state, source_id, origin FROM versions WHERE playable_id = ?', playableId).map((v) => [v.slot, v]));

describe('upload tus: criação', () => {
  it('sem x-actor → 400', async () => {
    const t = await mk();
    const res = await t.create({ filename: 'a.mkv' }, 3, {});
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ error: { code: 'VALIDATION', message: 'Informe seu apelido' } });
  });
  it('metadados inválidos → 400 (slot com replaceOriginal; slot sem playableId)', async () => {
    const { db, create } = await mk();
    const { playableId } = seedMovie(db);
    const a = await create({ filename: 'a.mkv', playableId: String(playableId), slot: '720p', replaceOriginal: 'true' }, 3);
    expect(a.status).toBe(400);
    expect((await create({ filename: 'a.mkv', slot: '720p' }, 3)).status).toBe(400);
  });
  it('playable inexistente → 404', async () => {
    const { create } = await mk();
    const res = await create({ filename: 'a.mkv', playableId: '999', slot: '720p' }, 3);
    expect(res.status).toBe(404);
    expect(await res.json()).toMatchObject({ error: { code: 'NOT_FOUND' } });
  });
  it('slot ocupado por custom → 409; replaceOriginal sem original → 409', async () => {
    const { db, upload, create } = await mk();
    const { playableId, sourceId } = seedMovie(db);
    expect((await upload({ filename: 'a.mp4', playableId: String(playableId), slot: '720p' }, 'abc')).status).toBe(204);
    const dup = await create({ filename: 'b.mp4', playableId: String(playableId), slot: '720p' }, 3);
    expect(dup.status).toBe(409);
    expect(await dup.json()).toMatchObject({ error: { code: 'CONFLICT' } });
    db.prepare('DELETE FROM sources WHERE id = ?').run(sourceId);
    expect((await create({ filename: 'c.mkv', playableId: String(playableId), replaceOriginal: 'true' }, 3)).status).toBe(409);
  });
});

describe('upload tus: protocolo', () => {
  it('OPTIONS, HEAD e DELETE respondem pelo tus', async () => {
    const { base, create } = await mk();
    expect((await fetch(`${base}/uploads`, { method: 'OPTIONS', headers: { 'Tus-Resumable': '1.0.0' } })).status).toBe(204);
    const loc = (await create({ filename: 'a.mkv' }, 10)).headers.get('location')!;
    const head = await fetch(new URL(loc, base), { method: 'HEAD', headers: { 'Tus-Resumable': '1.0.0' } });
    expect(head.status).toBe(200);
    expect(head.headers.get('upload-offset')).toBe('0');
    expect((await fetch(new URL(loc, base), { method: 'DELETE', headers: { 'Tus-Resumable': '1.0.0' } })).status).toBe(204);
  });
});

describe('upload tus: fim', () => {
  it('sem playableId vira linha de entrada com o tamanho certo e atividade', async () => {
    const { db, dataDir, upload } = await mk();
    const res = await upload({ filename: 'Duna.2021.mkv' }, 'conteudo-do-video');
    expect(res.status).toBe(204);
    const [row] = rows<{ path: string; original_name: string; size: number }>(db, 'SELECT * FROM incoming_files');
    expect(row).toMatchObject({ original_name: 'Duna.2021.mkv', size: 'conteudo-do-video'.length });
    expect(readFileSync(path.join(dataDir, row!.path), 'utf8')).toBe('conteudo-do-video');
    expect(rows(db, `SELECT actor FROM activity WHERE entity = 'incoming' AND action = 'upload'`)).toEqual([{ actor: 'Ana' }]);
    expect(existsSync(path.join(dataDir, `${row!.path}.json`))).toBe(false);
  });

  it('slot vira fonte custom em originals/<p>/<s>.<ext> com a versão queued/custom', async () => {
    const onSourceCreated = vi.fn();
    const { db, dataDir, upload } = await mk({ hooks: { onSourceCreated } });
    const { playableId } = seedMovie(db);
    const res = await upload({ filename: 'Duna.MP4', playableId: String(playableId), slot: '720p' }, 'abc');
    expect(res.status).toBe(204);
    const src = rows<{ id: number; path: string; role: string; slot: string; size: number }>(db, `SELECT * FROM sources WHERE role = 'custom'`)[0]!;
    expect(src).toMatchObject({ role: 'custom', slot: '720p', size: 3, path: `originals/${playableId}/${src.id}.mp4` });
    expect(readFileSync(path.join(dataDir, src.path), 'utf8')).toBe('abc');
    expect(versionsOf(db, playableId)['720p']).toMatchObject({ state: 'queued', origin: 'custom', source_id: src.id });
    expect(onSourceCreated).toHaveBeenCalledWith({ id: src.id, playableId, role: 'custom', slot: '720p' });
    expect(rows(db, `SELECT action FROM activity WHERE entity = 'source'`)).toEqual([{ action: 'upload' }]);
  });

  it('replaceOriginal: antiga volta à entrada, nova assume original e posições ativas', async () => {
    const order: string[] = [];
    const hooks = {
      beforeDeleteMedia: vi.fn(async () => { order.push('before'); }),
      onSourceCreated: vi.fn(() => { order.push('created'); }),
    };
    const { db, dataDir, upload } = await mk({ hooks });
    const { playableId, sourceId: oldId } = seedMovie(db);
    const now = new Date().toISOString();
    const other = Number(db.prepare(
      `INSERT INTO sources (playable_id, role, slot, path, size, created_at, updated_at) VALUES (?, 'custom', '2160p', 'originals/x/9.mkv', 1, ?, ?)`,
    ).run(playableId, now, now).lastInsertRowid);
    db.prepare(`UPDATE versions SET state = 'ready', source_id = ? WHERE playable_id = ? AND slot IN ('720p','1080p')`).run(oldId, playableId);
    db.prepare(`UPDATE versions SET state = 'ready', origin = 'custom', source_id = ? WHERE playable_id = ? AND slot = '2160p'`).run(other, playableId);
    const oldPath = `originals/${playableId}/1.mkv`;
    mkdirSync(path.join(dataDir, 'originals', String(playableId)), { recursive: true });
    writeFileSync(path.join(dataDir, oldPath), 'velho');
    mkdirSync(path.join(dataDir, 'media', String(playableId), String(oldId)), { recursive: true });
    writeFileSync(path.join(dataDir, 'media', String(playableId), String(oldId), 'x.ts'), 'x');

    const res = await upload({ filename: 'Novo.mkv', playableId: String(playableId), replaceOriginal: 'true' }, 'novo!');
    expect(res.status).toBe(204);

    const [inc] = rows<{ path: string }>(db, 'SELECT path FROM incoming_files');
    expect(inc!.path).toBe(oldPath);
    expect(readFileSync(path.join(dataDir, oldPath), 'utf8')).toBe('velho');
    const nova = rows<{ id: number; path: string }>(db, `SELECT id, path FROM sources WHERE playable_id = ? AND role = 'original'`, playableId)[0]!;
    expect(nova.id).not.toBe(oldId);
    expect(readFileSync(path.join(dataDir, nova.path), 'utf8')).toBe('novo!');
    const v = versionsOf(db, playableId);
    for (const s of ['original', '720p', '1080p']) expect(v[s]).toMatchObject({ state: 'queued', source_id: nova.id, origin: null });
    expect(v['2160p']).toMatchObject({ state: 'ready', origin: 'custom', source_id: other });
    expect(v['360p']!.state).toBe('off');
    expect(existsSync(path.join(dataDir, 'media', String(playableId), String(oldId)))).toBe(false);
    expect(order).toEqual(['before', 'created']);
    expect(hooks.beforeDeleteMedia).toHaveBeenCalledWith({ playableIds: [playableId], sourceIds: [oldId] });
    expect(rows(db, `SELECT action FROM activity WHERE action = 'replace'`)).toHaveLength(1);
  });

  it('playable apagado entre criação e fim → vira arquivo de entrada', async () => {
    const { db, dataDir, create, patch } = await mk();
    const { playableId } = seedMovie(db);
    const res = await create({ filename: 'Duna.mkv', playableId: String(playableId), slot: '720p' }, 3);
    expect(res.status).toBe(201);
    db.prepare('DELETE FROM playables WHERE id = ?').run(playableId);
    expect((await patch(res.headers.get('location')!, Buffer.from('abc'))).status).toBe(204);
    const [row] = rows<{ path: string; original_name: string }>(db, 'SELECT * FROM incoming_files');
    expect(row!.original_name).toBe('Duna.mkv');
    expect(readFileSync(path.join(dataDir, row!.path), 'utf8')).toBe('abc');
    expect(rows(db, 'SELECT 1 FROM sources')).toHaveLength(0);
  });
});

