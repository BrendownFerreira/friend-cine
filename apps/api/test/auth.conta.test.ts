import type { FastifyInstance } from 'fastify';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createSession } from '../src/auth/sessions.js';
import type { Db } from '../src/db/index.js';
import { accountSession, makeAuthApp, type TestSession } from './auth.helpers.js';

let app: FastifyInstance;
let db: Db;
let ana: TestSession;
beforeEach(async () => {
  ({ app, db } = await makeAuthApp());
  ana = await accountSession(app, db, { username: null, email: 'ana@x.com', displayName: 'Ana', permissions: [] });
});
afterEach(() => app?.close());

const patch = (s: TestSession, payload: unknown) => app.inject({ method: 'PATCH', url: '/api/v1/auth/profile', headers: s.headers, payload: payload as object });
const lista = (s: TestSession) => app.inject({ url: '/api/v1/auth/sessions', headers: s.headers });
const encerrar = (s: TestSession, id: number) => app.inject({ method: 'DELETE', url: `/api/v1/auth/sessions/${id}`, headers: s.headers });
const sessionIdOf = async (accountId: number) => (await db.session.findFirstOrThrow({ where: { accountId }, orderBy: { id: 'asc' } })).id;

describe('a própria conta', () => {
  it('trocar o nome de exibição: responde a conta nova e grava a atividade', async () => {
    const res = await patch(ana, { displayName: ' Ana Lúcia ' });
    expect(res.statusCode).toBe(200);
    expect(res.json().account).toMatchObject({ id: ana.accountId, email: 'ana@x.com', displayName: 'Ana Lúcia' });
    expect((await db.account.findUniqueOrThrow({ where: { id: ana.accountId } })).displayName).toBe('Ana Lúcia');
    expect(await db.activity.findMany({ where: { entity: 'account' } })).toMatchObject([
      { action: 'update', entityId: ana.accountId, actor: 'Ana', accountId: ana.accountId, summary: 'Conta "ana@x.com" editada' },
    ]);
  });

  it('nome vazio ou com mais de 32 caracteres é 400 e nada muda', async () => {
    for (const displayName of ['   ', 'x'.repeat(33)]) expect((await patch(ana, { displayName })).statusCode, displayName).toBe(400);
    expect((await db.account.findUniqueOrThrow({ where: { id: ana.accountId } })).displayName).toBe('Ana');
  });

  it('listar as próprias sessões: só as abertas da conta, sem token nem hash, com a atual marcada', async () => {
    const bia = await accountSession(app, db, { username: 'bia', permissions: [] });
    const outra = await createSession(db, ana.accountId, { ip: '10.0.0.2', userAgent: 'outro' });
    const encerrada = await createSession(db, ana.accountId, { ip: '10.0.0.3', userAgent: 'velho' });
    await db.session.updateMany({ where: { accountId: ana.accountId, userAgent: 'velho' }, data: { revokedAt: new Date() } });
    const res = await lista(ana);
    expect(res.statusCode).toBe(200);
    const items = res.json().items as { id: number; current: boolean; userAgent: string; account?: unknown }[];
    expect(items.map((s) => s.userAgent)).toHaveLength(2);
    expect(items.filter((s) => s.current)).toMatchObject([{ userAgent: 'teste' }]);
    expect(items[0]).not.toHaveProperty('account');
    expect(items.map((s) => s.id)).not.toContain(await sessionIdOf(bia.accountId));
    const hashes = (await db.session.findMany({ select: { tokenHash: true } })).map((s) => s.tokenHash);
    for (const s of [...hashes, outra.token, encerrada.token, ana.cookie.split('=')[1]!]) expect(res.body).not.toContain(s);
  });

  it('a mais recente vem primeiro', async () => {
    await createSession(db, ana.accountId, { ip: '10.0.0.2', userAgent: 'depois' });
    await db.session.updateMany({ where: { userAgent: 'teste' }, data: { lastSeenAt: new Date(Date.now() - 60_000) } });
    expect(((await lista(ana)).json().items as { userAgent: string }[]).map((s) => s.userAgent)).toEqual(['depois', 'teste']);
  });

  it('encerrar outra sessão própria deixa de valer; a atual é 409; a de outra conta e a que não existe são 404', async () => {
    const outra = await createSession(db, ana.accountId, { ip: '10.0.0.2', userAgent: 'outro' });
    const outraId = (await db.session.findFirstOrThrow({ where: { userAgent: 'outro' } })).id;
    const bia = await accountSession(app, db, { username: 'bia', permissions: [] });
    expect((await encerrar(ana, outraId)).json()).toEqual({ ok: true });
    expect((await app.inject({ url: '/api/v1/auth/me', headers: { cookie: `fc_session=${outra.token}` } })).json().account).toBeNull();
    expect((await encerrar(ana, outraId)).statusCode).toBe(404);
    const atual = await sessionIdOf(ana.accountId);
    const conflito = await encerrar(ana, atual);
    expect(conflito.statusCode).toBe(409);
    expect(conflito.json().error.message).toBe('Para esta sessão, use "Sair"');
    const dela = await encerrar(ana, await sessionIdOf(bia.accountId));
    expect(dela.statusCode).toBe(404);
    expect(dela.json().error.message).toBe('Sessão não encontrada');
    expect((await encerrar(ana, 9999)).statusCode).toBe(404);
    expect((await app.inject({ url: '/api/v1/auth/me', headers: bia.headers })).json().account).not.toBeNull();
  });

  it('sem sessão, as três rotas são 401', async () => {
    expect((await app.inject({ method: 'PATCH', url: '/api/v1/auth/profile', payload: { displayName: 'X' } })).statusCode).toBe(401);
    expect((await app.inject({ url: '/api/v1/auth/sessions' })).statusCode).toBe(401);
    expect((await app.inject({ method: 'DELETE', url: '/api/v1/auth/sessions/1' })).statusCode).toBe(401);
  });

  it('troca de senha pendente barra as três rotas (403)', async () => {
    const p = await accountSession(app, db, { username: 'pendente', permissions: [], mustChangePassword: true });
    expect((await patch(p, { displayName: 'X' })).statusCode).toBe(403);
    expect((await lista(p)).statusCode).toBe(403);
    expect((await encerrar(p, 1)).statusCode).toBe(403);
  });
});
