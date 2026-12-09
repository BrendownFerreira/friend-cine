import type { FastifyInstance } from 'fastify';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createSession } from '../src/auth/sessions.js';
import type { Db } from '../src/db/index.js';
import { accountSession, makeAuthApp, type TestSession } from './auth.helpers.js';

let app: FastifyInstance;
let db: Db;
let dona: TestSession;
beforeEach(async () => {
  ({ app, db } = await makeAuthApp());
  dona = await accountSession(app, db, { username: 'dona', displayName: 'Dona' });
});
afterEach(() => app?.close());

const me = async (cookie: string) => (await app.inject({ url: '/api/v1/auth/me', headers: { cookie } })).json().account;
const sessionIdOf = async (accountId: number) => (await db.session.findFirstOrThrow({ where: { accountId }, orderBy: { id: 'asc' } })).id;

describe('sessões', () => {
  it('lista as abertas de todas as contas, com conta, datas, endereço e navegador; marca a própria; sem token nem hash', async () => {
    const bia = await accountSession(app, db, { username: 'bia', permissions: [] });
    const encerrada = await createSession(db, bia.accountId, { ip: '10.0.0.2', userAgent: 'velho' });
    const vencida = await createSession(db, bia.accountId, { ip: '10.0.0.3', userAgent: 'velho' });
    await db.session.updateMany({ where: { accountId: bia.accountId, userAgent: 'velho' }, data: { revokedAt: new Date() } });
    await db.session.updateMany({ where: { accountId: bia.accountId, ip: '10.0.0.3' }, data: { revokedAt: null, expiresAt: new Date(Date.now() - 1000) } });
    const res = await app.inject({ url: '/api/v1/sessions', headers: dona.headers });
    expect(res.statusCode).toBe(200);
    const items = res.json().items as { account: { username: string }; current: boolean }[];
    expect(items.map((s) => s.account.username).sort()).toEqual(['bia', 'dona']);
    expect(items.find((s) => s.current)).toMatchObject({ account: { id: dona.accountId, username: 'dona', displayName: 'Dona' }, ip: '127.0.0.1', userAgent: 'teste' });
    expect(items.filter((s) => s.current)).toHaveLength(1);
    expect(items[0]).toEqual({
      id: expect.any(Number), account: expect.any(Object), createdAt: expect.any(String), lastSeenAt: expect.any(String), expiresAt: expect.any(String),
      ip: expect.any(String), userAgent: expect.any(String), current: expect.any(Boolean),
    });
    const hashes = (await db.session.findMany({ select: { tokenHash: true } })).map((s) => s.tokenHash);
    for (const s of [...hashes, encerrada.token, vencida.token, dona.cookie.split('=')[1]!, bia.cookie.split('=')[1]!]) expect(res.body).not.toContain(s);
  });

  it('encerrar uma: deixa de valer e grava a atividade; a encerrada e a que não existe dão 404', async () => {
    const bia = await accountSession(app, db, { username: 'bia', permissions: [] });
    const id = await sessionIdOf(bia.accountId);
    const res = await app.inject({ method: 'DELETE', url: `/api/v1/sessions/${id}`, headers: dona.headers });
    expect(res.json()).toEqual({ ok: true });
    expect(res.headers['set-cookie']).toBeUndefined();
    expect(await me(bia.cookie)).toBeNull();
    expect(await db.activity.findMany({ where: { entity: 'session' } })).toMatchObject([{ action: 'logout', entityId: id, actor: 'Dona', summary: 'Sessão de "bia" encerrada' }]);
    expect((await app.inject({ method: 'DELETE', url: `/api/v1/sessions/${id}`, headers: dona.headers })).statusCode).toBe(404);
    expect((await app.inject({ method: 'DELETE', url: '/api/v1/sessions/9999', headers: dona.headers })).statusCode).toBe(404);
  });

  it('encerrar a própria apaga o cookie', async () => {
    const res = await app.inject({ method: 'DELETE', url: `/api/v1/sessions/${await sessionIdOf(dona.accountId)}`, headers: dona.headers });
    expect(res.statusCode).toBe(200);
    expect(String(res.headers['set-cookie'])).toMatch(/^fc_session=; Max-Age=0;/);
    expect(await me(dona.cookie)).toBeNull();
  });

  it('quem só gerencia contas não encerra a sessão de quem tem mais permissões', async () => {
    const gil = await accountSession(app, db, { username: 'gil', permissions: ['accounts.manage'] });
    const res = await app.inject({ method: 'DELETE', url: `/api/v1/sessions/${await sessionIdOf(dona.accountId)}`, headers: gil.headers });
    expect(res.statusCode).toBe(403);
    expect(await me(dona.cookie)).not.toBeNull();
  });
});
