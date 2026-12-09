import { INVITE_INVALID, PERMISSIONS } from '@friend-cine/shared';
import type { FastifyInstance } from 'fastify';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Db } from '../src/db/index.js';
import { accountSession, makeAuthApp, type TestSession } from './auth.helpers.js';

let app: FastifyInstance;
let db: Db;
let admin: TestSession;
let userRoleId: number;
let ip = 0;
beforeEach(async () => {
  ({ app, db } = await makeAuthApp());
  admin = await accountSession(app, db, { username: 'dona', displayName: 'Dona' });
  const now = new Date();
  userRoleId = (await db.role.upsert({ where: { slug: 'user' }, create: { slug: 'user', name: 'Usuário', system: true, createdAt: now, updatedAt: now }, update: {} })).id;
});
afterEach(() => app?.close());

const convidar = (s: TestSession, payload: { email: string; roleId?: number }) =>
  app.inject({ method: 'POST', url: '/api/v1/invites', headers: s.headers, payload });
// cada conferência de um endereço próprio: o limite de tentativas não entra nestes casos
const conferir = async (token: string) => {
  const r = await app.inject({ method: 'POST', url: '/api/v1/auth/invite/check', payload: { token }, remoteAddress: `10.0.1.${++ip}` });
  return { status: r.statusCode, body: r.json() as unknown };
};
const invalido = { status: 404, body: { error: { code: 'NOT_FOUND', message: INVITE_INVALID } } };
const listar = async (s: TestSession = admin) =>
  (await app.inject({ url: '/api/v1/invites', headers: s.headers })).json().items as { id: number; email: string; state: string; role: { slug: string } | null }[];
const novoCargo = async (slug: string, permissions: readonly string[]) => {
  const now = new Date();
  return (await db.role.create({ data: { slug, name: slug, createdAt: now, updatedAt: now, permissions: { create: permissions.map((permission) => ({ permission })) } } })).id;
};

describe('convites', () => {
  it('criar convite: devolve o token uma vez; a lista traz o pendente sem token nem hash; a atividade tem o e-mail e não o token', async () => {
    const res = await convidar(admin, { email: 'ana@x.com' });
    expect(res.statusCode).toBe(200);
    const { invite, token } = res.json();
    expect(invite).toMatchObject({ email: 'ana@x.com', state: 'pending', role: { slug: 'user' }, invitedBy: 'Dona', usedAt: null, revokedAt: null });
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    const lista = await app.inject({ url: '/api/v1/invites', headers: admin.headers });
    expect(lista.json().items).toEqual([invite]);
    const hash = (await db.accountToken.findFirstOrThrow()).tokenHash;
    for (const s of [token, hash]) expect(lista.body).not.toContain(s);
    const linhas = await db.activity.findMany({ where: { entity: 'invite' } });
    expect(linhas).toMatchObject([{ action: 'create', entityId: invite.id, accountId: admin.accountId, summary: 'Convite para "ana@x.com" criado (Usuário)' }]);
    const atividade = JSON.stringify(linhas);
    for (const s of [token, hash]) expect(atividade).not.toContain(s);
  });

  it('e-mail normalizado: " Ana@X.com " vira ana@x.com; e-mail que já tem conta é 409', async () => {
    expect((await convidar(admin, { email: ' Ana@X.com ' })).json().invite.email).toBe('ana@x.com');
    await accountSession(app, db, { username: null, email: 'bia@x.com' });
    const res = await convidar(admin, { email: 'BIA@x.com' });
    expect(res.statusCode).toBe(409);
    expect(res.json().error.message).toBe('Já existe uma conta com esse e-mail');
    expect((await convidar(admin, { email: 'não é e-mail' })).statusCode).toBe(400);
  });

  it('convite novo para e-mail com convite pendente revoga o anterior; o link antigo passa a dar a resposta de inválido', async () => {
    const antigo = (await convidar(admin, { email: 'ana@x.com' })).json().token;
    const novo = (await convidar(admin, { email: 'ana@x.com' })).json().token;
    expect(await conferir(antigo)).toEqual(invalido);
    expect(await conferir(novo)).toEqual({ status: 200, body: { email: 'ana@x.com' } });
    expect((await listar()).map((i) => i.state)).toEqual(['pending', 'revoked']);
  });

  it('revogar: vira revogado e o link dá a resposta de inválido; o que não está pendente é 409; o que não existe, 404', async () => {
    const { invite, token } = (await convidar(admin, { email: 'ana@x.com' })).json();
    const revogar = (id: number) => app.inject({ method: 'DELETE', url: `/api/v1/invites/${id}`, headers: admin.headers });
    expect((await revogar(invite.id)).json()).toEqual({ ok: true });
    expect((await listar())[0]).toMatchObject({ state: 'revoked' });
    expect(await conferir(token)).toEqual(invalido);
    const deNovo = await revogar(invite.id);
    expect(deNovo.statusCode).toBe(409);
    expect(deNovo.json().error.message).toBe('Este convite não está pendente');
    expect((await revogar(9999)).statusCode).toBe(404);
    const atividade = await db.activity.findMany({ where: { entity: 'invite', action: 'cancel' } });
    expect(atividade).toMatchObject([{ summary: 'Convite para "ana@x.com" revogado', accountId: admin.accountId }]);
  });

  it('gerar de novo: revoga o anterior, cria outro com o mesmo e-mail e cargo e devolve o token novo; convite usado é 409', async () => {
    const curadoria = await novoCargo('curadoria', ['catalog.write']);
    const { invite, token } = (await convidar(admin, { email: 'ana@x.com', roleId: curadoria })).json();
    const renovar = (id: number) => app.inject({ method: 'POST', url: `/api/v1/invites/${id}/renew`, headers: admin.headers });
    const res = await renovar(invite.id);
    expect(res.statusCode).toBe(200);
    const novo = res.json();
    expect(novo.invite).toMatchObject({ email: 'ana@x.com', role: { id: curadoria }, state: 'pending' });
    expect(novo.invite.id).not.toBe(invite.id);
    expect(novo.token).not.toBe(token);
    expect(await conferir(token)).toEqual(invalido);
    expect(await conferir(novo.token)).toEqual({ status: 200, body: { email: 'ana@x.com' } });
    expect(await db.activity.findMany({ where: { entity: 'invite' }, orderBy: { id: 'asc' }, select: { action: true, summary: true } })).toEqual([
      { action: 'create', summary: 'Convite para "ana@x.com" criado (curadoria)' },
      { action: 'create', summary: 'Convite para "ana@x.com" gerado de novo' },
    ]);
    // o revogado também se gera de novo
    expect((await renovar(invite.id)).statusCode).toBe(200);
    await db.accountToken.updateMany({ where: { revokedAt: null }, data: { usedAt: new Date() } });
    const usado = (await listar()).find((i) => i.state === 'used')!;
    const recusa = await renovar(usado.id);
    expect(recusa.statusCode).toBe(409);
    expect(recusa.json().error.message).toBe('Este convite já foi usado');
    expect((await renovar(9999)).statusCode).toBe(404);
  });

  it('gerar de novo para e-mail que virou conta é 409', async () => {
    const { invite } = (await convidar(admin, { email: 'ana@x.com' })).json();
    await accountSession(app, db, { username: null, email: 'ana@x.com' });
    expect((await app.inject({ method: 'POST', url: `/api/v1/invites/${invite.id}/renew`, headers: admin.headers })).statusCode).toBe(409);
  });

  it('estados na lista: pendente, usado, vencido e revogado, do mais novo para o mais velho', async () => {
    for (const email of ['a@x.com', 'b@x.com', 'c@x.com', 'd@x.com']) await convidar(admin, { email });
    await db.accountToken.updateMany({ where: { email: 'b@x.com' }, data: { usedAt: new Date() } });
    // vencido: expiresAt no passado gravado direto no banco
    await db.accountToken.updateMany({ where: { email: 'c@x.com' }, data: { expiresAt: new Date(Date.now() - 1000) } });
    const d = (await db.accountToken.findFirstOrThrow({ where: { email: 'd@x.com' } })).id;
    await app.inject({ method: 'DELETE', url: `/api/v1/invites/${d}`, headers: admin.headers });
    const lista = await listar();
    expect(lista.map((i) => i.email)).toEqual(['d@x.com', 'c@x.com', 'b@x.com', 'a@x.com']);
    expect(lista.map((i) => i.state)).toEqual(['revoked', 'expired', 'used', 'pending']);
  });

  it('só invites.manage: convida para o Usuário (cargo omitido ou o id dele) e recebe 403 para outro cargo', async () => {
    const curadoriaId = await novoCargo('curadoria', []);
    const s = await accountSession(app, db, { permissions: ['invites.manage'] });
    expect((await convidar(s, { email: 'a@x.com' })).statusCode).toBe(200);
    expect((await convidar(s, { email: 'b@x.com', roleId: userRoleId })).statusCode).toBe(200);
    const recusa = await convidar(s, { email: 'c@x.com', roleId: curadoriaId });
    expect(recusa.statusCode).toBe(403);
    expect(recusa.json().error.message).toBe('Convidar para outro cargo pede também a permissão de contas e cargos');
    // gerar de novo segue a mesma regra: o convite da admin para a curadoria não se gera de novo por quem só convida
    const daAdmin = (await convidar(admin, { email: 'd@x.com', roleId: curadoriaId })).json().invite.id;
    expect((await app.inject({ method: 'POST', url: `/api/v1/invites/${daAdmin}/renew`, headers: s.headers })).statusCode).toBe(403);
    expect((await convidar(s, { email: 'e@x.com', roleId: 9999 })).statusCode).toBe(404);
  });

  it('invites.manage com accounts.manage não convida para cargo com permissão que não tem (403); a admin convida para qualquer cargo', async () => {
    const curadoria = await novoCargo('curadoria', ['catalog.write']);
    const vazio = await novoCargo('vazio', []);
    const s = await accountSession(app, db, { permissions: ['invites.manage', 'accounts.manage'] });
    expect((await convidar(s, { email: 'a@x.com', roleId: vazio })).statusCode).toBe(200);
    const recusa = await convidar(s, { email: 'b@x.com', roleId: curadoria });
    expect(recusa.statusCode).toBe(403);
    expect(recusa.json().error.code).toBe('FORBIDDEN');
    const adminRole = (await db.role.findUniqueOrThrow({ where: { slug: 'admin' } })).id;
    expect((await convidar(s, { email: 'c@x.com', roleId: adminRole })).statusCode).toBe(403);
    for (const roleId of [curadoria, adminRole]) expect((await convidar(admin, { email: `r${roleId}@x.com`, roleId })).statusCode).toBe(200);
  });

  it('sem invites.manage (todas as outras), listar, criar, revogar e gerar de novo são 403', async () => {
    const { invite } = (await convidar(admin, { email: 'ana@x.com' })).json();
    const s = await accountSession(app, db, { permissions: PERMISSIONS.filter((p) => p !== 'invites.manage') });
    const pedidos = [
      app.inject({ url: '/api/v1/invites', headers: s.headers }),
      convidar(s, { email: 'b@x.com' }),
      app.inject({ method: 'DELETE', url: `/api/v1/invites/${invite.id}`, headers: s.headers }),
      app.inject({ method: 'POST', url: `/api/v1/invites/${invite.id}/renew`, headers: s.headers }),
    ];
    for (const r of await Promise.all(pedidos)) {
      expect(r.statusCode).toBe(403);
      expect(r.json().error.code).toBe('FORBIDDEN');
    }
    expect(await db.accountToken.count()).toBe(1);
  });
});
