import { ACTOR_HEADER, ApiErrorSchema, encodeActor, IMAGES_PREFIX, MEDIA_PREFIX, UPLOAD_PATH } from '@friend-cine/shared';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { io as connect } from 'socket.io-client';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { afterEach, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { requireActor } from '../src/actor.js';
import { AppError } from '../src/errors.js';
import { buildApp } from '../src/app.js';
import { loadConfig } from '../src/config.js';
import { accountSession } from './auth.helpers.js';
import { testDb } from './db.helpers.js';
import { attachSocket } from '../src/socket.js';

const fixtureWeb = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixture-web');
const make = async (webDir: string | undefined = fixtureWeb) => {
  const db = await testDb();
  const app = await buildApp({
    config: loadConfig({ DATA_DIR: 'x', LOG_LEVEL: 'silent' }),
    db,
    webDir,
  });
  app.addHook('onClose', async () => {
    await db.$disconnect();
  });
  app.withTypeProvider<ZodTypeProvider>().post('/api/v1/_teste', { config: { open: true }, schema: { body: z.object({ n: z.number() }) } }, async (r) => r.body);
  app.get('/api/v1/_ator', async (r) => ({ actor: requireActor(r) }));
  app.get('/api/v1/_conflito', async () => {
    throw new AppError('CONFLICT', 'Já existe', 409, { campo: 'nome' });
  });
  app.get('/api/v1/_quebra', async () => {
    throw new Error('segredo interno');
  });
  return app;
};

let open: Awaited<ReturnType<typeof make>> | undefined;
afterEach(async () => {
  await open?.close();
  open = undefined;
});

describe('app', () => {
  it('health, 404 JSON e SPA', async () => {
    const app = (open = await make());
    expect((await app.inject('/api/v1/health')).json()).toMatchObject({ status: 'ok' });
    const nf = await app.inject('/api/v1/nao-existe');
    expect(nf.statusCode).toBe(404);
    expect(nf.json()).toEqual({ error: { code: 'NOT_FOUND', message: expect.any(String) } });
    expect((await app.inject('/media/x.m4s')).statusCode).toBe(404);
    const spa = await app.inject('/titulo/42');
    expect(spa.statusCode).toBe(200);
    expect(spa.headers['content-type']).toContain('text/html');
  });

  it('política de conteúdo: libera só o quadro do YouTube sem cookies, na página e na API', async () => {
    const app = (open = await make());
    for (const url of ['/titulo/42', '/api/v1/health', '/api/v1/nao-existe']) {
      expect((await app.inject(url)).headers['content-security-policy'], url).toBe('frame-src https://www.youtube-nocookie.com');
    }
  });

  it('health: mostra o driver e nenhuma credencial', async () => {
    const db = await testDb();
    const config = loadConfig({
      DATA_DIR: 'x', LOG_LEVEL: 'silent', DB_DRIVER: 'sqlite', DB_HOST: 'host-secreto', DB_USER: 'usuario-secreto',
      DB_PASSWORD: 'senha-secreta', DB_NAME: 'banco-secreto',
    });
    const app = await buildApp({ config, db });
    try {
      const res = await app.inject('/api/v1/health');
      expect(res.json()).toMatchObject({ status: 'ok', dbDriver: 'sqlite' });
      for (const v of ['host-secreto', 'usuario-secreto', 'senha-secreta', 'banco-secreto', config.DB_FILE]) expect(res.body).not.toContain(v);
    } finally {
      await app.close();
      await db.$disconnect();
    }
  });

  it('sem webDir, rota desconhecida dá 404 JSON', async () => {
    const app = (open = await make(null as never));
    expect((await app.inject('/titulo/42')).statusCode).toBe(404);
  });

  it('não serve nada fora do webDir', async () => {
    const app = (open = await make());
    for (const url of ['/../segredo.txt', '/%2e%2e/segredo.txt', '/..%2fsegredo.txt', '/%2e%2e%2fsegredo.txt']) {
      const r = await app.inject(url);
      expect(r.body).not.toContain('SEGREDO');
    }
  });

  it('erros no formato único', async () => {
    const app = (open = await make());
    const bad = await app.inject({ method: 'POST', url: '/api/v1/_teste', payload: { n: 'x' } });
    expect(bad.statusCode).toBe(400);
    expect(ApiErrorSchema.parse(bad.json()).error.code).toBe('VALIDATION');
    const ok = await app.inject({ method: 'POST', url: '/api/v1/_teste', payload: { n: 1 } });
    expect(ok.json()).toEqual({ n: 1 });
    const boom = await app.inject('/api/v1/_quebra');
    expect(boom.statusCode).toBe(500);
    expect(boom.json()).toEqual({ error: { code: 'INTERNAL', message: 'Erro interno' } });
  });

  it('caminhos do backend (e só eles) respondem 404 JSON; o resto é o SPA', async () => {
    const app = (open = await make());
    for (const url of ['/images/x.jpg', '/uploads/x', '/uploads', '/socket.io/x', '/api', '/api?x=1', `${MEDIA_PREFIX}/a`, `${IMAGES_PREFIX}`, UPLOAD_PATH]) {
      const r = await app.inject(url);
      expect(r.statusCode, url).toBe(404);
      expect(r.json(), url).toEqual({ error: { code: 'NOT_FOUND', message: expect.any(String) } });
    }
    for (const url of ['/apiario', '/mediateca', '/imagens', '/uploadsx', '/socket.iox']) {
      const r = await app.inject(url);
      expect(r.statusCode, url).toBe(200);
      expect(r.headers['content-type'], url).toContain('text/html');
    }
  });

  it('requireActor: apelido codificado volta igual; ausente ou inválido dá 400 no formato único', async () => {
    const app = (open = await make());
    const ok = await app.inject({ url: '/api/v1/_ator', headers: { [ACTOR_HEADER]: encodeActor('João 🎬') } });
    expect(ok.json()).toEqual({ actor: 'João 🎬' });
    for (const headers of [{}, { [ACTOR_HEADER]: '' }, { [ACTOR_HEADER]: '%E0%A4%A' }, { [ACTOR_HEADER]: encodeActor('x'.repeat(33)) }]) {
      const r = await app.inject({ url: '/api/v1/_ator', headers });
      expect(r.statusCode).toBe(400);
      expect(r.json()).toEqual({ error: { code: 'VALIDATION', message: 'Informe seu apelido' } });
    }
  });

  it('AppError vira o status e o formato único, com details', async () => {
    const app = (open = await make());
    const r = await app.inject('/api/v1/_conflito');
    expect(r.statusCode).toBe(409);
    expect(r.json()).toEqual({ error: { code: 'CONFLICT', message: 'Já existe', details: { campo: 'nome' } } });
  });

  it('4xx do Fastify e do static mapeiam para o código certo', async () => {
    const app = (open = await make());
    const unsupported = await app.inject({ method: 'POST', url: '/api/v1/_teste', headers: { 'content-type': 'application/xml' }, payload: 'x' });
    expect(unsupported.statusCode).toBe(415);
    expect(unsupported.json().error.code).toBe('UNSUPPORTED_MEDIA');
    const big = await app.inject({ method: 'POST', url: '/api/v1/_teste', payload: { n: 1, lixo: 'x'.repeat(2 * 1024 * 1024) } });
    expect(big.statusCode).toBe(413);
    expect(big.json().error.code).toBe('PAYLOAD_TOO_LARGE');
    // o static responde 403 a caminho com byte nulo
    const forbidden = await app.inject('/%00');
    expect(forbidden.statusCode).toBe(403);
    expect(forbidden.json().error.code).toBe('FORBIDDEN');
    const bad = await app.inject({ method: 'POST', url: '/api/v1/_teste', headers: { 'content-type': 'application/json' }, payload: '{x' });
    expect(bad.statusCode).toBe(400);
    expect(bad.json().error.code).toBe('VALIDATION');
  });

  it('OpenAPI em /api/docs: só com sessão e server.read', async () => {
    const app = (open = await make());
    for (const url of ['/api/docs', '/api/docs/json', '/api/docs/yaml', '/api/docs/static/index.html'])
      expect((await app.inject(url)).statusCode, url).toBe(401);
    const semPermissao = await accountSession(app, app.db, { permissions: ['activity.read'] });
    expect((await app.inject({ url: '/api/docs/json', headers: semPermissao.headers })).statusCode).toBe(403);
    const leitor = await accountSession(app, app.db, { permissions: ['server.read'] });
    expect((await app.inject({ url: '/api/docs/json', headers: leitor.headers })).statusCode).toBe(200);
  });

  it('socket.io conecta em /rooms', async () => {
    const app = (open = await make());
    await app.ready();
    attachSocket(app.server, app);
    await app.listen({ port: 0, host: '127.0.0.1' });
    const { port } = app.server.address() as AddressInfo;
    const client = connect(`http://127.0.0.1:${port}/rooms`, { transports: ['websocket'] });
    await new Promise<void>((res, rej) => {
      client.on('connect', res);
      client.on('connect_error', rej);
    });
    expect(client.connected).toBe(true);
    client.disconnect();
  });
});
