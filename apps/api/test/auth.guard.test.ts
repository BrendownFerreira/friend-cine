import type { FastifyInstance } from 'fastify';
import { afterEach, describe, expect, it } from 'vitest';
import { actorOf, requirePermission, requireSession } from '../src/auth/guard.js';
import type { Db } from '../src/db/index.js';
import { TEST_PASSWORD, accountSession, adminSession, makeAuthApp } from './auth.helpers.js';

let app: FastifyInstance;
let db: Db;
afterEach(() => app?.close());

/** App com rotas de teste: uma de escrita guardada, uma leitura guardada, uma pública, uma leitura e uma escrita sem declaração e uma que diz quem fez. */
async function abrir(env: Record<string, string> = {}) {
  ({ app, db } = await makeAuthApp(env));
  app.post('/api/v1/teste/guardada', { config: { permission: 'catalog.write' } }, () => ({ ok: true }));
  app.get('/api/v1/teste/leitura', { config: { permission: 'activity.read' } }, () => ({ ok: true }));
  app.post('/api/v1/teste/publica', { config: { public: true } }, () => ({ ok: true }));
  app.get('/api/v1/teste/livre', () => ({ ok: true }));
  app.post('/api/v1/teste/solta', () => ({ ok: true }));
  app.post('/api/v1/teste/autor', (req) => actorOf(req));
}

const post = (url: string, headers: Record<string, string> = {}) => app.inject({ method: 'POST', url, headers });
const me = (cookie: string) => app.inject({ method: 'GET', url: '/api/v1/auth/me', headers: { cookie } });

describe('guarda', () => {
  it('sem sessão é 401; sem a permissão é 403; com ela passa', async () => {
    await abrir();
    const sem = await post('/api/v1/teste/guardada');
    expect(sem.statusCode).toBe(401);
    expect(sem.json().error.code).toBe('UNAUTHORIZED');
    const leitor = await accountSession(app, db, { permissions: ['activity.read'] });
    expect((await post('/api/v1/teste/guardada', leitor.headers)).json().error.code).toBe('FORBIDDEN');
    expect((await app.inject({ method: 'GET', url: '/api/v1/teste/leitura', headers: leitor.headers })).statusCode).toBe(200);
    const admin = await adminSession(app, db);
    expect((await post('/api/v1/teste/guardada', admin.headers)).statusCode).toBe(200);
  });

  it('rota sem declaração pede sessão, na leitura e na escrita', async () => {
    await abrir();
    for (const [method, url] of [['GET', '/api/v1/teste/livre'], ['HEAD', '/api/v1/teste/livre'], ['POST', '/api/v1/teste/solta']] as const)
      expect((await app.inject({ method, url })).statusCode, `${method} ${url}`).toBe(401);
    expect((await post('/api/v1/teste/solta')).json().error).toEqual({ code: 'UNAUTHORIZED', message: 'Entre com a sua conta' });
    const s = await accountSession(app, db, { permissions: [] });
    expect((await app.inject({ method: 'GET', url: '/api/v1/teste/livre', headers: s.headers })).statusCode).toBe(200);
    expect((await post('/api/v1/teste/solta', s.headers)).statusCode).toBe(200);
  });

  it('rota pública não pede sessão; escrita pública com Origin de outro host é 403', async () => {
    await abrir();
    expect((await post('/api/v1/teste/publica')).statusCode).toBe(200);
    expect((await post('/api/v1/teste/publica', { origin: 'https://outro.example' })).statusCode).toBe(403);
  });

  it('sem sessão é 401 antes de ler o corpo: corpo inválido ou grande demais não muda a resposta', async () => {
    await abrir();
    const json = { 'content-type': 'application/json' };
    expect((await app.inject({ method: 'POST', url: '/api/v1/teste/guardada', headers: json, payload: '{quebrado' })).statusCode).toBe(401);
    expect((await app.inject({ method: 'POST', url: '/api/v1/teste/guardada', headers: json, payload: 'x'.repeat(2 * 1024 * 1024) })).statusCode).toBe(401);
    const admin = await adminSession(app, db);
    expect((await app.inject({ method: 'POST', url: '/api/v1/teste/guardada', headers: { ...json, ...admin.headers }, payload: '{quebrado' })).statusCode).toBe(400);
  });

  it('pedido a rota que não existe segue 404, com ou sem sessão', async () => {
    await abrir();
    expect((await post('/api/v1/teste/nao-existe')).statusCode).toBe(404);
    expect((await post('/api/v1/teste/nao-existe', { origin: 'https://outro.example' })).statusCode).toBe(404);
  });

  it('troca de senha pendente: só me, password e logout respondem', async () => {
    await abrir();
    const s = await accountSession(app, db, { mustChangePassword: true });
    const guardada = await post('/api/v1/teste/guardada', s.headers);
    expect(guardada.statusCode).toBe(403);
    expect(guardada.json().error.code).toBe('FORBIDDEN');
    const solta = await app.inject({ method: 'GET', url: '/api/v1/teste/livre', headers: s.headers });
    expect(solta.json().error).toEqual({ code: 'FORBIDDEN', message: 'Troque a senha antes de continuar' });
    expect((await me(s.cookie)).json().account.mustChangePassword).toBe(true);
    const troca = await app.inject({ method: 'POST', url: '/api/v1/auth/password', headers: s.headers, payload: { current: TEST_PASSWORD, next: 'senha-nova-boa' } });
    expect(troca.statusCode).toBe(200);
    expect((await post('/api/v1/teste/guardada', s.headers)).statusCode).toBe(200);
    expect((await post('/api/v1/auth/logout', (await accountSession(app, db, { mustChangePassword: true })).headers)).statusCode).toBe(204);
  });

  it('escrita com Origin de outro host é 403; do próprio host ou sem Origin passa; leitura não confere', async () => {
    await abrir();
    const admin = await adminSession(app, db);
    for (const origin of ['https://outro.example', 'null', 'lixo'])
      expect((await post('/api/v1/teste/guardada', { ...admin.headers, origin })).statusCode).toBe(403);
    expect((await post('/api/v1/auth/logout', { ...admin.headers, origin: 'https://outro.example' })).statusCode).toBe(403);
    expect((await post('/api/v1/teste/guardada', { ...admin.headers, host: 'cine.exemplo:4000', origin: 'https://cine.exemplo:4000' })).statusCode).toBe(200);
    expect((await post('/api/v1/teste/guardada', admin.headers)).statusCode).toBe(200);
    const leitor = await accountSession(app, db, { permissions: ['activity.read'] });
    expect((await app.inject({ method: 'GET', url: '/api/v1/teste/leitura', headers: { ...leitor.headers, origin: 'https://outro.example' } })).statusCode).toBe(200);
  });

  it('sessão vencida, encerrada ou de conta desligada não vale', async () => {
    await abrir();
    for (const data of [{ expiresAt: new Date(Date.now() - 1000) }, { revokedAt: new Date() }]) {
      const s = await accountSession(app, db);
      await db.session.updateMany({ where: { accountId: s.accountId }, data });
      expect((await me(s.cookie)).json().account).toBeNull();
      expect((await post('/api/v1/teste/guardada', s.headers)).statusCode).toBe(401);
    }
    const d = await accountSession(app, db);
    await db.account.update({ where: { id: d.accountId }, data: { disabledAt: new Date() } });
    expect((await me(d.cookie)).json().account).toBeNull();
    expect((await post('/api/v1/teste/guardada', d.headers)).statusCode).toBe(401);
  });

  it('o uso renova a sessão e o cookie, no máximo a cada 5 minutos', async () => {
    await abrir();
    const s = await accountSession(app, db);
    expect((await me(s.cookie)).headers['set-cookie']).toBeUndefined(); // acabou de nascer
    const antes = new Date(Date.now() - 10 * 60_000);
    await db.session.updateMany({ where: { accountId: s.accountId }, data: { lastSeenAt: antes, expiresAt: new Date(Date.now() + 60_000) } });
    const res = await me(s.cookie);
    expect(String(res.headers['set-cookie'])).toMatch(new RegExp(`^${s.cookie}; Max-Age=259\\d{4}; Path=/; HttpOnly; SameSite=Lax$`));
    const sessao = await db.session.findFirstOrThrow({ where: { accountId: s.accountId } });
    expect(sessao.lastSeenAt.getTime()).toBeGreaterThan(antes.getTime());
    expect(sessao.expiresAt.getTime()).toBeGreaterThan(Date.now() + 29 * 24 * 60 * 60_000);
  });
});

describe('cookie Secure pelo X-Forwarded-Proto', () => {
  const entrar = async (remoteAddress: string, proto?: string) => {
    await accountSession(app, db, { username: 'ana' }).catch(() => undefined);
    const res = await app.inject({
      method: 'POST', url: '/api/v1/auth/login', remoteAddress, headers: proto ? { 'x-forwarded-proto': proto } : {},
      payload: { username: 'ana', password: TEST_PASSWORD },
    });
    expect(res.statusCode).toBe(200);
    return String(res.headers['set-cookie']);
  };

  it('com TRUST_CF_CONNECTING_IP, https vindo do túnel (par local) liga o Secure; de par público ou sem o cabeçalho, não', async () => {
    await abrir({ TRUST_CF_CONNECTING_IP: 'true' });
    expect(await entrar('127.0.0.1', 'https')).toMatch(/; Secure$/);
    expect(await entrar('192.168.0.10', 'https,http')).toMatch(/; Secure$/);
    expect(await entrar('203.0.113.5', 'https')).not.toContain('Secure');
    expect(await entrar('127.0.0.1')).not.toContain('Secure');
    expect(await entrar('127.0.0.1', 'http')).not.toContain('Secure');
  });

  it('sem TRUST_CF_CONNECTING_IP o cabeçalho é ignorado', async () => {
    await abrir();
    expect(await entrar('127.0.0.1', 'https')).not.toContain('Secure');
  });
});

describe('actorOf e requirePermission', () => {
  it('actorOf: quem fez é sempre a conta da sessão', async () => {
    await abrir();
    const s = await accountSession(app, db, { username: 'ana', displayName: 'Ana Maria' });
    expect((await post('/api/v1/teste/autor', s.headers)).json()).toEqual({ name: 'Ana Maria', accountId: s.accountId });
    // o cabeçalho do apelido não muda nada: com sessão vale a conta, sem ela é 401
    expect((await post('/api/v1/teste/autor', { ...s.headers, 'x-actor': 'Z%C3%A9' })).json()).toEqual({ name: 'Ana Maria', accountId: s.accountId });
    expect((await post('/api/v1/teste/autor', { 'x-actor': 'Z%C3%A9' })).statusCode).toBe(401);
  });

  it('requirePermission fora de rota: 401 sem conta, 403 com troca pendente ou sem a permissão', () => {
    const conta = { id: 1, username: 'a', email: null, displayName: 'a', role: { id: 1, slug: 'x', name: 'x' }, sessionId: 1, renewedUntil: null };
    expect(() => requirePermission({ account: null }, 'queue.manage')).toThrow(expect.objectContaining({ status: 401 }));
    expect(() => requirePermission({ account: { ...conta, permissions: ['queue.manage'], mustChangePassword: true } }, 'queue.manage')).toThrow(expect.objectContaining({ status: 403 }));
    expect(() => requirePermission({ account: { ...conta, permissions: [], mustChangePassword: false } }, 'queue.manage')).toThrow(expect.objectContaining({ status: 403 }));
    expect(requirePermission({ account: { ...conta, permissions: ['queue.manage'], mustChangePassword: false } }, 'queue.manage').id).toBe(1);
    expect(() => requireSession({ account: null })).toThrow(expect.objectContaining({ status: 401, code: 'UNAUTHORIZED' }));
    expect(() => requireSession({ account: { ...conta, permissions: [], mustChangePassword: true } })).toThrow(expect.objectContaining({ status: 403, code: 'FORBIDDEN' }));
    expect(requireSession({ account: { ...conta, permissions: [], mustChangePassword: false } }).id).toBe(1);
  });
});
