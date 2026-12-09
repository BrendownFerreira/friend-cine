// @vitest-environment jsdom
import { INVITE_INVALID, RESET_INVALID, routes } from '@friend-cine/shared';
import { setupServer } from 'msw/node';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { mockAuth } from './auth';
import { handlers } from './handlers';

const server = setupServer(...handlers);
beforeAll(() => server.listen({ onUnhandledFrame: 'error' }));
afterAll(() => server.close());

const call = async (name: keyof typeof routes, body?: unknown, path?: string) => {
  const route = routes[name];
  const res = await fetch(new URL(path ?? route.path, location.href), { method: route.method, headers: { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: res.status, json: res.status === 204 ? null : ((await res.json()) as { account?: { mustChangePassword: boolean; email: string | null; displayName: string; permissions: string[] }; email?: string; items?: { id: number; current: boolean }[]; error?: { code: string; message: string } }) };
};
// o estado simulado é do módulo: cada teste parte do visitante (senha padrão "admin") e entra se precisar
beforeEach(() => mockAuth.reset());

describe('sessão simulada', () => {
  it('visitante: me volta com conta nula, gestão dá 401 e sala continua aberta', async () => {
    expect((await call('authMe')).json).toEqual({ account: null, mail: false });
    expect((await call('metrics')).status).toBe(401);
    expect((await call('listJobs')).status).toBe(401);
    expect((await call('createCollection', { name: 'x', kind: 'franchise' })).status).toBe(401);
    expect((await call('listRooms')).status).toBe(200);
    expect((await call('listTitles')).status).toBe(200);
  });
  it('login errado tem mensagem única; "limite" simula o 429', async () => {
    const wrong = await call('authLogin', { username: 'admin', password: 'errada' });
    expect(wrong).toMatchObject({ status: 401, json: { error: { code: 'UNAUTHORIZED', message: 'Usuário ou senha incorretos' } } });
    expect((await call('authLogin', { username: 'outro', password: 'errada' })).json).toEqual(wrong.json);
    expect((await call('authLogin', { username: 'limite', password: 'x' })).status).toBe(429);
  });
  it('o primeiro login com a senha padrão obriga a trocar; gestão fica em 403 até a troca', async () => {
    const r = await call('authLogin', { username: 'admin', password: 'admin' });
    expect(r.status).toBe(200);
    expect(r.json?.account?.mustChangePassword).toBe(true);
    expect((await call('metrics')).status).toBe(403);
    expect((await call('authPassword', { current: 'errada', next: 'uma-senha-boa' })).json?.error?.message).toBe('Senha atual incorreta');
    const ok = await call('authPassword', { current: 'admin', next: 'uma-senha-boa' });
    expect(ok.json?.account?.mustChangePassword).toBe(false);
    expect((await call('metrics')).status).toBe(200);
    expect((await call('authLogout')).status).toBe(204);
    expect((await call('authMe')).json).toEqual({ account: null, mail: false });
    expect((await call('authLogin', { username: 'admin', password: 'uma-senha-boa' })).json?.account?.mustChangePassword).toBe(false);
  });
});

describe('convite e redefinição simulados', () => {
  it('as rotas de token são públicas: o visitante confere o convite e o link; token que não vale dá a mesma resposta', async () => {
    expect((await call('inviteCheck', { token: 'convite-simulado' })).json).toEqual({ email: 'convidado@exemplo.com' });
    const invalido = { status: 404, json: { error: { code: 'NOT_FOUND', message: INVITE_INVALID } } };
    expect(await call('inviteCheck', { token: 'convite-usado' })).toEqual(invalido);
    expect(await call('inviteCheck', { token: 'qualquer-coisa' })).toEqual(invalido);
    expect((await call('resetCheck', { token: 'redefinir-simulado' })).json).toEqual({ account: 'bia' });
    expect(await call('resetCheck', { token: 'x' })).toMatchObject({ status: 404, json: { error: { message: RESET_INVALID } } });
  });
  it('registrar com o convite entra como convidado, sem permissão nenhuma; o convite vale uma vez', async () => {
    const r = await call('authRegister', { token: 'convite-simulado', password: 'senha-boa-123' });
    expect(r.status).toBe(200);
    expect(r.json?.account).toMatchObject({ email: 'convidado@exemplo.com', permissions: [], mustChangePassword: false });
    expect((await call('authMe')).json?.account?.email).toBe('convidado@exemplo.com');
    // a troca obrigatória é da conta admin (senha padrão), não da convidada: as rotas que pedem sessão respondem
    expect((await call('listMySessions')).status).toBe(200);
    expect(await call('inviteCheck', { token: 'convite-simulado' })).toMatchObject({ status: 404 });
    expect(await call('authRegister', { token: 'convite-simulado', password: 'senha-boa-123' })).toMatchObject({ status: 404 });
    await call('authLogout');
    expect((await call('authLogin', { username: ' Convidado@Exemplo.com ', password: 'senha-boa-123' })).status).toBe(200);
  });
  it('redefinir pelo link vale uma vez', async () => {
    expect((await call('authReset', { token: 'redefinir-simulado', password: 'senha-nova-123' })).status).toBe(200);
    expect(await call('authReset', { token: 'redefinir-simulado', password: 'senha-nova-123' })).toMatchObject({ status: 404, json: { error: { message: RESET_INVALID } } });
    expect((await call('resetCheck', { token: 'redefinir-simulado' })).status).toBe(404);
  });
});

describe('a própria conta simulada', () => {
  const entrar = async () => {
    await call('authLogin', { username: 'admin', password: 'admin' });
    await call('authPassword', { current: 'admin', next: 'uma-senha-boa' });
  };
  it('sem sessão, o perfil e as sessões dão 401', async () => {
    expect((await call('authProfile', { displayName: 'X' })).status).toBe(401);
    expect((await call('listMySessions')).status).toBe(401);
  });
  it('trocar o nome aparece na conta da sessão', async () => {
    await entrar();
    expect((await call('authProfile', { displayName: 'Dona Ana' })).json?.account?.displayName).toBe('Dona Ana');
    expect((await call('authMe')).json?.account?.displayName).toBe('Dona Ana');
  });
  it('listar as sessões marca a atual; encerrar outra some da lista; a atual é 409; a que não existe é 404', async () => {
    await entrar();
    const { items } = (await call('listMySessions')).json!;
    expect(items!.filter((s) => s.current)).toHaveLength(1);
    const outra = items!.find((s) => !s.current)!;
    const atual = items!.find((s) => s.current)!;
    const end = (id: number) => call('endMySession', undefined, `/api/v1/auth/sessions/${id}`);
    expect((await end(atual.id)).status).toBe(409);
    expect((await end(outra.id)).status).toBe(200);
    expect((await call('listMySessions')).json!.items).toHaveLength(1);
    expect((await end(outra.id)).status).toBe(404);
  });
});
