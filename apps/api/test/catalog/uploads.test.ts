import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Db } from '../../src/db/index.js';
import { AppError } from '../../src/errors.js';
import { accountSession } from '../auth.helpers.js';
import { closeApps, makeApp, seedMovie } from './helpers.js';

afterEach(closeApps);

const b64 = (s: string) => Buffer.from(s).toString('base64');
const metaHeader = (m: Record<string, string>) => Object.entries(m).map(([k, v]) => `${k} ${b64(v)}`).join(',');

/** Sobe um servidor real: o tus lê o stream cru, então fetch é mais fiel que inject. */
async function mk(opts: Parameters<typeof makeApp>[0] = {}, env: Record<string, string> = {}, appOptions: Parameters<typeof makeApp>[2] = {}) {
  const t = await makeApp({ scanIntervalMs: 0, ...opts }, env, appOptions);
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

const versionsOf = async (db: Db, playableId: number) =>
  Object.fromEntries((await db.version.findMany({
    where: { playableId }, select: { slot: true, state: true, sourceId: true, origin: true },
  })).map((v) => [v.slot, v]));
const incomingPaths = async (db: Db) => (await db.incomingFile.findMany({ select: { path: true } })).map((r) => r.path);

describe('upload tus: reserva de disco', () => {
  const MB = 1024 ** 2;
  const ficaVazia = (dataDir: string) => expect(readdirSync(path.join(dataDir, 'incoming'))).toEqual([]);

  it('sem espaço para a reserva → 507 em JSON e nada em incoming/', async () => {
    const { create, dataDir } = await mk({}, { DISK_RESERVE_GB: '1000000' });
    const res = await create({ filename: 'a.mkv' }, 3);
    expect(res.status).toBe(507);
    const body = (await res.json()) as { error: { code: string; message: string } };
    expect(body.error.code).toBe('INSUFFICIENT_STORAGE');
    expect(body.error.message).toMatch(/^Sem espaço no servidor: faltam/);
    ficaVazia(dataDir);
  });
  it('sem reserva o mesmo envio é aceito', async () => {
    const { create } = await mk({}, { DISK_RESERVE_GB: '0' });
    expect((await create({ filename: 'a.mkv' }, 3)).status).toBe(201);
  });
  it('sem Upload-Length (Upload-Defer-Length) → 400 VALIDATION', async () => {
    const { base, actorHeaders } = await mk({}, { DISK_RESERVE_GB: '0' });
    const res = await fetch(`${base}/uploads`, {
      method: 'POST',
      headers: { 'Tus-Resumable': '1.0.0', 'Upload-Defer-Length': '1', 'Upload-Metadata': metaHeader({ filename: 'a.mkv' }), ...actorHeaders },
    });
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ error: { code: 'VALIDATION' } });
  });
  it('o que falta de um envio em andamento pesa no seguinte', async () => {
    // a reserva é 0: cabe o que o disco tem livre menos o que os envios em curso ainda vão gravar
    const { create, patch } = await mk({}, { DISK_RESERVE_GB: '0' }, { diskStatfs: async () => ({ bsize: 1, blocks: 100 * MB, bavail: MB }) });
    const first = await create({ filename: 'a.mkv' }, MB);
    expect(first.status).toBe(201);
    const second = await create({ filename: 'b.mkv' }, 1);
    expect(second.status).toBe(507);
    expect((await patch(first.headers.get('location')!, Buffer.alloc(MB))).status).toBe(204);
    // o primeiro está completo: não pesa mais (o statfs falso não muda, então o segundo cabe de novo só porque MB ≥ 1)
    expect((await create({ filename: 'b.mkv' }, 1)).status).toBe(201);
  });
});

describe('upload tus: criação', () => {
  it('sem sessão → 401 em JSON, mesmo com o apelido', async () => {
    const t = await mk();
    for (const headers of [{}, { 'x-actor': 'Ana' }] as Record<string, string>[]) {
      const res = await t.create({ filename: 'a.mkv' }, 3, headers);
      expect(res.status).toBe(401);
      expect(await res.json()).toMatchObject({ error: { code: 'UNAUTHORIZED' } });
    }
    expect(await t.db.incomingFile.count()).toBe(0);
  });
  it('arquivo novo pede incoming.manage; arquivo próprio ou troca da original, media.manage', async () => {
    const t = await mk();
    const { playableId } = await seedMovie(t.db);
    const entrada = await accountSession(t.app, t.db, { permissions: ['incoming.manage'] });
    const midia = await accountSession(t.app, t.db, { permissions: ['media.manage'] });
    const proprio = { filename: 'a.mkv', playableId: String(playableId), slot: '720p' };
    const troca = { filename: 'a.mkv', playableId: String(playableId), replaceOriginal: 'true' };
    expect((await t.create({ filename: 'a.mkv' }, 3, midia.headers)).status).toBe(403);
    expect((await t.create(proprio, 3, entrada.headers)).status).toBe(403);
    expect((await t.create(troca, 3, entrada.headers)).status).toBe(403);
    const loc = (await t.create({ filename: 'a.mkv' }, 3, entrada.headers)).headers.get('location')!;
    expect((await t.create(proprio, 3, midia.headers)).status).toBe(201);
    // depois da criação vale a permissão do envio guardado
    expect((await t.patch(loc, Buffer.from('abc'), midia.headers)).status).toBe(403);
    expect((await t.patch(loc, Buffer.from('abc'), entrada.headers)).status).toBe(204);
  });
  it('metadados inválidos → 400 (slot com replaceOriginal; slot sem playableId)', async () => {
    const { db, create } = await mk();
    const { playableId } = await seedMovie(db);
    const a = await create({ filename: 'a.mkv', playableId: String(playableId), slot: '720p', replaceOriginal: 'true' }, 3);
    expect(a.status).toBe(400);
    expect((await create({ filename: 'a.mkv', slot: '720p' }, 3)).status).toBe(400);
  });
  it('playableId sem slot nem replaceOriginal verdadeiro → 400 VALIDATION', async () => {
    const { db, create } = await mk();
    const { playableId } = await seedMovie(db);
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
    const { playableId, sourceId } = await seedMovie(db);
    expect((await upload({ filename: 'a.mp4', playableId: String(playableId), slot: '720p' }, 'abc')).status).toBe(204);
    const dup = await create({ filename: 'b.mp4', playableId: String(playableId), slot: '720p' }, 3);
    expect(dup.status).toBe(409);
    expect(await dup.json()).toMatchObject({ error: { code: 'CONFLICT' } });
    await db.source.delete({ where: { id: sourceId } });
    expect((await create({ filename: 'c.mkv', playableId: String(playableId), replaceOriginal: 'true' }, 3)).status).toBe(409);
  });
});

describe('upload tus: protocolo', () => {
  it('posição gerada ativa (não custom) → 409 na criação', async () => {
    const { db, create } = await mk();
    const { playableId } = await seedMovie(db);
    await db.version.updateMany({ where: { playableId, slot: '720p' }, data: { state: 'processing', origin: 'generated' } });
    const res = await create({ filename: 'a.mkv', playableId: String(playableId), slot: '720p' }, 3);
    expect(res.status).toBe(409);
  });
  it('OPTIONS, HEAD e DELETE respondem pelo tus', async () => {
    const { base, create, send, actorHeaders } = await mk();
    // a guarda global pede a sessão em todo método do envio, OPTIONS inclusive
    expect((await fetch(`${base}/uploads`, { method: 'OPTIONS', headers: { 'Tus-Resumable': '1.0.0' } })).status).toBe(401);
    expect((await fetch(`${base}/uploads`, { method: 'OPTIONS', headers: { 'Tus-Resumable': '1.0.0', ...actorHeaders } })).status).toBe(204);
    const loc = (await create({ filename: 'a.mkv' }, 10)).headers.get('location')!;
    const head = await send(loc, 'HEAD');
    expect(head.status).toBe(200);
    expect(head.headers.get('upload-offset')).toBe('0');
    expect((await send(loc, 'DELETE')).status).toBe(204);
  });
  it('GET, HEAD, PATCH e DELETE sem sessão → 401 JSON', async () => {
    const { create, patch, send } = await mk();
    const loc = (await create({ filename: 'a.mkv' }, 3)).headers.get('location')!;
    for (const res of [await send(loc, 'GET', {}), await send(loc, 'HEAD', {}), await patch(loc, Buffer.from('abc'), {}), await send(loc, 'DELETE', {})]) {
      expect(res.status).toBe(401);
    }
    const res = await send(loc, 'DELETE', {});
    expect(await res.json()).toEqual({ error: { code: 'UNAUTHORIZED', message: 'Entre com a sua conta' } });
  });
  it('DELETE depois do fim não apaga o arquivo nem a linha de entrada', async () => {
    const { db, dataDir, create, patch, send } = await mk();
    const res = await create({ filename: 'a.mkv' }, 3);
    const loc = res.headers.get('location')!;
    expect((await patch(loc, Buffer.from('abc'))).status).toBe(204);
    const del = await send(loc, 'DELETE');
    // o .json do envio já foi limpo, então nem chega à regra de término; o que importa é nada ser apagado
    expect([400, 404]).toContain(del.status);
    const [row] = await incomingPaths(db);
    expect(readFileSync(path.join(dataDir, row!), 'utf8')).toBe('abc');
  });
  it('id com barra, com % ou URL com query → 404 antes do tus, mesmo apontando para um envio que existe', async () => {
    const { create, send, patch } = await mk();
    const loc = (await create({ filename: 'a.mkv' }, 3)).headers.get('location')!;
    const id = loc.split('/').pop()!;
    // o Fastify já decodifica o parâmetro uma vez (como o tus): o % que sobra é o de %2F e o da dupla codificação
    const dupla = `${loc.slice(0, -1)}%25${loc.at(-1)!.charCodeAt(0).toString(16)}`;
    for (const url of [`${loc}/x`, `/uploads/x/${id}`, `${loc}%2Fx`, dupla, `${loc}?x=1`]) {
      const res = await send(url, 'DELETE');
      expect(res.status, url).toBe(404);
      expect(await res.json(), url).toEqual({ error: { code: 'NOT_FOUND', message: 'Envio não encontrado' } });
      expect((await patch(url, Buffer.from('abc'))).status, url).toBe(404);
    }
    const head = await send(loc, 'HEAD');
    expect(head.status).toBe(200);
    expect(head.headers.get('upload-offset')).toBe('0');
  });
  it('envio que não existe cobra a permissão mais restrita: só incoming.manage → 403; media.manage chega ao tus (404)', async () => {
    const t = await mk();
    const entrada = await accountSession(t.app, t.db, { permissions: ['incoming.manage'] });
    const midia = await accountSession(t.app, t.db, { permissions: ['media.manage'] });
    for (const method of ['HEAD', 'DELETE']) expect((await t.send('/uploads/nao-existe', method, entrada.headers)).status, method).toBe(403);
    expect((await t.patch('/uploads/nao-existe', Buffer.from('abc'), entrada.headers)).status).toBe(403);
    expect((await t.patch('/uploads/nao-existe', Buffer.from('abc'), midia.headers)).status).toBe(404);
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
    const { db, dataDir, upload, accountId } = await mk();
    const res = await upload({ filename: 'Duna.2021.mkv' }, 'conteudo-do-video');
    expect(res.status).toBe(204);
    const row = await db.incomingFile.findFirstOrThrow();
    expect({ originalName: row.originalName, size: Number(row.size) }).toEqual({ originalName: 'Duna.2021.mkv', size: 'conteudo-do-video'.length });
    expect(readFileSync(path.join(dataDir, row.path), 'utf8')).toBe('conteudo-do-video');
    expect(await db.activity.findMany({ where: { entity: 'incoming', action: 'upload' }, select: { actor: true, accountId: true } })).toEqual([{ actor: 'Ana', accountId }]);
    expect(existsSync(path.join(dataDir, `${row.path}.json`))).toBe(false);
  });

  it('slot vira fonte custom em originals/<p>/<s>.<ext> com a versão queued/custom', async () => {
    const onSourceCreated = vi.fn();
    const { db, dataDir, upload } = await mk({ hooks: { onSourceCreated } });
    const { playableId } = await seedMovie(db);
    const res = await upload({ filename: 'Duna.MP4', playableId: String(playableId), slot: '720p' }, 'abc');
    expect(res.status).toBe(204);
    const src = await db.source.findFirstOrThrow({ where: { role: 'custom' } });
    expect({ ...src, size: Number(src.size) }).toMatchObject({ role: 'custom', slot: '720p', size: 3, path: `originals/${playableId}/${src.id}.mp4` });
    expect(readFileSync(path.join(dataDir, src.path), 'utf8')).toBe('abc');
    expect((await versionsOf(db, playableId))['720p']).toMatchObject({ state: 'queued', origin: 'custom', sourceId: src.id });
    expect(onSourceCreated).toHaveBeenCalledWith({ id: src.id, playableId, role: 'custom', slot: '720p' });
    expect(await db.activity.findMany({ where: { entity: 'source' }, select: { action: true } })).toEqual([{ action: 'upload' }]);
  });

  it('replaceOriginal: antiga volta à entrada, nova assume original e posições ativas', async () => {
    const order: string[] = [];
    const hooks = {
      beforeDeleteMedia: vi.fn(async () => { order.push('before'); }),
      onSourceCreated: vi.fn(() => { order.push('created'); }),
    };
    const { db, dataDir, upload } = await mk({ hooks });
    const { playableId, sourceId: oldId } = await seedMovie(db);
    const now = new Date();
    const { id: other } = await db.source.create({
      data: { playableId, role: 'custom', slot: '2160p', path: 'originals/x/9.mkv', size: 1n, createdAt: now, updatedAt: now },
    });
    await db.version.updateMany({ where: { playableId, slot: { in: ['720p', '1080p'] } }, data: { state: 'ready', origin: 'generated', sourceId: oldId } });
    await db.version.updateMany({ where: { playableId, slot: '2160p' }, data: { state: 'ready', origin: 'custom', sourceId: other } });
    const oldPath = `originals/${playableId}/1.mkv`;
    mkdirSync(path.join(dataDir, 'originals', String(playableId)), { recursive: true });
    writeFileSync(path.join(dataDir, oldPath), 'velho');
    mkdirSync(path.join(dataDir, 'media', String(playableId), String(oldId)), { recursive: true });
    writeFileSync(path.join(dataDir, 'media', String(playableId), String(oldId), 'x.ts'), 'x');

    const res = await upload({ filename: 'Novo.mkv', playableId: String(playableId), replaceOriginal: 'true' }, 'novo!');
    expect(res.status).toBe(204);

    const [inc] = await incomingPaths(db);
    expect(inc).toBe(oldPath);
    expect(readFileSync(path.join(dataDir, oldPath), 'utf8')).toBe('velho');
    const nova = await db.source.findFirstOrThrow({ where: { playableId, role: 'original' } });
    expect(nova.id).not.toBe(oldId);
    expect(readFileSync(path.join(dataDir, nova.path), 'utf8')).toBe('novo!');
    const v = await versionsOf(db, playableId);
    for (const s of ['original', '720p', '1080p']) expect(v[s]).toMatchObject({ state: 'queued', sourceId: nova.id, origin: null });
    expect(v['2160p']).toMatchObject({ state: 'ready', origin: 'custom', sourceId: other });
    expect(v['360p']!.state).toBe('off');
    expect(existsSync(path.join(dataDir, 'media', String(playableId), String(oldId)))).toBe(false);
    expect(order).toEqual(['before', 'created']);
    expect(hooks.beforeDeleteMedia).toHaveBeenCalledWith({ playableIds: [], sourceIds: [oldId] });
    expect(hooks.onSourceCreated).toHaveBeenCalledWith({ id: nova.id, playableId, role: 'original', slot: null, reactivate: ['1080p', '720p'] });
    const acts = await db.activity.findMany({ where: { action: 'replace' } });
    expect(JSON.stringify(acts[0]!.before) + JSON.stringify(acts[0]!.after)).not.toContain('originals/');
    expect(acts).toHaveLength(1);
  });

  it('playable apagado entre criação e fim → vira arquivo de entrada', async () => {
    const { db, dataDir, create, patch } = await mk();
    const { playableId } = await seedMovie(db);
    const res = await create({ filename: 'Duna.mkv', playableId: String(playableId), slot: '720p' }, 3);
    expect(res.status).toBe(201);
    await db.playable.delete({ where: { id: playableId } });
    expect((await patch(res.headers.get('location')!, Buffer.from('abc'))).status).toBe(204);
    const row = await db.incomingFile.findFirstOrThrow();
    expect(row.originalName).toBe('Duna.mkv');
    expect(readFileSync(path.join(dataDir, row.path), 'utf8')).toBe('abc');
    expect(await db.source.count()).toBe(0);
  });
});

describe('upload tus: desvio e ganchos', () => {
  const filesUnder = (dataDir: string, dir: string): string[] => {
    const abs = path.join(dataDir, dir);
    if (!existsSync(abs)) return [];
    return readdirSync(abs, { withFileTypes: true }).flatMap((d) =>
      d.isDirectory() ? filesUnder(dataDir, `${dir}/${d.name}`) : d.name.endsWith('.json') ? [] : [`${dir}/${d.name}`]);
  };

  it('duas trocas simultâneas → 204 nas duas e nenhum arquivo sem linha', async () => {
    let calls = 0;
    let release!: () => void;
    const gate = new Promise<void>((r) => { release = r; });
    // segura as duas no gancho para que ambas leiam a mesma original antes de qualquer commit
    const beforeDeleteMedia = vi.fn(async () => { if (++calls === 2) release(); await gate; });
    const { db, dataDir, create, patch } = await mk({ hooks: { beforeDeleteMedia } });
    const { playableId } = await seedMovie(db);
    mkdirSync(path.join(dataDir, 'originals', String(playableId)), { recursive: true });
    writeFileSync(path.join(dataDir, `originals/${playableId}/1.mkv`), 'velho');
    const meta = { playableId: String(playableId), replaceOriginal: 'true' };
    const [a, b] = await Promise.all([create({ filename: 'A.mkv', ...meta }, 2), create({ filename: 'B.mkv', ...meta }, 2)]);
    const res = await Promise.all([patch(a.headers.get('location')!, Buffer.from('aa')), patch(b.headers.get('location')!, Buffer.from('bb'))]);
    expect(res.map((r) => r.status)).toEqual([204, 204]);
    const known = new Set([
      ...(await incomingPaths(db)),
      ...(await db.source.findMany({ select: { path: true } })).map((r) => r.path),
    ]);
    const onDisk = [...filesUnder(dataDir, 'incoming'), ...filesUnder(dataDir, 'originals')];
    expect(onDisk.length).toBeGreaterThanOrEqual(3);
    for (const f of onDisk) expect(known.has(f), f).toBe(true);
  });

  it('beforeDeleteMedia que lança → o arquivo vira linha de entrada', async () => {
    const beforeDeleteMedia = vi.fn(async () => { throw new Error('fila fora do ar'); });
    const { db, dataDir, upload } = await mk({ hooks: { beforeDeleteMedia } });
    const { playableId, sourceId } = await seedMovie(db);
    const res = await upload({ filename: 'Novo.mkv', playableId: String(playableId), replaceOriginal: 'true' }, 'novo');
    expect(res.status).toBe(204);
    const row = await db.incomingFile.findFirstOrThrow();
    expect(row.originalName).toBe('Novo.mkv');
    expect(readFileSync(path.join(dataDir, row.path), 'utf8')).toBe('novo');
    expect(await db.source.count({ where: { id: sourceId } })).toBe(1);
  });

  it.each([
    ['trocada no lugar (mesmo id, outro arquivo)', async (db: Db, playableId: number, id: number) =>
      db.source.update({ where: { id }, data: { path: `originals/${playableId}/outro.mkv` } })],
    ['trocada por outra fonte (outro id)', async (db: Db, playableId: number, id: number) => {
      const t = new Date();
      await db.source.delete({ where: { id } });
      return db.source.create({ data: { playableId, role: 'original', path: `originals/${playableId}/nova.mkv`, size: 1n, createdAt: t, updatedAt: t } });
    }],
  ])('original %s durante o gancho → o envio vai para a entrada e a original de agora fica', async (_n, mudar) => {
    let during = async (): Promise<{ id: number; path: string } | null> => null;
    const seen: { now?: { id: number; path: string } | null } = {};
    const beforeDeleteMedia = vi.fn(async () => { seen.now = await during(); });
    const { db, dataDir, upload } = await mk({ hooks: { beforeDeleteMedia } });
    const { playableId, sourceId } = await seedMovie(db);
    during = () => mudar(db, playableId, sourceId);
    const res = await upload({ filename: 'Novo.mkv', playableId: String(playableId), replaceOriginal: 'true' }, 'novo');
    expect(res.status).toBe(204);
    const row = await db.incomingFile.findFirstOrThrow({ where: { originalName: 'Novo.mkv' } });
    expect(readFileSync(path.join(dataDir, row.path), 'utf8')).toBe('novo');
    const original = await db.source.findFirstOrThrow({ where: { playableId, role: 'original' }, select: { id: true, path: true } });
    expect(original).toEqual({ id: seen.now!.id, path: seen.now!.path });
  });

  it.each([
    ['AppError', () => new AppError('CONFLICT', 'x', 409)],
    ['Error', () => new Error('boom')],
  ])('onSourceCreated que lança %s → 204, fonte criada e nada na entrada', async (_n, make) => {
    const onSourceCreated = vi.fn(() => { throw make(); });
    const { db, upload } = await mk({ hooks: { onSourceCreated } });
    const { playableId } = await seedMovie(db);
    const a = await upload({ filename: 'a.mp4', playableId: String(playableId), slot: '720p' }, 'abc');
    const b = await upload({ filename: 'b.mkv', playableId: String(playableId), replaceOriginal: 'true' }, 'xyz');
    expect([a.status, b.status]).toEqual([204, 204]);
    expect(onSourceCreated).toHaveBeenCalledTimes(2);
    expect(await db.source.count({ where: { role: 'custom' } })).toBe(1);
    // só a original antiga volta à entrada (troca); o envio em si nunca vira linha extra
    expect((await db.incomingFile.findMany({ select: { originalName: true } })).map((r) => r.originalName)).not.toContain('a.mp4');
    expect(await db.incomingFile.count({ where: { originalName: { in: ['a.mp4', 'b.mkv'] } } })).toBe(0);
  });
});
