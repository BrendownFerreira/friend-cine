import { routes } from '@friend-cine/shared';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { loadConfig } from '../src/config.js';
import { cpuUsage } from '../src/routes/metrics.js';
import { accountSession } from './auth.helpers.js';
import { testDb } from './db.helpers.js';

async function withApp(dataDir: string, run: (app: Awaited<ReturnType<typeof buildApp>>, db: Awaited<ReturnType<typeof testDb>>) => Promise<void>) {
  const db = await testDb();
  const app = await buildApp({ config: loadConfig({ DATA_DIR: dataDir, LOG_LEVEL: 'silent', DB_DRIVER: 'sqlite' }), db, hwEncoder: () => 'h264_nvenc' });
  try {
    await run(app, db);
  } finally {
    await app.close();
    await db.$disconnect();
  }
}

describe('métricas', () => {
  it('servidor, disco da pasta de dados, processo e jobs no formato do contrato', async () => {
    await withApp(os.tmpdir(), async (app, db) => {
      const at = new Date();
      for (const state of ['queued', 'queued', 'running', 'done']) await db.job.create({ data: { kind: 'video', resource: 'gpu', state, createdAt: at, updatedAt: at } });
      expect((await app.inject('/api/v1/metrics')).statusCode).toBe(401);
      const outra = await accountSession(app, db, { permissions: ['queue.manage'] });
      expect((await app.inject({ url: '/api/v1/metrics', headers: outra.headers })).statusCode).toBe(403);
      const { headers } = await accountSession(app, db, { permissions: ['server.read'] });
      const res = await app.inject({ url: '/api/v1/metrics', headers });
      expect(res.statusCode).toBe(200);
      const m = routes.metrics.response.parse(res.json());
      expect(m.process.jobs).toEqual({ queued: 2, running: 1 });
      expect(m.process).toMatchObject({ dbDriver: 'sqlite', hwEncoder: 'h264_nvenc', node: process.version });
      expect(m.process.rss).toBeGreaterThan(0);
      // o teto do heap é o limite do V8, muito acima do heap reservado agora (que vive perto do usado)
      expect(m.process.heapLimit).toBeGreaterThan(m.process.heapTotal);
      expect(m.system.cpu.cores).toBeGreaterThan(0);
      expect(m.system.cpu.usage).toBeGreaterThanOrEqual(0);
      expect(m.system.cpu.usage).toBeLessThanOrEqual(100);
      expect(m.system.memory.used).toBeLessThanOrEqual(m.system.memory.total);
      expect(m.system.disk?.total).toBeGreaterThan(0);
      expect(m.system.disk!.free).toBeLessThanOrEqual(m.system.disk!.total);
      expect(m.system.loadAvg === null).toBe(process.platform === 'win32');
      // a resposta não expõe o caminho da pasta de dados
      expect(res.body).not.toContain(JSON.stringify(os.tmpdir()).slice(1, -1));
    });
  });

  it('pasta de dados que não existe dá disco null, não erro', async () => {
    await withApp(path.join(os.tmpdir(), 'fcine-nao-existe-' + Date.now()), async (app, db) => {
      const { headers } = await accountSession(app, db, { permissions: ['server.read'] });
      const res = await app.inject({ url: '/api/v1/metrics', headers });
      expect(res.statusCode).toBe(200);
      expect(res.json().system.disk).toBeNull();
    });
  });

  it('cpuUsage: fração ocupada entre duas amostras, presa entre 0 e 100', () => {
    expect(cpuUsage({ idle: 0, total: 0 }, { idle: 75, total: 100 })).toBe(25);
    expect(cpuUsage({ idle: 75, total: 100 }, { idle: 75, total: 100 })).toBe(0);
    expect(cpuUsage({ idle: 10, total: 10 }, { idle: 10, total: 20 })).toBe(100);
  });
});
