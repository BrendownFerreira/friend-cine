import { PERMISSIONS } from '@friend-cine/shared';
import type { FastifyInstance } from 'fastify';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createSession } from '../src/auth/sessions.js';
import type { Db } from '../src/db/index.js';
import { TEST_PASSWORD, accountSession, makeAuthApp, type TestSession } from './auth.helpers.js';

let app: FastifyInstance;
let db: Db;
let dona: TestSession;
beforeEach(async () => {
  ({ app, db } = await makeAuthApp());
  dona = await accountSession(app, db, { username: 'dona' });
});
afterEach(() => app?.close());

type Method = 'GET' | 'POST' | 'PATCH' | 'DELETE';
const pedir = (method: Method, url: string, payload?: object, headers: Record<string, string> = dona.headers) =>
  app.inject({ method, url: `/api/v1${url}`, headers, ...(payload ? { payload } : {}) });
const me = async (cookie: string) => (await app.inject({ url: '/api/v1/auth/me', headers: { cookie } })).json().account;
const login = (username: string, password: string) => app.inject({ method: 'POST', url: '/api/v1/auth/login', payload: { username, password } });
const cargo = async (slug: string) => (await db.role.findUniqueOrThrow({ where: { slug } })).id;
const novoCargo = async (slug: string, permissions: readonly string[]) => {
  const now = new Date();
  return (await db.role.create({ data: { slug, name: slug, createdAt: now, updatedAt: now, permissions: { create: permissions.map((permission) => ({ permission })) } } })).id;
};

/** Nada de senha, hash nem token no texto. */
async function semSegredo(texto: string, ...segredos: string[]) {
  const hashes = (await db.account.findMany({ select: { passwordHash: true } })).map((a) => a.passwordHash);
  const tokens = (await db.session.findMany({ select: { tokenHash: true } })).map((s) => s.tokenHash);
  for (const s of [...segredos, ...hashes, ...tokens]) expect(texto).not.toContain(s);
  expect(texto).not.toMatch(/passwordHash|tokenHash|scrypt\$/);
}

describe('contas', () => {
  it('criar: usuário em minúsculas, troca obrigatória, sem hash na resposta nem senha na atividade; a lista traz as duas', async () => {
    const res = await pedir('POST', '/accounts', { username: ' Bia ', password: 'senha-da-bia', roleId: await cargo('admin') });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ username: 'bia', displayName: 'bia', mustChangePassword: true, disabledAt: null, lastLoginAt: null, role: { slug: 'admin' } });
    const lista = await pedir('GET', '/accounts');
    expect(lista.json().items.map((a: { username: string }) => a.username)).toEqual(['bia', 'dona']);
    const atividade = await db.activity.findMany({ where: { entity: 'account' } });
    expect(atividade).toMatchObject([{ action: 'create', actor: 'dona', accountId: dona.accountId, summary: 'Conta "bia" criada' }]);
    await semSegredo(res.body + lista.body + JSON.stringify(atividade), 'senha-da-bia');
    // a senha dada entra pelo login, que pede a troca
    expect((await login('bia', 'senha-da-bia')).json().account.mustChangePassword).toBe(true);
  });

  it('usuário repetido é 409; fora do formato e senha curta são 400; cargo que não existe é 404', async () => {
    const roleId = await cargo('admin');
    expect((await pedir('POST', '/accounts', { username: 'dona', password: 'senha-boa-1', roleId })).json().error.code).toBe('CONFLICT');
    expect((await pedir('POST', '/accounts', { username: 'DONA', password: 'senha-boa-1', roleId })).statusCode).toBe(409);
    for (const username of ['ana souza', 'ána', 'x'.repeat(33), ''])
      expect((await pedir('POST', '/accounts', { username, password: 'senha-boa-1', roleId })).statusCode, username).toBe(400);
    expect((await pedir('POST', '/accounts', { username: 'ana', password: '1234567', roleId })).statusCode).toBe(400);
    expect((await pedir('POST', '/accounts', { username: 'ana', password: 'senha-boa-1', roleId: 9999 })).json().error.code).toBe('NOT_FOUND');
    expect(await db.account.count()).toBe(1);
  });

  it('editar nome mostrado e cargo; desligar encerra as sessões dela e religar não as traz de volta', async () => {
    const bia = await accountSession(app, db, { username: 'bia', permissions: ['catalog.write'] });
    const leitor = await novoCargo('leitor', []);
    const editada = await pedir('PATCH', `/accounts/${bia.accountId}`, { displayName: 'Bia S.', roleId: leitor });
    expect(editada.json()).toMatchObject({ displayName: 'Bia S.', role: { id: leitor, slug: 'leitor' } });
    expect(await me(bia.cookie)).toMatchObject({ displayName: 'Bia S.', permissions: [] });
    const desligada = await pedir('PATCH', `/accounts/${bia.accountId}`, { disabled: true });
    expect(desligada.json().disabledAt).not.toBeNull();
    expect(await me(bia.cookie)).toBeNull();
    expect(await db.session.count({ where: { accountId: bia.accountId, revokedAt: null } })).toBe(0);
    expect((await pedir('PATCH', `/accounts/${bia.accountId}`, { disabled: false })).json().disabledAt).toBeNull();
    expect(await me(bia.cookie)).toBeNull();
    expect((await db.activity.findMany({ where: { entity: 'account' }, orderBy: { id: 'asc' } })).map((a) => a.summary)).toEqual([
      'Conta "bia" editada', 'Conta "bia" desligada', 'Conta "bia" ligada',
    ]);
    expect((await pedir('PATCH', '/accounts/9999', { displayName: 'x' })).statusCode).toBe(404);
    expect((await pedir('PATCH', `/accounts/${bia.accountId}`, { roleId: 9999 })).statusCode).toBe(404);
  });

  it('a conta não desliga a si mesma', async () => {
    const res = await pedir('PATCH', `/accounts/${dona.accountId}`, { disabled: true });
    expect(res.statusCode).toBe(409);
    expect(res.json().error.code).toBe('CONFLICT');
    expect(await me(dona.cookie)).not.toBeNull();
  });

  it('última conta ligada com accounts.manage: não se rebaixa trocando o cargo nem tirando a permissão do cargo', async () => {
    const leitor = await novoCargo('leitor', ['catalog.write']);
    // a dona é a única gestora: trocar o próprio cargo deixaria a casa sem ninguém
    const rebaixar = await pedir('PATCH', `/accounts/${dona.accountId}`, { roleId: leitor });
    expect(rebaixar.statusCode).toBe(409);
    expect(rebaixar.json().error.message).toMatch(/gerenciar contas/);
    expect(await me(dona.cookie)).toMatchObject({ role: { slug: 'admin' } });

    // gestor num cargo próprio (com catalog.write, para poder dá-la); com a dona desligada, ele é o último
    const gestor = await novoCargo('gestor', ['accounts.manage', 'catalog.write']);
    const gil = await accountSession(app, db, { username: 'gil', permissions: ['accounts.manage'] });
    await db.account.update({ where: { id: gil.accountId }, data: { roleId: gestor } });
    await db.account.update({ where: { id: dona.accountId }, data: { disabledAt: new Date() } });
    const tirar = await pedir('PATCH', `/roles/${gestor}`, { permissions: ['catalog.write'] }, gil.headers);
    expect(tirar.statusCode).toBe(409);
    expect(await me(gil.cookie)).toMatchObject({ permissions: ['catalog.write', 'accounts.manage'] });
    expect((await pedir('PATCH', `/accounts/${gil.accountId}`, { roleId: leitor }, gil.headers)).statusCode).toBe(409);
    // religada a dona (pelo banco: o gil não mexe numa admin), o gil pode deixar de ser gestor
    await db.account.update({ where: { id: dona.accountId }, data: { disabledAt: null } });
    expect((await pedir('PATCH', `/roles/${gestor}`, { permissions: ['catalog.write'] }, gil.headers)).statusCode).toBe(200);
  });

  it('desligar outra gestora vale enquanto sobra quem pede', async () => {
    const bia = await accountSession(app, db, { username: 'bia' });
    expect((await pedir('PATCH', `/accounts/${bia.accountId}`, { disabled: true })).statusCode).toBe(200);
  });

  it('repor a senha de outra conta: troca obrigatória, sessões encerradas, sem a senha na resposta nem na atividade; a própria é 409', async () => {
    const bia = await accountSession(app, db, { username: 'bia', permissions: ['catalog.write'] });
    const res = await pedir('POST', `/accounts/${bia.accountId}/password`, { password: 'senha-nova-1' });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ username: 'bia', mustChangePassword: true });
    expect(await me(bia.cookie)).toBeNull();
    expect((await login('bia', 'senha-nova-1')).json().account.mustChangePassword).toBe(true);
    const atividade = await db.activity.findMany({ where: { entity: 'account' } });
    expect(atividade).toMatchObject([{ action: 'update', summary: 'Senha da conta "bia" reposta' }]);
    await semSegredo(res.body + JSON.stringify(atividade), 'senha-nova-1');
    expect((await pedir('POST', `/accounts/${dona.accountId}/password`, { password: 'senha-nova-1' })).statusCode).toBe(409);
    expect((await pedir('POST', `/accounts/${bia.accountId}/password`, { password: '1234567' })).statusCode).toBe(400);
    expect((await pedir('POST', '/accounts/9999/password', { password: 'senha-nova-1' })).statusCode).toBe(404);
  });

  it('pôr e trocar o e-mail de uma conta: normalizado; repetido é 409; a lista mostra', async () => {
    const bia = await accountSession(app, db, { username: 'bia', permissions: [] });
    const caio = await accountSession(app, db, { username: 'caio', permissions: [] });
    const patch = (s: TestSession, body: object) => pedir('PATCH', `/accounts/${s.accountId}`, body);
    expect((await patch(bia, { email: ' Bia@X.com ' })).json().email).toBe('bia@x.com');
    const repetido = await patch(caio, { email: 'bia@x.com' });
    expect(repetido.statusCode).toBe(409);
    expect(repetido.json().error.message).toBe('Já existe uma conta com esse e-mail');
    expect((await patch(caio, { email: 'não é e-mail' })).statusCode).toBe(400);
    expect((await patch(bia, { email: 'bia2@x.com' })).json()).toMatchObject({ username: 'bia', email: 'bia2@x.com' });
    const lista = (await pedir('GET', '/accounts')).json().items as { username: string | null; email: string | null }[];
    expect(lista.map((a) => [a.username, a.email])).toEqual([['bia', 'bia2@x.com'], ['caio', null], ['dona', null]]);
    // a nova pessoa entra com o e-mail
    expect((await login('bia2@x.com', TEST_PASSWORD)).statusCode).toBe(200);
  });

  it('conta sem usuário aparece pelo e-mail nos resumos da atividade e na lista, ordenada pelo rótulo', async () => {
    const ana = await accountSession(app, db, { username: null, email: 'ana@x.com', permissions: ['catalog.write'] });
    await accountSession(app, db, { username: null, email: 'zeca@x.com', permissions: [] });
    expect((await pedir('POST', `/accounts/${ana.accountId}/password`, { password: 'senha-nova-1' })).statusCode).toBe(200);
    expect((await pedir('PATCH', `/accounts/${ana.accountId}`, { displayName: 'Ana' })).statusCode).toBe(200);
    expect(await db.activity.findMany({ where: { entity: 'account' }, orderBy: { id: 'asc' }, select: { summary: true } })).toEqual([
      { summary: 'Senha da conta "ana@x.com" reposta' }, { summary: 'Conta "ana@x.com" editada' },
    ]);
    const lista = (await pedir('GET', '/accounts')).json().items as { username: string | null; email: string | null }[];
    expect(lista.map((a) => a.username ?? a.email)).toEqual(['ana@x.com', 'dona', 'zeca@x.com']);
  });

  it('encerrar as sessões de uma conta; na própria, a atual fica', async () => {
    const bia = await accountSession(app, db, { username: 'bia', permissions: [] });
    await createSession(db, bia.accountId, { ip: null, userAgent: null });
    expect((await pedir('DELETE', `/accounts/${bia.accountId}/sessions`)).json()).toEqual({ count: 2 });
    expect(await me(bia.cookie)).toBeNull();
    await createSession(db, dona.accountId, { ip: null, userAgent: null });
    expect((await pedir('DELETE', `/accounts/${dona.accountId}/sessions`)).json()).toEqual({ count: 1 });
    expect(await me(dona.cookie)).not.toBeNull();
    expect((await pedir('DELETE', '/accounts/9999/sessions')).statusCode).toBe(404);
  });
});

describe('cargos', () => {
  it('criar: slug do nome, permissões sem repetição na ordem da lista; permissão desconhecida é 400; a lista conta as contas', async () => {
    const res = await pedir('POST', '/roles', { name: 'Curadoria Ágil', permissions: ['media.manage', 'catalog.write', 'catalog.write'] });
    expect(res.json()).toMatchObject({ slug: 'curadoria-agil', name: 'Curadoria Ágil', system: false, permissions: ['catalog.write', 'media.manage'], accountCount: 0 });
    expect((await pedir('POST', '/roles', { name: 'Curadoria  agil', permissions: [] })).json().slug).toBe('curadoria-agil-2');
    expect((await pedir('POST', '/roles', { name: 'X', permissions: ['catalog.delete'] })).statusCode).toBe(400);
    const lista = (await pedir('GET', '/roles')).json().items as { slug: string; accountCount: number; permissions: string[] }[];
    expect(lista.find((r) => r.slug === 'admin')).toMatchObject({ accountCount: 1, permissions: [...PERMISSIONS] });
    expect(lista.map((r) => r.slug)).toEqual(['admin', 'curadoria-agil', 'curadoria-agil-2']);
    expect(await db.activity.count({ where: { entity: 'role', action: 'create' } })).toBe(2);
  });

  it('editar nome e permissões; cargo de sistema não se renomeia e o admin não perde permissões', async () => {
    const now = new Date();
    const user = (await db.role.create({ data: { slug: 'user', name: 'Usuário', system: true, createdAt: now, updatedAt: now } })).id;
    const admin = await cargo('admin');
    expect((await pedir('PATCH', `/roles/${admin}`, { name: 'Chefe' })).statusCode).toBe(409);
    expect((await pedir('PATCH', `/roles/${user}`, { name: 'Outro' })).statusCode).toBe(409);
    expect((await pedir('PATCH', `/roles/${admin}`, { permissions: PERMISSIONS.filter((p) => p !== 'media.manage') })).statusCode).toBe(409);
    // o mesmo nome e todas as permissões: nada muda, vale (a tela manda o formulário inteiro)
    expect((await pedir('PATCH', `/roles/${admin}`, { name: 'admin', permissions: [...PERMISSIONS] })).statusCode).toBe(200);
    expect((await pedir('PATCH', `/roles/${user}`, { permissions: ['catalog.write'] })).json()).toMatchObject({ slug: 'user', permissions: ['catalog.write'] });
    const livre = await novoCargo('livre', []);
    expect((await pedir('PATCH', `/roles/${livre}`, { name: 'Livre Novo' })).json()).toMatchObject({ slug: 'livre', name: 'Livre Novo' });
    expect((await pedir('PATCH', `/roles/${livre}`, { permissions: ['root'] })).statusCode).toBe(400);
    expect((await pedir('PATCH', '/roles/9999', { name: 'x' })).statusCode).toBe(404);
    expect(await db.activity.count({ where: { entity: 'role', action: 'update' } })).toBe(3);
  });

  it('apagar: o de sistema e o em uso não; o livre sim', async () => {
    const now = new Date();
    const user = (await db.role.create({ data: { slug: 'user', name: 'Usuário', system: true, createdAt: now, updatedAt: now } })).id;
    expect((await pedir('DELETE', `/roles/${await cargo('admin')}`)).statusCode).toBe(409);
    expect((await pedir('DELETE', `/roles/${user}`)).statusCode).toBe(409);
    const bia = await accountSession(app, db, { username: 'bia', permissions: ['catalog.write'] });
    const emUso = (await db.account.findUniqueOrThrow({ where: { id: bia.accountId } })).roleId;
    // desligada, a conta ainda segura o cargo
    await db.account.update({ where: { id: bia.accountId }, data: { disabledAt: new Date() } });
    const r = await pedir('DELETE', `/roles/${emUso}`);
    expect(r.statusCode).toBe(409);
    expect(r.json().error.message).toMatch(/em uso/);
    const livre = await novoCargo('livre', ['catalog.write']);
    expect((await pedir('DELETE', `/roles/${livre}`)).json()).toEqual({ ok: true });
    expect(await db.role.count({ where: { id: livre } })).toBe(0);
    expect((await pedir('DELETE', `/roles/${livre}`)).statusCode).toBe(404);
    expect(await db.activity.findMany({ where: { entity: 'role' } })).toMatchObject([{ action: 'delete', summary: 'Cargo "livre" apagado' }]);
  });
});

describe('ninguém concede nem mexe no que não tem', () => {
  const recusa = (res: { statusCode: number; json: () => { error: { code: string } } }, quando: string) => {
    expect(res.statusCode, quando).toBe(403);
    expect(res.json().error.code, quando).toBe('FORBIDDEN');
  };

  it('quem só tem accounts.manage não se promove, não cria cargo maior nem mexe na conta ou no cargo de quem tem mais', async () => {
    const gil = await accountSession(app, db, { username: 'gil', permissions: ['accounts.manage'] });
    const admin = await cargo('admin');
    const curadoria = await novoCargo('curadoria', ['catalog.write']);
    const hashDona = async () => (await db.account.findUniqueOrThrow({ where: { id: dona.accountId } })).passwordHash;
    const antes = await hashDona();

    recusa(await pedir('PATCH', `/accounts/${gil.accountId}`, { roleId: admin }, gil.headers), 'promover a si mesmo');
    expect(await me(gil.cookie)).toMatchObject({ permissions: ['accounts.manage'] });
    recusa(await pedir('POST', '/accounts', { username: 'cumplice', password: 'senha-boa-1', roleId: curadoria }, gil.headers), 'criar conta num cargo maior');
    recusa(await pedir('POST', '/roles', { name: 'Tudo', permissions: [...PERMISSIONS] }, gil.headers), 'criar cargo com tudo');
    recusa(await pedir('POST', '/roles', { name: 'Meio', permissions: ['accounts.manage', 'catalog.write'] }, gil.headers), 'criar cargo com uma a mais');
    recusa(await pedir('POST', `/accounts/${dona.accountId}/password`, { password: 'senha-nova-1' }, gil.headers), 'repor a senha da admin');
    recusa(await pedir('PATCH', `/accounts/${dona.accountId}`, { disabled: true }, gil.headers), 'desligar a admin');
    recusa(await pedir('PATCH', `/accounts/${dona.accountId}`, { displayName: 'x' }, gil.headers), 'editar a admin');
    recusa(await pedir('DELETE', `/accounts/${dona.accountId}/sessions`, undefined, gil.headers), 'encerrar as sessões da admin');
    recusa(await pedir('PATCH', `/roles/${curadoria}`, { name: 'Outra' }, gil.headers), 'editar cargo com o que não tem');
    recusa(await pedir('PATCH', `/roles/${curadoria}`, { permissions: [] }, gil.headers), 'tirar do cargo o que não tem');
    recusa(await pedir('DELETE', `/roles/${curadoria}`, undefined, gil.headers), 'apagar cargo com o que não tem');

    expect(await hashDona()).toBe(antes);
    expect(await me(dona.cookie)).toMatchObject({ role: { slug: 'admin' } });
    expect(await db.account.count()).toBe(2);
    expect(await db.role.count({ where: { slug: { in: ['tudo', 'meio'] } } })).toBe(0);
    expect((await db.role.findUniqueOrThrow({ where: { id: curadoria }, include: { permissions: true } })).permissions).toHaveLength(1);
    expect(await db.activity.count({ where: { entity: { in: ['account', 'role'] } } })).toBe(0);
  });

  it('dentro do que tem, ela cria conta num cargo sem permissões, edita esse cargo e cuida dessa conta', async () => {
    const gil = await accountSession(app, db, { username: 'gil', permissions: ['accounts.manage'] });
    const vazio = await novoCargo('vazio', []);
    const nova = await pedir('POST', '/accounts', { username: 'nina', password: 'senha-boa-1', roleId: vazio }, gil.headers);
    expect(nova.statusCode).toBe(200);
    const nina = nova.json().id as number;
    expect((await pedir('PATCH', `/roles/${vazio}`, { name: 'Gestão', permissions: ['accounts.manage'] }, gil.headers)).json()).toMatchObject({ name: 'Gestão', permissions: ['accounts.manage'] });
    expect((await pedir('POST', '/roles', { name: 'Leitura', permissions: [] }, gil.headers)).statusCode).toBe(200);
    expect((await pedir('PATCH', `/accounts/${nina}`, { displayName: 'Nina' }, gil.headers)).statusCode).toBe(200);
    expect((await pedir('POST', `/accounts/${nina}/password`, { password: 'senha-nova-1' }, gil.headers)).statusCode).toBe(200);
    expect((await pedir('DELETE', `/accounts/${nina}/sessions`, undefined, gil.headers)).statusCode).toBe(200);
    expect((await pedir('PATCH', `/accounts/${nina}`, { disabled: true }, gil.headers)).statusCode).toBe(200);
  });

  it('a admin continua podendo tudo: cria cargo com tudo e promove quem quiser', async () => {
    const gil = await accountSession(app, db, { username: 'gil', permissions: ['accounts.manage'] });
    const tudo = (await pedir('POST', '/roles', { name: 'Tudo', permissions: [...PERMISSIONS] })).json().id as number;
    expect((await pedir('PATCH', `/accounts/${gil.accountId}`, { roleId: tudo })).statusCode).toBe(200);
    expect(await me(gil.cookie)).toMatchObject({ permissions: [...PERMISSIONS] });
  });
});
