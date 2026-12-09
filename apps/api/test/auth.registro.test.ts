import { INVITE_INVALID, RESET_INVALID } from '@friend-cine/shared';
import type { FastifyInstance } from 'fastify';
import { afterEach, describe, expect, it } from 'vitest';
import { RESET_TTL_MS, consumeToken, findUsableToken } from '../src/auth/tokens.js';
import type { Db } from '../src/db/index.js';
import { TEST_PASSWORD, accountSession, makeAuthApp, type TestSession } from './auth.helpers.js';

let app: FastifyInstance;
let db: Db;
let admin: TestSession;
let ip = 0;
afterEach(() => app?.close());

async function abrir(env: Record<string, string> = {}, logStream?: { write(msg: string): void }) {
  ({ app, db } = await makeAuthApp(env, { logStream }));
  admin = await accountSession(app, db, { username: 'dona', displayName: 'Dona' });
  const now = new Date();
  await db.role.upsert({ where: { slug: 'user' }, create: { slug: 'user', name: 'Usuário', system: true, createdAt: now, updatedAt: now }, update: {} });
}

type Extra = { remoteAddress?: string; headers?: Record<string, string> };
// sem remoteAddress, cada pedido vem de um endereço próprio: o limite de tentativas só entra no teste dele
const enviar = (url: string, payload: object, extra: Extra = {}) =>
  app.inject({ method: 'POST', url: `/api/v1${url}`, payload, remoteAddress: extra.remoteAddress ?? `10.0.2.${++ip}`, headers: extra.headers ?? {} });
const resposta = async (p: ReturnType<typeof enviar>) => {
  const r = await p;
  return { status: r.statusCode, body: r.json() as unknown };
};
const convidar = async (email = 'ana@x.com', s = admin, roleId?: number) =>
  (await app.inject({ method: 'POST', url: '/api/v1/invites', headers: s.headers, payload: { email, roleId } })).json().token as string;
const conferir = (token: string, extra?: Extra) => resposta(enviar('/auth/invite/check', { token }, extra));
const registrar = (token: string, password: string, extra?: Extra) => resposta(enviar('/auth/register', { token, password }, extra));
const gerarLink = (id: number, s = admin) => app.inject({ method: 'POST', url: `/api/v1/accounts/${id}/reset-link`, headers: s.headers });
const conferirLink = (token: string) => resposta(enviar('/auth/reset/check', { token }));
const redefinir = (token: string, password: string) => resposta(enviar('/auth/reset', { token, password }));
const login = (username: string, password: string) => enviar('/auth/login', { username, password });
const invalido = { status: 404, body: { error: { code: 'NOT_FOUND', message: INVITE_INVALID } } };
const linkInvalido = { status: 404, body: { error: { code: 'NOT_FOUND', message: RESET_INVALID } } };
const novoCargo = async (slug: string, permissions: readonly string[]) => {
  const now = new Date();
  return (await db.role.create({ data: { slug, name: slug, createdAt: now, updatedAt: now, permissions: { create: permissions.map((permission) => ({ permission })) } } })).id;
};

describe('registro pelo convite', () => {
  it('conferir convite válido devolve só o e-mail', async () => {
    await abrir();
    expect(await conferir(await convidar())).toEqual({ status: 200, body: { email: 'ana@x.com' } });
  });

  it('token desconhecido, malformado, vencido, usado e revogado dão a mesma resposta', async () => {
    await abrir();
    const desconhecido = 'A'.repeat(43);
    const vencido = await convidar('v@x.com');
    await db.accountToken.updateMany({ where: { email: 'v@x.com' }, data: { expiresAt: new Date(Date.now() - 1000) } });
    const usado = await convidar('u@x.com');
    await db.accountToken.updateMany({ where: { email: 'u@x.com' }, data: { usedAt: new Date() } });
    const revogado = await convidar('r@x.com');
    await convidar('r@x.com'); // o novo revoga o anterior
    for (const t of [desconhecido, 'x', vencido, usado, revogado]) {
      expect(await conferir(t), t).toEqual(invalido);
      expect(await registrar(t, 'senha-boa-123'), t).toEqual(invalido);
    }
    expect(await db.account.count()).toBe(1);
  });

  it('registrar: conta com o e-mail do convite, nome antes do @ cortado em 32, cargo do convite, sem troca pendente; abre a sessão e marca o convite como usado', async () => {
    await abrir();
    const email = `${'n'.repeat(40)}@x.com`;
    const token = await convidar(email);
    const res = await enviar('/auth/register', { token, password: 'senha-boa-123' });
    expect(res.statusCode).toBe(200);
    expect(res.json().account).toMatchObject({ email, username: null, displayName: 'n'.repeat(32), role: { slug: 'user' }, permissions: [], mustChangePassword: false });
    expect(String(res.headers['set-cookie'])).toMatch(/^fc_session=/);
    const cookie = String(res.headers['set-cookie']).split(';')[0]!;
    expect((await app.inject({ url: '/api/v1/auth/me', headers: { cookie } })).json().account).toMatchObject({ email });
    expect((await db.accountToken.findFirstOrThrow()).usedAt).not.toBeNull();
    const conta = await db.account.findUniqueOrThrow({ where: { email } });
    const atividade = await db.activity.findMany({ where: { entity: 'account' } });
    expect(atividade).toMatchObject([{ action: 'create', entityId: conta.id, accountId: conta.id, actor: 'n'.repeat(32), summary: `Conta "${email}" criada pelo convite` }]);
    for (const s of [token, 'senha-boa-123', conta.passwordHash]) expect(JSON.stringify(atividade) + res.body).not.toContain(s);
    // a senha do registro entra pelo login
    expect((await login(email, 'senha-boa-123')).statusCode).toBe(200);
    // o convite vira usado na lista
    expect((await app.inject({ url: '/api/v1/invites', headers: admin.headers })).json().items[0].state).toBe('used');
  });

  it('dois registros simultâneos com o mesmo convite: um 200, o outro a resposta de inválido; uma conta só', async () => {
    await abrir();
    const token = await convidar();
    const [a, b] = await Promise.all([registrar(token, 'senha-boa-123'), registrar(token, 'outra-senha-456')]);
    expect([a.status, b.status].sort()).toEqual([200, 404]);
    expect([a, b].find((r) => r.status === 404)).toEqual(invalido);
    expect(await db.account.count({ where: { email: 'ana@x.com' } })).toBe(1);
  });

  it('consumir o convite: só a primeira atualização muda a linha (o e-mail único é a segunda trava, não a única)', async () => {
    await abrir();
    const token = await convidar();
    const t = (await findUsableToken(db, 'invite', token))!;
    expect(await consumeToken(db, t.id)).toBe(true);
    expect(await consumeToken(db, t.id)).toBe(false);
    expect(await findUsableToken(db, 'invite', token)).toBeNull();
    expect(await findUsableToken(db, 'reset', token)).toBeNull();
  });

  it('e-mail que virou conta no meio do caminho: mesma resposta de inválido e nenhuma conta nova', async () => {
    await abrir();
    const token = await convidar();
    // depois de convidar, outra conta recebe o e-mail direto no banco
    await db.account.update({ where: { id: admin.accountId }, data: { email: 'ana@x.com' } });
    expect(await conferir(token)).toEqual(invalido);
    expect(await registrar(token, 'senha-boa-123')).toEqual(invalido);
    expect(await db.account.count()).toBe(1);
    expect((await db.accountToken.findFirstOrThrow()).usedAt).toBeNull();
  });

  it('reconferência: cargo do convite ganhou permissão que quem convidou não tem → inválido; quem convidou desligado → inválido', async () => {
    await abrir();
    const quemConvida = await accountSession(app, db, { permissions: ['invites.manage', 'accounts.manage', 'catalog.write'] });
    const curadoria = await novoCargo('curadoria', ['catalog.write']);
    const token = await convidar('ana@x.com', quemConvida, curadoria);
    expect(await conferir(token)).toEqual({ status: 200, body: { email: 'ana@x.com' } });
    await db.rolePermission.create({ data: { roleId: curadoria, permission: 'queue.manage' } });
    expect(await registrar(token, 'senha-boa-123')).toEqual(invalido);
    await db.rolePermission.deleteMany({ where: { roleId: curadoria, permission: 'queue.manage' } });
    const outro = await convidar('bia@x.com', quemConvida, curadoria);
    await db.account.update({ where: { id: quemConvida.accountId }, data: { disabledAt: new Date() } });
    expect(await registrar(outro, 'senha-boa-123')).toEqual(invalido);
    expect(await db.account.count({ where: { email: { not: null } } })).toBe(0);
    // religada, o convite volta a valer (a recusa não o consumiu)
    await db.account.update({ where: { id: quemConvida.accountId }, data: { disabledAt: null } });
    expect((await registrar(outro, 'senha-boa-123')).status).toBe(200);
  });

  it('senha curta ou "admin" é 400 VALIDATION e o convite continua pendente', async () => {
    await abrir();
    const token = await convidar();
    for (const senha of ['1234567', 'admin', 'ADMIN']) {
      const r = await registrar(token, senha);
      expect(r.status, senha).toBe(400);
      expect((r.body as { error: { code: string } }).error.code).toBe('VALIDATION');
    }
    expect((await db.accountToken.findFirstOrThrow()).usedAt).toBeNull();
    expect(await conferir(token)).toEqual({ status: 200, body: { email: 'ana@x.com' } });
  });

  it('limite por endereço: depois de 6 tokens errados do mesmo endereço, espera (429) mesmo com o token certo; outro endereço registra', async () => {
    await abrir();
    const token = await convidar();
    for (let i = 0; i < 6; i++) expect((await registrar(`errado-${i}`, 'senha-boa-123', { remoteAddress: '10.9.0.1' })).status).toBe(404);
    const espera = await enviar('/auth/register', { token, password: 'senha-boa-123' }, { remoteAddress: '10.9.0.1' });
    expect(espera.statusCode).toBe(429);
    expect(espera.json().error.code).toBe('TOO_MANY_REQUESTS');
    expect(Number(espera.headers['retry-after'])).toBeGreaterThan(0);
    // as quatro rotas de token dividem a chave do endereço
    expect((await conferir(token, { remoteAddress: '10.9.0.1' })).status).toBe(429);
    expect((await resposta(enviar('/auth/reset/check', { token }, { remoteAddress: '10.9.0.1' }))).status).toBe(429);
    expect((await registrar(token, 'senha-boa-123', { remoteAddress: '10.9.0.2' })).status).toBe(200);
  });

  it('registrar com a sessão de outra conta no cookie: a sessão nova é da conta criada', async () => {
    await abrir();
    const token = await convidar();
    const res = await enviar('/auth/register', { token, password: 'senha-boa-123' }, { headers: admin.headers });
    expect(res.statusCode).toBe(200);
    const cookie = String(res.headers['set-cookie']).split(';')[0]!;
    expect(cookie).not.toBe(admin.cookie);
    expect((await app.inject({ url: '/api/v1/auth/me', headers: { cookie } })).json().account).toMatchObject({ email: 'ana@x.com', username: null });
  });
});

describe('redefinição de senha por link', () => {
  it('gerar link de redefinição: accounts.manage e requireAll; a própria conta é 409; devolve o token e 24 h de validade; atividade sem token', async () => {
    await abrir();
    const bia = await accountSession(app, db, { username: 'bia', permissions: ['catalog.write'] });
    const res = await gerarLink(bia.accountId);
    expect(res.statusCode).toBe(200);
    expect(Object.keys(res.json()).sort()).toEqual(['expiresAt', 'token']);
    expect(res.json().token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(new Date(res.json().expiresAt).getTime() - Date.now()).toBeGreaterThan(RESET_TTL_MS - 60_000);
    expect(new Date(res.json().expiresAt).getTime() - Date.now()).toBeLessThanOrEqual(RESET_TTL_MS);
    const linha = await db.accountToken.findFirstOrThrow();
    expect(linha).toMatchObject({ kind: 'reset', accountId: bia.accountId, createdBy: admin.accountId, email: null });
    const atividade = await db.activity.findMany({ where: { entity: 'account' } });
    expect(atividade).toMatchObject([{ action: 'update', entityId: bia.accountId, summary: 'Link de redefinição gerado para a conta "bia"' }]);
    for (const s of [res.json().token, linha.tokenHash]) expect(JSON.stringify(atividade)).not.toContain(s);
    // sem accounts.manage → 403; conta de cargo com permissão que quem pede não tem → 403; a própria → 409
    const semGestao = await accountSession(app, db, { permissions: ['catalog.write', 'invites.manage'] });
    expect((await gerarLink(bia.accountId, semGestao)).statusCode).toBe(403);
    const gestor = await accountSession(app, db, { permissions: ['accounts.manage'] });
    expect((await gerarLink(bia.accountId, gestor)).statusCode).toBe(403);
    const propria = await gerarLink(admin.accountId);
    expect(propria.statusCode).toBe(409);
    expect(propria.json().error.message).toBe('Para a sua conta, use "Trocar senha"');
    expect((await gerarLink(9999)).statusCode).toBe(404);
    // gerar outro revoga o anterior
    await gerarLink(bia.accountId);
    expect(await conferirLink(res.json().token)).toEqual(linkInvalido);
  });

  it('usar o link: troca a senha, desliga a troca pendente, encerra todas as sessões da conta e consome o link', async () => {
    await abrir();
    const bia = await accountSession(app, db, { username: 'bia', permissions: [], mustChangePassword: true });
    const { token } = (await gerarLink(bia.accountId)).json();
    expect(await redefinir(token, 'senha-nova-123')).toEqual({ status: 200, body: { ok: true } });
    expect(await db.session.count({ where: { accountId: bia.accountId, revokedAt: null } })).toBe(0);
    const entrou = await login('bia', 'senha-nova-123');
    expect(entrou.statusCode).toBe(200);
    expect(entrou.json().account.mustChangePassword).toBe(false);
    expect((await login('bia', TEST_PASSWORD)).statusCode).toBe(401);
    expect(await redefinir(token, 'outra-senha-456')).toEqual(linkInvalido);
    const atividade = await db.activity.findMany({ where: { entity: 'account', accountId: bia.accountId } });
    expect(atividade).toMatchObject([{ action: 'update', summary: 'Senha da conta "bia" redefinida pelo link' }]);
    for (const s of [token, 'senha-nova-123']) expect(JSON.stringify(atividade)).not.toContain(s);
    expect((await redefinir('x', '1234567')).status).toBe(400);
  });

  it('link vencido, revogado (gerou outro) ou de conta desligada dão a mesma resposta de inválido', async () => {
    await abrir();
    const bia = await accountSession(app, db, { username: 'bia', permissions: [] });
    const vencido = (await gerarLink(bia.accountId)).json().token;
    await db.accountToken.updateMany({ data: { expiresAt: new Date(Date.now() - 1000) } });
    const revogado = (await gerarLink(bia.accountId)).json().token;
    const valido = (await gerarLink(bia.accountId)).json().token;
    for (const t of [vencido, revogado, 'A'.repeat(43)]) {
      expect(await conferirLink(t), t).toEqual(linkInvalido);
      expect(await redefinir(t, 'senha-nova-123'), t).toEqual(linkInvalido);
    }
    await db.account.update({ where: { id: bia.accountId }, data: { disabledAt: new Date() } });
    expect(await conferirLink(valido)).toEqual(linkInvalido);
    expect(await redefinir(valido, 'senha-nova-123')).toEqual(linkInvalido);
    // um convite não serve de link de redefinição, nem o contrário
    const convite = await convidar();
    expect(await conferirLink(convite)).toEqual(linkInvalido);
    await db.account.update({ where: { id: bia.accountId }, data: { disabledAt: null } });
    expect(await conferir(valido)).toEqual(invalido);
  });

  it('reconferência do link: conta promovida a cargo que quem gerou não cobre → inválido; quem gerou desligado → inválido', async () => {
    await abrir();
    const gestor = await accountSession(app, db, { permissions: ['accounts.manage'] });
    const bia = await accountSession(app, db, { username: 'bia', permissions: [] });
    const token = (await gerarLink(bia.accountId, gestor)).json().token;
    expect((await conferirLink(token)).status).toBe(200);
    const antes = (await db.account.findUniqueOrThrow({ where: { id: bia.accountId } })).roleId;
    const forte = await novoCargo('forte', ['catalog.write']);
    await db.account.update({ where: { id: bia.accountId }, data: { roleId: forte } });
    expect(await conferirLink(token)).toEqual(linkInvalido);
    expect(await redefinir(token, 'senha-nova-123')).toEqual(linkInvalido);
    await db.account.update({ where: { id: bia.accountId }, data: { roleId: antes } });
    await db.account.update({ where: { id: gestor.accountId }, data: { disabledAt: new Date() } });
    expect(await redefinir(token, 'senha-nova-123')).toEqual(linkInvalido);
    // religado, o link volta a valer (a recusa não o consumiu)
    await db.account.update({ where: { id: gestor.accountId }, data: { disabledAt: null } });
    expect((await redefinir(token, 'senha-nova-123')).status).toBe(200);
  });

  it('quem gerou perdeu a permissão de gerar: o convite e o link deixam de valer', async () => {
    await abrir();
    const gestor = await accountSession(app, db, { permissions: ['invites.manage', 'accounts.manage'] });
    const bia = await accountSession(app, db, { username: 'bia', permissions: [] });
    const convite = await convidar('ana@x.com', gestor);
    const link = (await gerarLink(bia.accountId, gestor)).json().token;
    const { roleId } = await db.account.findUniqueOrThrow({ where: { id: gestor.accountId } });
    await db.rolePermission.deleteMany({ where: { roleId } });
    expect(await conferir(convite)).toEqual(invalido);
    expect(await registrar(convite, 'senha-boa-123')).toEqual(invalido);
    expect(await conferirLink(link)).toEqual(linkInvalido);
    expect(await redefinir(link, 'senha-nova-123')).toEqual(linkInvalido);
  });

  it('convite para cargo que não é o Usuário: quem convidou precisa continuar com accounts.manage', async () => {
    await abrir();
    const gestor = await accountSession(app, db, { permissions: ['invites.manage', 'accounts.manage', 'catalog.write'] });
    const curadoria = await novoCargo('curadoria', ['catalog.write']);
    const convite = await convidar('ana@x.com', gestor, curadoria);
    const { roleId } = await db.account.findUniqueOrThrow({ where: { id: gestor.accountId } });
    await db.rolePermission.deleteMany({ where: { roleId, permission: 'accounts.manage' } });
    expect(await registrar(convite, 'senha-boa-123')).toEqual(invalido);
  });

  it('senha trocada por outro caminho (a própria conta, o admin repondo, desligar a conta) mata o link pendente', async () => {
    await abrir();
    const bia = await accountSession(app, db, { username: 'bia', permissions: [] });
    const gerar = async () => (await gerarLink(bia.accountId)).json().token as string;
    let link = await gerar();
    expect((await app.inject({ method: 'POST', url: '/api/v1/auth/password', headers: bia.headers, payload: { current: TEST_PASSWORD, next: 'outra-senha-123' } })).statusCode).toBe(200);
    expect(await redefinir(link, 'senha-nova-123')).toEqual(linkInvalido);
    link = await gerar();
    expect((await app.inject({ method: 'POST', url: `/api/v1/accounts/${bia.accountId}/password`, headers: admin.headers, payload: { password: 'reposta-123456' } })).statusCode).toBe(200);
    expect(await redefinir(link, 'senha-nova-123')).toEqual(linkInvalido);
    link = await gerar();
    for (const disabled of [true, false])
      expect((await app.inject({ method: 'PATCH', url: `/api/v1/accounts/${bia.accountId}`, headers: admin.headers, payload: { disabled } })).statusCode).toBe(200);
    expect(await redefinir(link, 'senha-nova-123')).toEqual(linkInvalido);
  });

  it('conferir link válido devolve o rótulo da conta', async () => {
    await abrir();
    const bia = await accountSession(app, db, { username: 'bia', permissions: [] });
    expect(await conferirLink((await gerarLink(bia.accountId)).json().token)).toEqual({ status: 200, body: { account: 'bia' } });
    const ana = await accountSession(app, db, { username: null, email: 'ana@x.com', permissions: [] });
    const res = await gerarLink(ana.accountId);
    expect(res.statusCode).toBe(200);
    expect((await db.accountToken.findFirstOrThrow({ where: { accountId: ana.accountId } })).email).toBe('ana@x.com');
    expect(await conferirLink(res.json().token)).toEqual({ status: 200, body: { account: 'ana@x.com' } });
  });
});

describe('segredos fora do log', () => {
  it('nenhum token de convite ou de redefinição aparece no log (nível trace) do fluxo inteiro', async () => {
    const linhas: string[] = [];
    await abrir({ LOG_LEVEL: 'trace' }, { write: (msg) => void linhas.push(msg) });
    const tokens: string[] = [];
    const convite = await convidar();
    tokens.push(convite);
    await conferir(convite);
    await registrar('A'.repeat(43), 'senha-boa-123');
    await registrar(convite, 'senha-boa-123');
    await registrar(convite, 'senha-boa-123');
    const bia = await accountSession(app, db, { username: 'bia', permissions: [] });
    const link = (await gerarLink(bia.accountId)).json().token as string;
    tokens.push(link);
    await conferirLink(link);
    await redefinir(link, 'senha-nova-123');
    await redefinir(link, 'senha-nova-123');
    const hashes = (await db.accountToken.findMany({ select: { tokenHash: true } })).map((t) => t.tokenHash);
    const log = linhas.join('');
    expect(log).toContain('/api/v1/auth/register');
    for (const t of [...tokens, ...hashes, 'senha-boa-123', 'senha-nova-123']) expect(log).not.toContain(t);
  });
});
