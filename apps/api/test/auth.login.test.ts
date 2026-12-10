import { PERMISSIONS } from '@friend-cine/shared';
import type { FastifyInstance } from 'fastify';
import { afterEach, describe, expect, it } from 'vitest';
import { createLimiter } from '../src/auth/limiter.js';
import { hashToken } from '../src/auth/sessions.js';
import type { Db } from '../src/db/index.js';
import { TEST_PASSWORD, accountSession, makeAuthApp } from './auth.helpers.js';

let app: FastifyInstance;
let db: Db;
afterEach(() => app?.close());

const abrir = async (env: Record<string, string> = {}) => ({ app, db } = await makeAuthApp(env));
const login = (username: string, password: string, extra: { remoteAddress?: string } = {}) =>
  app.inject({ method: 'POST', url: '/api/v1/auth/login', payload: { username, password }, ...extra });
const me = (cookie?: string) => app.inject({ method: 'GET', url: '/api/v1/auth/me', headers: cookie ? { cookie } : {} });
const cookieDe = (res: { headers: Record<string, unknown> }) => String(res.headers['set-cookie']).split(';')[0]!;

/** Nada de senha, token nem hash no texto. */
async function semSegredo(texto: string, ...segredos: string[]) {
  const hashes = (await db.account.findMany({ select: { passwordHash: true } })).map((a) => a.passwordHash);
  const tokens = (await db.session.findMany({ select: { tokenHash: true } })).map((s) => s.tokenHash);
  for (const s of [...segredos, ...hashes, ...tokens]) expect(texto).not.toContain(s);
}

describe('POST /auth/login', () => {
  it('certo: cria a sessão, grava o cookie e a atividade, sem segredo na resposta', async () => {
    await abrir();
    await accountSession(app, db, { username: 'ana' });
    const res = await login(' Ana ', TEST_PASSWORD);
    expect(res.statusCode).toBe(200);
    expect(res.json().account).toMatchObject({ username: 'ana', displayName: 'ana', role: { slug: 'admin' }, mustChangePassword: false });
    expect(res.json().account.permissions).toEqual([...PERMISSIONS]);
    const cookie = String(res.headers['set-cookie']);
    expect(cookie).toMatch(/^fc_session=[\w-]{43}; Max-Age=259\d{4}; Path=\/; HttpOnly; SameSite=Lax$/);
    const token = cookieDe(res).split('=')[1]!;
    expect(await db.session.count({ where: { tokenHash: hashToken(token) } })).toBe(1);
    expect((await db.account.findUniqueOrThrow({ where: { username: 'ana' } })).lastLoginAt).not.toBeNull();
    const atividade = await db.activity.findMany({ where: { entity: 'session' } });
    expect(atividade).toMatchObject([{ action: 'login', actor: 'ana', summary: 'ana entrou', accountId: expect.any(Number) }]);
    await semSegredo(res.body, TEST_PASSWORD, token);
    await semSegredo(JSON.stringify(atividade), TEST_PASSWORD, token);
  });

  it('errado: usuário que não existe, senha errada e conta desligada dão a mesma resposta', async () => {
    await abrir();
    const { accountId } = await accountSession(app, db, { username: 'ana' });
    await accountSession(app, db, { username: 'bia' });
    await db.account.update({ where: { id: accountId }, data: { disabledAt: new Date() } });
    const respostas = [await login('zeca', TEST_PASSWORD), await login('bia', 'errada!!'), await login('ana', TEST_PASSWORD)];
    for (const r of respostas) {
      expect(r.statusCode).toBe(401);
      expect(r.json()).toEqual({ error: { code: 'UNAUTHORIZED', message: 'Usuário ou senha incorretos' } });
      expect(r.headers['set-cookie']).toBeUndefined();
    }
    expect(await db.activity.count()).toBe(0);
  });

  it('limitado: depois de 6 erros o endereço espera, mesmo com a senha certa; outro endereço não é afetado', async () => {
    await abrir();
    await accountSession(app, db, { username: 'ana' });
    await accountSession(app, db, { username: 'bia' });
    for (let i = 0; i < 6; i++) expect((await login('ana', 'errada!!')).statusCode).toBe(401);
    const certo = await login('ana', TEST_PASSWORD);
    expect(certo.statusCode).toBe(429);
    expect(certo.json().error.code).toBe('TOO_MANY_REQUESTS');
    expect(Number(certo.headers['retry-after'])).toBeGreaterThan(0);
    expect((await login('bia', TEST_PASSWORD)).statusCode).toBe(429); // mesmo endereço, outro usuário
    expect((await login('bia', TEST_PASSWORD, { remoteAddress: '10.9.9.9' })).statusCode).toBe(200);
    // a conta atacada espera pouco (no máximo 5 s), de qualquer endereço: segura o palpite sem trancar o dono fora
    const dona = await login('ana', TEST_PASSWORD, { remoteAddress: '10.9.9.9' });
    expect(dona.statusCode).toBe(429);
    expect(Number(dona.headers['retry-after'])).toBeLessThanOrEqual(5);
  });

  it('login por e-mail: maiúsculas e espaços valem; e-mail sem conta e senha errada dão a mesma resposta', async () => {
    await abrir();
    await accountSession(app, db, { username: null, email: 'ana@x.com' });
    const certo = await login(' ANA@x.com ', TEST_PASSWORD);
    expect(certo.statusCode).toBe(200);
    expect(certo.json().account).toMatchObject({ username: null, email: 'ana@x.com' });
    const errada = await login('ana@x.com', 'errada', { remoteAddress: '10.0.3.1' });
    expect(errada.statusCode).toBe(401);
    expect((await login('ninguem@x.com', 'errada', { remoteAddress: '10.0.3.2' })).json()).toEqual(errada.json());
    // com @ e fora do formato de e-mail: nem procura, mesma resposta
    expect((await login('ana@', TEST_PASSWORD, { remoteAddress: '10.0.3.3' })).json()).toEqual(errada.json());
  });

  it('limite por e-mail: seis erros em ana@x.com travam ana@x.com e ANA@X.COM, não bia@x.com', async () => {
    await abrir();
    await accountSession(app, db, { username: null, email: 'ana@x.com' });
    await accountSession(app, db, { username: null, email: 'bia@x.com' });
    // cada tentativa de um remoteAddress diferente (a chave do endereço não entra)
    for (let i = 0; i < 6; i++) expect((await login('ana@x.com', 'errada', { remoteAddress: `10.0.4.${i}` })).statusCode).toBe(401);
    expect((await login('ANA@X.COM', TEST_PASSWORD, { remoteAddress: '10.0.0.99' })).statusCode).toBe(429);
    expect((await login('bia@x.com', 'errada', { remoteAddress: '10.0.0.98' })).statusCode).toBe(401);
    expect((await login('bia@x.com', TEST_PASSWORD, { remoteAddress: '10.0.0.97' })).statusCode).toBe(200);
  });

  it('login por usuário segue valendo para a conta sem e-mail', async () => {
    await abrir();
    await accountSession(app, db, { username: 'caio' });
    await accountSession(app, db, { username: null, email: 'caio@x.com' });
    const res = await login('caio', TEST_PASSWORD);
    expect(res.statusCode).toBe(200);
    expect(res.json().account).toMatchObject({ username: 'caio', email: null });
  });

  it('a espera cresce a cada erro, sem trava fixa, e um acerto zera', () => {
    let agora = 0;
    const l = createLimiter(() => agora);
    for (let i = 0; i < 5; i++) l.fail('k');
    expect(l.waitMs('k')).toBe(0);
    l.fail('k');
    expect(l.waitMs('k')).toBe(1000);
    l.fail('k');
    expect(l.waitMs('k')).toBe(2000);
    // teto de 60 s por endereço: atrás do túnel todos os visitantes podem dividir um endereço, e o dono não fica trancado fora
    for (let i = 0; i < 40; i++) l.fail('k');
    expect(l.waitMs('k')).toBe(60_000);
    agora += 60_000;
    expect(l.waitMs('k', 'outra')).toBe(0);
    l.success('k');
    l.fail('k');
    expect(l.waitMs('k')).toBe(0);
  });
});

describe('GET /auth/me e POST /auth/logout', () => {
  it('me sem sessão é 200 com conta nula; com sessão traz a conta sem segredo', async () => {
    await abrir();
    expect((await me()).json()).toEqual({ account: null, mail: false, publicUrl: null });
    expect((await me('fc_session=inventado')).json()).toEqual({ account: null, mail: false, publicUrl: null });
    const s = await accountSession(app, db, { username: 'ana', permissions: ['activity.read'] });
    const res = await me(s.cookie);
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({
      account: { id: s.accountId, username: 'ana', email: null, displayName: 'ana', role: { id: expect.any(Number), slug: expect.any(String), name: expect.any(String) }, permissions: ['activity.read'], mustChangePassword: false },
      mail: false,
      publicUrl: null,
    });
    await semSegredo(res.body, s.cookie.split('=')[1]!);
  });

  it('me devolve o PUBLIC_URL da configuração, com e sem sessão: o login não relê a conta, então a tela o guarda antes dele', async () => {
    await abrir({ PUBLIC_URL: 'https://cine.exemplo.com' });
    expect((await me()).json()).toEqual({ account: null, mail: false, publicUrl: 'https://cine.exemplo.com' });
    const s = await accountSession(app, db, { username: 'ana', permissions: [] });
    expect((await me(s.cookie)).json().publicUrl).toBe('https://cine.exemplo.com');
  });

  it('logout encerra a sessão, apaga o cookie e registra; sem sessão também responde 204', async () => {
    await abrir();
    const s = await accountSession(app, db, { username: 'ana' });
    const res = await app.inject({ method: 'POST', url: '/api/v1/auth/logout', headers: s.headers });
    expect(res.statusCode).toBe(204);
    expect(res.body).toBe('');
    expect(String(res.headers['set-cookie'])).toMatch(/^fc_session=; Max-Age=0;/);
    expect((await me(s.cookie)).json()).toEqual({ account: null, mail: false, publicUrl: null });
    expect(await db.activity.findMany({ where: { entity: 'session' }, select: { action: true, accountId: true } })).toEqual([{ action: 'logout', accountId: s.accountId }]);
    expect((await app.inject({ method: 'POST', url: '/api/v1/auth/logout' })).statusCode).toBe(204);
  });
});

describe('POST /auth/password', () => {
  const trocar = (headers: Record<string, string>, current: string, next: string) =>
    app.inject({ method: 'POST', url: '/api/v1/auth/password', headers, payload: { current, next } });

  it('troca, desliga a troca pendente e encerra as outras sessões (a atual continua)', async () => {
    await abrir();
    const s = await accountSession(app, db, { username: 'ana', mustChangePassword: true });
    const outra = (await login('ana', TEST_PASSWORD)).headers['set-cookie'];
    const res = await trocar(s.headers, TEST_PASSWORD, 'senha-nova-boa');
    expect(res.statusCode).toBe(200);
    expect(res.json().account).toMatchObject({ username: 'ana', mustChangePassword: false });
    await semSegredo(res.body, TEST_PASSWORD, 'senha-nova-boa');
    expect((await me(s.cookie)).json().account).not.toBeNull();
    expect((await me(String(outra).split(';')[0])).json().account).toBeNull();
    expect((await login('ana', 'senha-nova-boa')).statusCode).toBe(200);
    expect((await login('ana', TEST_PASSWORD)).statusCode).toBe(401);
    const atividade = await db.activity.findMany({ where: { entity: 'account' } });
    expect(atividade).toMatchObject([{ action: 'update', summary: 'ana trocou a senha', accountId: s.accountId }]);
    await semSegredo(JSON.stringify(atividade), TEST_PASSWORD, 'senha-nova-boa');
  });

  it('recusa admin, menos de 8 caracteres, a mesma senha e a atual errada, sem repetir a senha na resposta', async () => {
    await abrir();
    const s = await accountSession(app, db, { username: 'ana' });
    for (const [current, next] of [[TEST_PASSWORD, 'admin'], [TEST_PASSWORD, 'Admin'], [TEST_PASSWORD, 'curta7!'], [TEST_PASSWORD, TEST_PASSWORD], ['atual-errada', 'senha-nova-boa']]) {
      const res = await trocar(s.headers, current!, next!);
      expect(res.statusCode).toBe(400);
      expect(res.json().error.code).toBe('VALIDATION');
      await semSegredo(res.body, TEST_PASSWORD, 'curta7!', 'atual-errada', 'senha-nova-boa');
    }
    expect((await login('ana', TEST_PASSWORD)).statusCode).toBe(200);
  });

  it('rajada simultânea com a senha atual errada: passada a quinta em andamento, recusa antes do scrypt', async () => {
    await abrir();
    const s = await accountSession(app, db, { username: 'ana' });
    const codigos = (await Promise.all(Array.from({ length: 10 }, () => trocar(s.headers, 'atual-errada', 'senha-nova-boa')))).map((r) => r.statusCode);
    expect(codigos.filter((c) => c === 429).length).toBeGreaterThan(0);
    expect(codigos.every((c) => c === 400 || c === 429)).toBe(true);
  });

  it('sem sessão é 401', async () => {
    await abrir();
    const res = await trocar({}, 'qualquer-uma', 'senha-nova-boa');
    expect(res.statusCode).toBe(401);
    expect(res.json().error.code).toBe('UNAUTHORIZED');
  });
});

describe('limite de login: tentativas simultâneas', () => {
  it('a sexta tentativa em andamento da mesma chave é recusada antes de qualquer trabalho', () => {
    const l = createLimiter();
    for (let i = 0; i < 5; i++) expect(l.reserve('ip:1')).toBe(true);
    expect(l.reserve('ip:1')).toBe(false);
    expect(l.reserve('ip:2')).toBe(true);
    l.release('ip:1');
    expect(l.reserve('ip:1')).toBe(true);
  });
});

describe('limite de login: o que um acerto zera', () => {
  it('erros com teto de espera; a conta recomeça depois do silêncio', () => {
    let t = 0;
    const l = createLimiter(() => t);
    for (let i = 0; i < 12; i++) l.fail('user:ana', 5000);
    expect(l.waitMs('user:ana')).toBe(5000);
    l.success('user:ana');
    expect(l.waitMs('user:ana')).toBe(0);
    for (let i = 0; i < 6; i++) l.fail('ip:1');
    expect(l.waitMs('ip:1')).toBe(1000);
    t += 25 * 60 * 60_000;
    l.fail('ip:1');
    expect(l.waitMs('ip:1')).toBe(0); // primeiro erro de uma conta nova
  });
});
