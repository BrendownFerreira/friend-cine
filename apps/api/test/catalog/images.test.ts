import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { buildApp } from '../../src/app.js';
import { imageRoutes } from '../../src/catalog/images.js';
import { loadConfig } from '../../src/config.js';
import { accountSession } from '../auth.helpers.js';
import { testDb } from '../db.helpers.js';

let open: Awaited<ReturnType<typeof buildApp>> | undefined;
let openDb: Awaited<ReturnType<typeof testDb>> | undefined;
afterEach(async () => {
  await open?.close();
  await openDb?.$disconnect();
  open = undefined;
  openDb = undefined;
});

const make = async (fetchImpl: typeof fetch = vi.fn() as never) => {
  const dataDir = mkdtempSync(path.join(os.tmpdir(), 'fc-'));
  writeFileSync(path.join(dataDir, 'segredo.txt'), 'segredo');
  writeFileSync(path.join(dataDir, 'x.jpg'), 'CONTEUDO_EXTERNO');
  const app = (open = await buildApp({ config: loadConfig({ DATA_DIR: dataDir, LOG_LEVEL: 'silent' }), db: (openDb = await testDb()) }));
  imageRoutes(app, { dataDir, fetch: fetchImpl });
  const { headers } = await accountSession(app, openDb, { permissions: [] });
  /** pedido com a sessão de uma conta sem permissão nenhuma */
  const get = (url: string) => app.inject({ url, headers });
  return { app, dataDir, get, headers };
};
const png = () => new Response(Buffer.from('imagem'), { status: 200 });

describe('images', () => {
  it('imagem sem sessão é 401; com sessão sai com Cache-Control privado', async () => {
    const { app, dataDir, headers } = await make();
    const url = '/images/tmdb/w500/a.jpg';
    mkdirSync(path.join(dataDir, 'images', 'tmdb', 'w500'), { recursive: true });
    writeFileSync(path.join(dataDir, 'images', 'tmdb', 'w500', 'a.jpg'), 'conteudo');
    expect((await app.inject({ url })).statusCode).toBe(401);
    const com = await app.inject({ url, headers });
    expect(com.statusCode).toBe(200);
    expect(com.headers['cache-control']).toBe('private, max-age=31536000, immutable');
  });

  it('serve arquivo existente com cache longo', async () => {
    const { get, dataDir } = await make();
    mkdirSync(path.join(dataDir, 'images', 'tmdb', 'w500'), { recursive: true });
    writeFileSync(path.join(dataDir, 'images', 'tmdb', 'w500', 'a.jpg'), 'conteudo');
    const res = await get('/images/tmdb/w500/a.jpg');
    expect(res.statusCode).toBe(200);
    expect(res.body).toBe('conteudo');
    expect(res.headers['content-type']).toBe('image/jpeg');
    expect(res.headers['cache-control']).toBe('private, max-age=31536000, immutable');
  });

  it('baixa do TMDB uma vez e serve do disco depois', async () => {
    const f = vi.fn(async () => png());
    const { get, dataDir } = await make(f as never);
    const a = await get('/images/tmdb/w185/abc_D-1.webp');
    expect(a.statusCode).toBe(200);
    expect(a.headers['content-type']).toBe('image/webp');
    expect(a.body).toBe('imagem');
    expect((f.mock.calls[0] as unknown[])[0]).toBe('https://image.tmdb.org/t/p/w185/abc_D-1.webp');
    expect(readFileSync(path.join(dataDir, 'images', 'tmdb', 'w185', 'abc_D-1.webp'), 'utf8')).toBe('imagem');
    expect((await get('/images/tmdb/w185/abc_D-1.webp')).statusCode).toBe(200);
    expect(f).toHaveBeenCalledTimes(1);
  });

  it('tamanho inválido, extensão estranha e caminho solto dão 404 sem baixar', async () => {
    const f = vi.fn(async () => png());
    const { get } = await make(f as never);
    for (const url of ['/images/tmdb/w999/a.jpg', '/images/tmdb/w500/a.gif', '/images/outro/a.jpg', '/images/tmdb/w500/sub/a.jpg'])
      expect((await get(url)).statusCode, url).toBe(404);
    expect(f).not.toHaveBeenCalled();
  });

  it('não vaza arquivo fora da pasta', async () => {
    const f = vi.fn(async () => png());
    const { get } = await make(f as never);
    for (const url of ['/images/%2e%2e/segredo.txt', '/images/tmdb/w500/..%2f..%2fx.jpg', '/images/..%2f..%2fx.jpg', '/images/../x.jpg']) {
      const res = await get(url);
      expect([403, 404], url).toContain(res.statusCode);
      expect(res.body).not.toContain('segredo');
      expect(res.body).not.toContain('CONTEUDO_EXTERNO');
    }
    expect(f).not.toHaveBeenCalled();
  });

  it('contenção: ..%2f e %2e%2e%2f até um .jpg real fora de images/ dão 403', async () => {
    const f = vi.fn(async () => png());
    const { get, dataDir } = await make(f as never);
    writeFileSync(path.join(dataDir, 'fora.jpg'), 'CONTEUDO_EXTERNO');
    for (const url of ['/images/..%2ffora.jpg', '/images/%2e%2e%2ffora.jpg', '/images/..%5cfora.jpg']) {
      const res = await get(url);
      expect(res.statusCode, url).toBe(403);
      expect(res.body).not.toContain('CONTEUDO_EXTERNO');
    }
  });

  it('pedidos simultâneos da mesma imagem baixam uma vez e todos recebem 200', async () => {
    const f = vi.fn(async () => png());
    const { get } = await make(f as never);
    const res = await Promise.all(Array.from({ length: 6 }, () => get('/images/tmdb/w500/par.jpg')));
    expect(res.map((r) => r.statusCode)).toEqual([200, 200, 200, 200, 200, 200]);
    expect(f).toHaveBeenCalledTimes(1);
  });

  it('corpo vazio do TMDB vira 404', async () => {
    const f = vi.fn(async () => new Response(new Uint8Array(0), { status: 200 }));
    const { get } = await make(f as never);
    expect((await get('/images/tmdb/w500/vazio.jpg')).statusCode).toBe(404);
  });

  it('download falho vira 404 e não deixa arquivo', async () => {
    const f = vi.fn(async () => new Response('x', { status: 500 }));
    const { get, dataDir } = await make(f as never);
    const res = await get('/images/tmdb/w500/a.jpg');
    expect(res.statusCode).toBe(404);
    expect(res.json().error.code).toBe('NOT_FOUND');
    f.mockRejectedValueOnce(new Error('rede'));
    expect((await get('/images/tmdb/w500/b.jpg')).statusCode).toBe(404);
    expect(() => readFileSync(path.join(dataDir, 'images', 'tmdb', 'w500', 'a.jpg'))).toThrow();
  });
});
