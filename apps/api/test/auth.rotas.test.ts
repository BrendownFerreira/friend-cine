import { mkdtempSync, rmSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { PERMISSIONS, type Permission } from '@friend-cine/shared';
import type { FastifyInstance, RouteOptions } from 'fastify';
import { io as connect } from 'socket.io-client';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { loadConfig } from '../src/config.js';
import type { Db } from '../src/db/index.js';
import { createServer } from '../src/server.js';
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

const LEITURA = new Set(['GET', 'HEAD', 'OPTIONS']);
const UPLOADS = 'ALL /uploads';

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
  const out = new Map<string, { method: string; url: string; permission?: Permission; open?: true }>();
  for (const r of coletadas) {
    const methods = [r.method].flat();
    const { permission, open } = r.config ?? {};
    if (methods.length > 3) out.set(`ALL ${r.url.replace(/\/\*$/, '')}`, { method: 'ALL', url: r.url, permission, open });
    else for (const method of methods) out.set(`${method} ${r.url}`, { method, url: r.url, permission, open });
  }
  return out;
}

/** Endereço concreto para o inject (a guarda responde antes de validar os parâmetros). */
const concreto = (url: string) => url.replace(/:kind/, 'movie').replace(/:slot/, '360p').replace(/:action/, 'pause').replace(/:imdbId/, 'tt0000001').replace(/:\w+/g, '1').replace(/\*$/, 'x');

describe('mundo fechado das rotas', () => {
  it('toda rota que não é de leitura declara permission ou open', () => {
    const soltas = [...rotas()].filter(([, r]) => r.method !== 'ALL' && !LEITURA.has(r.method) && !r.permission && !r.open).map(([k]) => k);
    expect(soltas).toEqual([]);
    expect(rotas().size).toBeGreaterThan(70);
  });

  it('as abertas que não são de leitura são só as salas, o login e o envio (que se guarda por dentro)', () => {
    const abertas = [...rotas()].filter(([, r]) => r.open).map(([k]) => k).sort();
    expect(abertas).toEqual([UPLOADS, 'DELETE /api/v1/rooms/:id', 'POST /api/v1/auth/login', 'POST /api/v1/auth/logout', 'POST /api/v1/auth/password', 'POST /api/v1/rooms'].sort());
  });

  it('as leituras de gestão pedem permissão', () => {
    const gestao = /\/api\/v1\/(activity|jobs|metrics|disk|incoming|torrents|loose-subtitles|tmdb|accounts|roles|sessions|settings)\b|^\/api\/docs/;
    const lidas = [...rotas()].filter(([, r]) => LEITURA.has(r.method) && gestao.test(r.url));
    expect(lidas.length).toBeGreaterThan(10);
    expect(lidas.filter(([, r]) => !r.permission).map(([k]) => k)).toEqual([]);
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
      const method = r.method as 'GET' | 'POST' | 'PATCH' | 'DELETE';
      const url = concreto(r.url);
      const sem = await app.inject({ method, url });
      if (sem.statusCode !== 401 || sem.json().error.code !== 'UNAUTHORIZED') falhas.push(`${k} sem sessão: ${sem.statusCode}`);
      const outra = await app.inject({ method, url, headers: semUma.get(r.permission) });
      if (outra.statusCode !== 403 || outra.json().error.code !== 'FORBIDDEN') falhas.push(`${k} sem ${r.permission}: ${outra.statusCode}`);
    }
    expect(falhas).toEqual([]);
  });

  it('as leituras do catálogo, da mídia e das salas seguem abertas', async () => {
    for (const url of ['/api/v1/health', '/api/v1/titles', '/api/v1/categories', '/api/v1/genres', '/api/v1/tags', '/api/v1/collections', '/api/v1/rooms', '/api/v1/auth/me'])
      expect((await app.inject({ url })).statusCode, url).toBe(200);
  });
});

describe('socket da fila (/jobs)', () => {
  const abrir = async (cookie?: string) => {
    await app.listen({ port: 0, host: '127.0.0.1' }).catch(() => undefined); // já escutando: segue
    const { port } = app.server.address() as AddressInfo;
    const socket = connect(`http://127.0.0.1:${port}/jobs`, { transports: ['websocket'], reconnection: false, extraHeaders: cookie ? { cookie } : {} });
    try {
      return await new Promise<{ ok: true } | { ok: false; code: unknown }>((resolve) => {
        socket.once('connect', () => resolve({ ok: true }));
        socket.once('connect_error', (err) => resolve({ ok: false, code: (err as Error & { data?: { code?: string } }).data?.code }));
      });
    } finally {
      socket.disconnect();
    }
  };

  it('sem sessão recusa; sem queue.manage recusa; com ela conecta', async () => {
    expect(await abrir()).toEqual({ ok: false, code: 'UNAUTHORIZED' });
    expect(await abrir('fc_session=token-que-nao-existe')).toEqual({ ok: false, code: 'UNAUTHORIZED' });
    expect(await abrir((await accountSession(app, db, { permissions: ['incoming.manage'] })).cookie)).toEqual({ ok: false, code: 'FORBIDDEN' });
    expect(await abrir((await accountSession(app, db, { permissions: ['queue.manage'], mustChangePassword: true })).cookie)).toEqual({ ok: false, code: 'FORBIDDEN' });
    expect(await abrir((await accountSession(app, db, { permissions: ['queue.manage'] })).cookie)).toEqual({ ok: true });
  });
});
