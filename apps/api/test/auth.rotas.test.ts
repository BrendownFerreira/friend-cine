import { mkdtempSync, rmSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { PERMISSIONS, PUBLIC_ROUTES, routes, type Permission } from '@friend-cine/shared';
import type { FastifyInstance, RouteOptions } from 'fastify';
import { io as connect } from 'socket.io-client';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { loadConfig } from '../src/config.js';
import type { Db } from '../src/db/index.js';
import { createServer } from '../src/server.js';
import { SOCKET_RECHECK_MS } from '../src/socket.js';
import { accountSession } from './auth.helpers.js';
import { testDb } from './db.helpers.js';

// coleta pelo onRoute: o gancho entra na instalação da guarda, antes de qualquer rota (as de app.ts inclusive)
const coletadas = vi.hoisted(() => [] as RouteOptions[]);
vi.mock('../src/auth/guard.js', async (importOriginal) => {
  const m = await importOriginal<typeof import('../src/auth/guard.js')>();
  return {
    ...m,
    installGuard(app: FastifyInstance) {
      app.addHook('onRoute', (route) => void coletadas.push(route));
      m.installGuard(app);
    },
  };
});

/**
 * As públicas (lista fechada): as de `PUBLIC_ROUTES` (saúde, `auth/me`, login, saída, troca de senha e as quatro de token), os
 * dois `master.m3u8` e `/s/*` (link assinado: sem cookie, com token). Leitura vale para GET e HEAD.
 */
const PUBLICAS = [
  ...PUBLIC_ROUTES.flatMap((n) => (routes[n].method === 'GET' ? [`GET ${routes[n].path}`, `HEAD ${routes[n].path}`] : [`${routes[n].method} ${routes[n].path}`])),
  'GET /api/v1/playables/:id/master.m3u8', 'HEAD /api/v1/playables/:id/master.m3u8',
  'GET /api/v1/playables/:id/sources/:sourceId/master.m3u8', 'HEAD /api/v1/playables/:id/sources/:sourceId/master.m3u8',
  'GET /s/*', 'HEAD /s/*',
];

let app: FastifyInstance;
let db: Db;
let dataDir: string;
beforeAll(async () => {
  dataDir = mkdtempSync(path.join(tmpdir(), 'fc-rotas-'));
  db = await testDb();
  ({ app } = await createServer({ config: loadConfig({ DATA_DIR: dataDir, LOG_LEVEL: 'silent' }), db, encoder: 'cpu', scanIntervalMs: 0 }));
});
afterAll(async () => {
  await app?.close();
  await db?.$disconnect();
  rmSync(dataDir, { recursive: true, force: true });
});

/** Uma linha por rota e método; o app.all do tus vira uma linha só. */
function rotas() {
  const out = new Map<string, { method: string; url: string; permission?: Permission; public?: true }>();
  for (const r of coletadas) {
    const methods = [r.method].flat();
    const { permission, public: pub } = r.config ?? {};
    if (methods.length > 3) out.set(`ALL ${r.url.replace(/\/\*$/, '')}`, { method: 'ALL', url: r.url, permission, public: pub });
    else for (const method of methods) out.set(`${method} ${r.url}`, { method, url: r.url, permission, public: pub });
  }
  return out;
}

/** Endereço concreto para o inject (a guarda responde antes de validar os parâmetros). */
const concreto = (url: string) => url.replace(/:kind/, 'movie').replace(/:slot/, '360p').replace(/:action/, 'pause').replace(/:imdbId/, 'tt0000001').replace(/:\w+/g, '1').replace(/\*$/, 'x');

describe('mundo fechado das rotas', () => {
  it('as públicas são só as da lista fechada: PUBLIC_ROUTES, os dois master.m3u8 e /s/*', () => {
    expect(rotas().size).toBeGreaterThan(70);
    expect([...rotas()].filter(([, r]) => r.public).map(([k]) => k).sort()).toEqual([...PUBLICAS].sort());
    expect([...rotas()].filter(([, r]) => r.public && r.permission).map(([k]) => k)).toEqual([]);
  });

  it('toda rota que não é pública: sem sessão é 401 UNAUTHORIZED, leitura e escrita', async () => {
    const falhas: string[] = [];
    let n = 0;
    for (const [k, r] of rotas()) {
      if (r.public) continue;
      const method = (r.method === 'ALL' ? 'POST' : r.method) as 'GET' | 'HEAD' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
      const res = await app.inject({ method, url: concreto(r.url) });
      n++;
      // HEAD volta sem corpo: só o status
      if (res.statusCode !== 401 || (method !== 'HEAD' && res.json().error.code !== 'UNAUTHORIZED')) falhas.push(`${k}: ${res.statusCode}`);
    }
    expect(falhas).toEqual([]);
    expect(n).toBeGreaterThan(60);
  });

  it('cada rota com a permissão do desenho', () => {
    const tabela = Object.fromEntries([...rotas()].filter(([, r]) => r.permission && r.method !== 'HEAD' && !r.url.startsWith('/api/docs')).map(([k, r]) => [k, r.permission]));
    expect(tabela).toEqual({
      'GET /api/v1/metrics': 'server.read',
      'GET /api/v1/disk': 'server.read',
      'GET /api/v1/activity': 'activity.read',
      'POST /api/v1/titles': 'catalog.write',
      'PATCH /api/v1/titles/:id': 'catalog.write',
      'DELETE /api/v1/titles/:id': 'catalog.write',
      'PATCH /api/v1/episodes/:id': 'catalog.write',
      'POST /api/v1/titles/:id/tmdb-sync': 'catalog.write',
      'POST /api/v1/titles/:id/tmdb-refresh': 'catalog.write',
      'DELETE /api/v1/playables/:id': 'catalog.write',
      'DELETE /api/v1/sources/:id': 'catalog.write',
      'GET /api/v1/tmdb/search': 'catalog.write',
      'GET /api/v1/tmdb/find/:imdbId': 'catalog.write',
      'GET /api/v1/tmdb/:kind/:id': 'catalog.write',
      'POST /api/v1/playables/:id/versions/:slot/activate': 'media.manage',
      'POST /api/v1/playables/:id/versions/:slot/deactivate': 'media.manage',
      'POST /api/v1/sources/:id/refresh-thumbnails': 'media.manage',
      'PATCH /api/v1/audio-tracks/:id': 'media.manage',
      'PATCH /api/v1/subtitle-tracks/:id': 'media.manage',
      'POST /api/v1/sources/:id/subtitles': 'media.manage',
      'DELETE /api/v1/subtitle-tracks/:id': 'media.manage',
      'GET /api/v1/incoming': 'incoming.manage',
      'POST /api/v1/incoming/:id/identify': 'incoming.manage',
      'POST /api/v1/incoming/:id/classify': 'incoming.manage',
      'DELETE /api/v1/incoming/:id': 'incoming.manage',
      'GET /api/v1/loose-subtitles': 'incoming.manage',
      'DELETE /api/v1/loose-subtitles/:id': 'incoming.manage',
      'POST /api/v1/sources/:id/loose-subtitle': 'incoming.manage',
      'GET /api/v1/torrents': 'torrent.manage',
      'POST /api/v1/torrents/magnet': 'torrent.manage',
      'POST /api/v1/torrents/file': 'torrent.manage',
      'POST /api/v1/torrents/:id/start': 'torrent.manage',
      'POST /api/v1/torrents/:id/:action': 'torrent.manage',
      'GET /api/v1/titles/:id/torrent-refs': 'torrent.manage',
      'POST /api/v1/torrent-refs/lookup': 'torrent.manage',
      'POST /api/v1/titles/:id/torrent-refs/link': 'torrent.manage',
      'PATCH /api/v1/titles/:id/torrent-refs/:refId': 'torrent.manage',
      'DELETE /api/v1/sources/:id/torrent-ref': 'torrent.manage',
      'GET /api/v1/jobs': 'queue.manage',
      'POST /api/v1/jobs/:id/cancel': 'queue.manage',
      'POST /api/v1/jobs/:id/retry': 'queue.manage',
      'POST /api/v1/collections': 'collections.manage',
      'PATCH /api/v1/collections/:id': 'collections.manage',
      'DELETE /api/v1/collections/:id': 'collections.manage',
      'POST /api/v1/collections/tmdb-fill': 'collections.manage',
      'POST /api/v1/categories': 'classification.manage',
      'PATCH /api/v1/categories/:id': 'classification.manage',
      'DELETE /api/v1/categories/:id': 'classification.manage',
      'POST /api/v1/genres': 'classification.manage',
      'PATCH /api/v1/genres/:id': 'classification.manage',
      'DELETE /api/v1/genres/:id': 'classification.manage',
      'PATCH /api/v1/tags/:id': 'classification.manage',
      'DELETE /api/v1/tags/:id': 'classification.manage',
      'GET /api/v1/accounts': 'accounts.manage',
      'POST /api/v1/accounts': 'accounts.manage',
      'PATCH /api/v1/accounts/:id': 'accounts.manage',
      'POST /api/v1/accounts/:id/password': 'accounts.manage',
      'DELETE /api/v1/accounts/:id/sessions': 'accounts.manage',
      'POST /api/v1/accounts/:id/reset-link': 'accounts.manage',
      'GET /api/v1/invites': 'invites.manage',
      'POST /api/v1/invites': 'invites.manage',
      'DELETE /api/v1/invites/:id': 'invites.manage',
      'POST /api/v1/invites/:id/renew': 'invites.manage',
      'GET /api/v1/roles': 'accounts.manage',
      'POST /api/v1/roles': 'accounts.manage',
      'PATCH /api/v1/roles/:id': 'accounts.manage',
      'DELETE /api/v1/roles/:id': 'accounts.manage',
      'GET /api/v1/sessions': 'accounts.manage',
      'DELETE /api/v1/sessions/:id': 'accounts.manage',
      'GET /api/v1/settings': 'settings.manage',
      'PATCH /api/v1/settings/:key': 'settings.manage',
    });
    const docs = [...rotas()].filter(([, r]) => r.url.startsWith('/api/docs'));
    expect(docs.length).toBeGreaterThan(3);
    expect(new Set(docs.map(([, r]) => r.permission))).toEqual(new Set(['server.read']));
  });

  it('cada rota guardada: sem sessão → 401; conta com todas as outras permissões → 403', async () => {
    const semUma = new Map<Permission, Record<string, string>>();
    for (const p of PERMISSIONS) semUma.set(p, (await accountSession(app, db, { permissions: PERMISSIONS.filter((q) => q !== p) })).headers);
    const falhas: string[] = [];
    for (const [k, r] of rotas()) {
      if (!r.permission || r.method === 'HEAD') continue;
      const method = r.method as 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
      const url = concreto(r.url);
      const sem = await app.inject({ method, url });
      if (sem.statusCode !== 401 || sem.json().error.code !== 'UNAUTHORIZED') falhas.push(`${k} sem sessão: ${sem.statusCode}`);
      const outra = await app.inject({ method, url, headers: semUma.get(r.permission) });
      if (outra.statusCode !== 403 || outra.json().error.code !== 'FORBIDDEN') falhas.push(`${k} sem ${r.permission}: ${outra.statusCode}`);
    }
    expect(falhas).toEqual([]);
  });

  it('com a sessão de uma conta sem permissão nenhuma, as leituras do catálogo e das salas respondem 200', async () => {
    const s = await accountSession(app, db, { permissions: [] });
    for (const url of ['/api/v1/titles', '/api/v1/categories', '/api/v1/genres', '/api/v1/tags', '/api/v1/collections', '/api/v1/rooms', `/api/v1/progress?account=${s.accountId}`])
      expect((await app.inject({ url, headers: s.headers })).statusCode, url).toBe(200);
  });

  it('caminho escrito de outro jeito não fura a guarda: a rota casada decide, não o texto do endereço', async () => {
    for (const url of ['/%61pi/v1/titles', '/api/v1/%74itles', '/%69mages/x', '/api/v1/titles;x=1'])
      expect((await app.inject({ url })).statusCode, url).not.toBe(200);
  });

  it('sem token, /s/* e os dois masters nunca respondem 200, e /media/* deixou de existir', async () => {
    // sem configuração de mídia neste app: /s/* responde 503
    expect((await app.inject('/s/x/1/a.m4s')).statusCode).toBe(503);
    for (const url of ['/api/v1/playables/999/master.m3u8', '/api/v1/playables/999/sources/9/master.m3u8'])
      expect((await app.inject({ url })).statusCode, url).toBe(403);
    expect((await app.inject('/media/nada.ts')).statusCode).toBe(404);
  });

  it('troca de senha pendente barra a leitura do catálogo (403) e deixa as públicas', async () => {
    const s = await accountSession(app, db, { mustChangePassword: true });
    expect((await app.inject({ url: '/api/v1/titles', headers: s.headers })).statusCode).toBe(403);
    expect((await app.inject({ url: '/api/v1/auth/me', headers: s.headers })).statusCode).toBe(200);
    expect((await app.inject({ url: '/api/v1/health', headers: s.headers })).statusCode).toBe(200);
  });
});

/** Abre um socket no espaço `ns` e diz se conectou ou o código do erro do aperto de mão. */
async function abrir(ns: string, cookie?: string, extra: Record<string, string> = {}) {
  await app.listen({ port: 0, host: '127.0.0.1' }).catch(() => undefined); // já escutando: segue
  const { port } = app.server.address() as AddressInfo;
  const socket = connect(`http://127.0.0.1:${port}${ns}`, { transports: ['websocket'], reconnection: false, extraHeaders: { ...extra, ...(cookie ? { cookie } : {}) } });
  try {
    return await new Promise<{ ok: true } | { ok: false; code: unknown }>((resolve) => {
      socket.once('connect', () => resolve({ ok: true }));
      socket.once('connect_error', (err) => resolve({ ok: false, code: (err as Error & { data?: { code?: string } }).data?.code }));
    });
  } finally {
    socket.disconnect();
  }
}

describe('socket da fila (/jobs)', () => {
  it('sem sessão recusa; sem queue.manage recusa; com ela conecta', async () => {
    expect(await abrir('/jobs')).toEqual({ ok: false, code: 'UNAUTHORIZED' });
    expect(await abrir('/jobs', 'fc_session=token-que-nao-existe')).toEqual({ ok: false, code: 'UNAUTHORIZED' });
    expect(await abrir('/jobs', (await accountSession(app, db, { permissions: ['incoming.manage'] })).cookie)).toEqual({ ok: false, code: 'FORBIDDEN' });
    expect(await abrir('/jobs', (await accountSession(app, db, { permissions: ['queue.manage'], mustChangePassword: true })).cookie)).toEqual({ ok: false, code: 'FORBIDDEN' });
    expect(await abrir('/jobs', (await accountSession(app, db, { permissions: ['queue.manage'] })).cookie)).toEqual({ ok: true });
  });

  it('sessão encerrada, conta desligada ou permissão tirada depois de conectar: a conferência seguinte derruba a conexão', async () => {
    await app.listen({ port: 0, host: '127.0.0.1' }).catch(() => undefined);
    const { port } = app.server.address() as AddressInfo;
    const espera = (ms: number) => new Promise((r) => setTimeout(r, ms));
    // só o setInterval é falso: o socket e o banco seguem no relógio de verdade
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    const abertos: ReturnType<typeof connect>[] = [];
    try {
      const conectar = async () => {
        const s = await accountSession(app, db, { permissions: ['queue.manage'] });
        const socket = connect(`http://127.0.0.1:${port}/jobs`, { transports: ['websocket'], reconnection: false, extraHeaders: { cookie: s.cookie } });
        abertos.push(socket);
        await new Promise<void>((resolve, reject) => { socket.once('connect', () => resolve()); socket.once('connect_error', reject); });
        const caiu = new Promise<string>((resolve) => socket.once('disconnect', resolve));
        return { s, socket, caiu };
      };
      const fica = await conectar();
      const encerrada = await conectar();
      const desligada = await conectar();
      const semPermissao = await conectar();
      await db.session.updateMany({ where: { accountId: encerrada.s.accountId }, data: { revokedAt: new Date() } });
      await db.account.update({ where: { id: desligada.s.accountId }, data: { disabledAt: new Date() } });
      const cargo = (await db.account.findUniqueOrThrow({ where: { id: semPermissao.s.accountId } })).roleId;
      await db.rolePermission.deleteMany({ where: { roleId: cargo } });

      await vi.advanceTimersByTimeAsync(SOCKET_RECHECK_MS - 1);
      await espera(200);
      for (const c of [encerrada, desligada, semPermissao]) expect(c.socket.connected).toBe(true);

      await vi.advanceTimersByTimeAsync(1);
      const motivos = await Promise.race([Promise.all([encerrada.caiu, desligada.caiu, semPermissao.caiu]), espera(5000).then(() => 'tempo esgotado')]);
      expect(motivos).toEqual(['io server disconnect', 'io server disconnect', 'io server disconnect']);
      await espera(200);
      expect(fica.socket.connected).toBe(true);
    } finally {
      vi.useRealTimers();
      for (const s of abertos) s.disconnect();
    }
  });
});

describe('socket das salas (/rooms)', () => {
  it('sem sessão recusa; troca pendente recusa; Origin de outro host recusa; com sessão conecta', async () => {
    expect(await abrir('/rooms')).toEqual({ ok: false, code: 'UNAUTHORIZED' });
    expect(await abrir('/rooms', (await accountSession(app, db, { mustChangePassword: true })).cookie)).toEqual({ ok: false, code: 'FORBIDDEN' });
    expect(await abrir('/rooms', (await accountSession(app, db, { permissions: [] })).cookie, { origin: 'http://outro.site' })).toEqual({ ok: false, code: 'FORBIDDEN' });
    expect(await abrir('/rooms', (await accountSession(app, db, { permissions: [] })).cookie)).toEqual({ ok: true });
  });

  it('sessão encerrada depois de conectar: a conferência seguinte derruba a conexão da sala', async () => {
    await app.listen({ port: 0, host: '127.0.0.1' }).catch(() => undefined);
    const { port } = app.server.address() as AddressInfo;
    const espera = (ms: number) => new Promise((r) => setTimeout(r, ms));
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    const abertos: ReturnType<typeof connect>[] = [];
    try {
      const conectar = async () => {
        const s = await accountSession(app, db, { permissions: [] });
        const socket = connect(`http://127.0.0.1:${port}/rooms`, { transports: ['websocket'], reconnection: false, extraHeaders: { cookie: s.cookie } });
        abertos.push(socket);
        await new Promise<void>((resolve, reject) => { socket.once('connect', () => resolve()); socket.once('connect_error', reject); });
        const caiu = new Promise<string>((resolve) => socket.once('disconnect', resolve));
        return { s, socket, caiu };
      };
      const fica = await conectar();
      const encerrada = await conectar();
      await db.session.updateMany({ where: { accountId: encerrada.s.accountId }, data: { revokedAt: new Date() } });

      await vi.advanceTimersByTimeAsync(SOCKET_RECHECK_MS - 1);
      await espera(200);
      expect(encerrada.socket.connected).toBe(true);

      await vi.advanceTimersByTimeAsync(1);
      expect(await Promise.race([encerrada.caiu, espera(5000).then(() => 'tempo esgotado')])).toBe('io server disconnect');
      await espera(200);
      expect(fica.socket.connected).toBe(true);
    } finally {
      vi.useRealTimers();
      for (const s of abertos) s.disconnect();
    }
  });
});
