import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Db } from '../../src/db/index.js';
import { AppError } from '../../src/errors.js';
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
  const patch = (location: string, body: Buffer, headers: Record<string, string> = t.actorHeaders) =>
    fetch(new URL(location, base), {
      method: 'PATCH',
      headers: { 'Tus-Resumable': '1.0.0', 'Content-Type': 'application/offset+octet-stream', 'Upload-Offset': '0', ...headers },
      body,
    });
  /** Cria e envia tudo; devolve a resposta do PATCH. */
  const upload = async (meta: Record<string, string>, content: string) => {
    const res = await create(meta, content.length);
    expect(res.status).toBe(201);
    return patch(res.headers.get('location')!, Buffer.from(content));
  };
  const send = (location: string, method: string, headers: Record<string, string> = t.actorHeaders) =>
    fetch(new URL(location, base), { method, headers: { 'Tus-Resumable': '1.0.0', ...headers } });
  return { ...t, base, create, patch, upload, send };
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
  it('playableId sem slot nem replaceOriginal verdadeiro → 400 VALIDATION', async () => {
    const { db, create } = await mk();
    const { playableId } = seedMovie(db);
    for (const extra of [{}, { replaceOriginal: 'false' }] as Record<string, string>[]) {
      const res = await create({ filename: 'a.mkv', playableId: String(playableId), ...extra }, 3);
      expect(res.status).toBe(400);
      expect(await res.json()).toMatchObject({ error: { code: 'VALIDATION', message: 'Informe a posição ou a troca da original' } });
    }
  });
  it('Upload-Length acima do limite → 413 em JSON', async () => {
    const { create } = await mk();
    const res = await create({ filename: 'a.mkv' }, 200 * 1024 ** 3 + 1);
    expect(res.status).toBe(413);
    expect(await res.json()).toMatchObject({ error: { code: 'PAYLOAD_TOO_LARGE' } });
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
  it('posição gerada ativa (não custom) → 409 na criação', async () => {
    const { db, create } = await mk();
    const { playableId } = seedMovie(db);
    db.prepare(`UPDATE versions SET state = 'processing', origin = 'generated' WHERE playable_id = ? AND slot = '720p'`).run(playableId);
    const res = await create({ filename: 'a.mkv', playableId: String(playableId), slot: '720p' }, 3);
    expect(res.status).toBe(409);
  });
  it('OPTIONS, HEAD e DELETE respondem pelo tus', async () => {
    const { base, create, send } = await mk();
    expect((await fetch(`${base}/uploads`, { method: 'OPTIONS', headers: { 'Tus-Resumable': '1.0.0' } })).status).toBe(204);
    const loc = (await create({ filename: 'a.mkv' }, 10)).headers.get('location')!;
    const head = await send(loc, 'HEAD');
    expect(head.status).toBe(200);
    expect(head.headers.get('upload-offset')).toBe('0');
    expect((await send(loc, 'DELETE')).status).toBe(204);
  });
  it('HEAD, PATCH e DELETE sem ator → 400 JSON', async () => {
    const { create, patch, send } = await mk();
    const loc = (await create({ filename: 'a.mkv' }, 3)).headers.get('location')!;
    for (const res of [await send(loc, 'HEAD', {}), await patch(loc, Buffer.from('abc'), {}), await send(loc, 'DELETE', {})]) {
      expect(res.status).toBe(400);
    }
    const res = await send(loc, 'DELETE', {});
    expect(await res.json()).toEqual({ error: { code: 'VALIDATION', message: 'Informe seu apelido' } });
  });
  it('DELETE depois do fim não apaga o arquivo nem a linha de entrada', async () => {
    const { db, dataDir, create, patch, send } = await mk();
    const res = await create({ filename: 'a.mkv' }, 3);
    const loc = res.headers.get('location')!;
    expect((await patch(loc, Buffer.from('abc'))).status).toBe(204);
    const del = await send(loc, 'DELETE');
    // o .json do envio já foi limpo, então nem chega à regra de término; o que importa é nada ser apagado
    expect([400, 404]).toContain(del.status);
    const [row] = rows<{ path: string }>(db, 'SELECT path FROM incoming_files');
    expect(readFileSync(path.join(dataDir, row!.path), 'utf8')).toBe('abc');
  });
  it('erro do núcleo do tus sai em JSON: PATCH em URL inexistente → 404', async () => {
    const { patch } = await mk();
    const res = await patch('/uploads/nao-existe', Buffer.from('abc'));
    expect(res.status).toBe(404);
    expect(await res.json()).toMatchObject({ error: { code: 'NOT_FOUND' } });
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
    db.prepare(`UPDATE versions SET state = 'ready', origin = 'generated', source_id = ? WHERE playable_id = ? AND slot IN ('720p','1080p')`).run(oldId, playableId);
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
    expect(hooks.beforeDeleteMedia).toHaveBeenCalledWith({ playableIds: [], sourceIds: [oldId] });
    expect(hooks.onSourceCreated).toHaveBeenCalledWith({ id: nova.id, playableId, role: 'original', slot: null, reactivate: ['1080p', '720p'] });
    const act = rows<{ before: string; after: string }>(db, `SELECT before, after FROM activity WHERE action = 'replace'`)[0]!;
    expect(act.before + act.after).not.toContain('originals/');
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

describe('upload tus: desvio e ganchos', () => {
  const filesUnder = (dataDir: string, dir: string): string[] => {
    const abs = path.join(dataDir, dir);
    if (!existsSync(abs)) return [];
    return readdirSync(abs, { withFileTypes: true }).flatMap((d) =>
      d.isDirectory() ? filesUnder(dataDir, `${dir}/${d.name}`) : d.name.endsWith('.json') ? [] : [`${dir}/${d.name}`]);
  };

  it('duas trocas simultâneas com id reaproveitado → 204 nas duas e nenhum arquivo sem linha', async () => {
    let calls = 0;
    let release!: () => void;
    const gate = new Promise<void>((r) => { release = r; });
    // segura as duas no gancho para que ambas leiam a mesma original antes de qualquer commit
    const beforeDeleteMedia = vi.fn(async () => { if (++calls === 2) release(); await gate; });
    const { db, dataDir, create, patch } = await mk({ hooks: { beforeDeleteMedia } });
    const { playableId } = seedMovie(db);
    mkdirSync(path.join(dataDir, 'originals', String(playableId)), { recursive: true });
    writeFileSync(path.join(dataDir, `originals/${playableId}/1.mkv`), 'velho');
    const meta = { playableId: String(playableId), replaceOriginal: 'true' };
    const [a, b] = await Promise.all([create({ filename: 'A.mkv', ...meta }, 2), create({ filename: 'B.mkv', ...meta }, 2)]);
    const res = await Promise.all([patch(a.headers.get('location')!, Buffer.from('aa')), patch(b.headers.get('location')!, Buffer.from('bb'))]);
    expect(res.map((r) => r.status)).toEqual([204, 204]);
    const known = new Set([
      ...rows<{ path: string }>(db, 'SELECT path FROM incoming_files').map((r) => r.path),
      ...rows<{ path: string }>(db, 'SELECT path FROM sources').map((r) => r.path),
    ]);
    const onDisk = [...filesUnder(dataDir, 'incoming'), ...filesUnder(dataDir, 'originals')];
    expect(onDisk.length).toBeGreaterThanOrEqual(3);
    for (const f of onDisk) expect(known.has(f), f).toBe(true);
  });

  it('beforeDeleteMedia que lança → o arquivo vira linha de entrada', async () => {
    const beforeDeleteMedia = vi.fn(async () => { throw new Error('fila fora do ar'); });
    const { db, dataDir, upload } = await mk({ hooks: { beforeDeleteMedia } });
    const { playableId, sourceId } = seedMovie(db);
    const res = await upload({ filename: 'Novo.mkv', playableId: String(playableId), replaceOriginal: 'true' }, 'novo');
    expect(res.status).toBe(204);
    const [row] = rows<{ path: string; original_name: string }>(db, 'SELECT * FROM incoming_files');
    expect(row!.original_name).toBe('Novo.mkv');
    expect(readFileSync(path.join(dataDir, row!.path), 'utf8')).toBe('novo');
    expect(rows(db, 'SELECT id FROM sources WHERE id = ?', sourceId)).toHaveLength(1);
  });

  it.each([
    ['AppError', () => new AppError('CONFLICT', 'x', 409)],
    ['Error', () => new Error('boom')],
  ])('onSourceCreated que lança %s → 204, fonte criada e nada na entrada', async (_n, make) => {
    const onSourceCreated = vi.fn(() => { throw make(); });
    const { db, upload } = await mk({ hooks: { onSourceCreated } });
    const { playableId } = seedMovie(db);
    const a = await upload({ filename: 'a.mp4', playableId: String(playableId), slot: '720p' }, 'abc');
    const b = await upload({ filename: 'b.mkv', playableId: String(playableId), replaceOriginal: 'true' }, 'xyz');
    expect([a.status, b.status]).toEqual([204, 204]);
    expect(onSourceCreated).toHaveBeenCalledTimes(2);
    expect(rows(db, `SELECT 1 FROM sources WHERE role = 'custom'`)).toHaveLength(1);
    // só a original antiga volta à entrada (troca); o envio em si nunca vira linha extra
    expect(rows<{ original_name: string }>(db, 'SELECT original_name FROM incoming_files').map((r) => r.original_name)).not.toContain('a.mp4');
    expect(rows(db, 'SELECT 1 FROM incoming_files WHERE original_name IN (?, ?)', 'a.mp4', 'b.mkv')).toHaveLength(0);
  });
});
