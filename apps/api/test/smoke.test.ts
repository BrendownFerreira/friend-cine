import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { loadConfig } from '../src/config.js';
import { testDb } from './db.helpers.js';

const webDir = fileURLToPath(new URL('../../web/build', import.meta.url));

// prova da porta única: o SPA real e a API respondem pelo mesmo servidor
describe.skipIf(!existsSync(path.join(webDir, 'index.html')))('porta única (apps/web/build real)', () => {
  it('serve o SPA em / e em rotas desconhecidas, e a API em /api/v1/health', async () => {
    const db = await testDb();
    const app = await buildApp({ config: loadConfig({ DATA_DIR: 'x', LOG_LEVEL: 'silent' }), db, webDir });
    try {
      for (const url of ['/', '/qualquer/rota']) {
        const res = await app.inject({ url });
        expect(res.headers['content-type']).toContain('text/html');
        expect(res.body).toContain('Friend Cine');
      }
      const health = await app.inject({ url: '/api/v1/health' });
      expect(health.json()).toMatchObject({ status: 'ok' });
    } finally {
      await app.close();
      await db.$disconnect();
    }
  });
});
