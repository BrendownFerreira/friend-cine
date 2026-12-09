// @vitest-environment jsdom
import { INVITE_INVALID, RESET_INVALID, routes } from '@friend-cine/shared';
import { setupServer } from 'msw/node';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { resetMockAdmin } from './admin';
import { mockAuth } from './auth';
import { resetMockLinks } from './convites';
import { handlers } from './handlers';

const server = setupServer(...handlers);
beforeAll(() => server.listen({ onUnhandledFrame: 'error' }));
afterAll(() => server.close());

type Body = { token?: string; email?: string; account?: unknown; invite?: { id: number; state: string; email: string }; items?: { id: number; state: string }[]; error?: { message: string } };
const call = async (name: keyof typeof routes, body?: unknown, path?: string) => {
  const route = routes[name];
  const res = await fetch(new URL(path ?? route.path, location.href), { method: route.method, headers: { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: res.status, json: (await res.json().catch(() => null)) as Body };
};
const withId = (name: keyof typeof routes, id: number) => routes[name].path.replace(':id', String(id));

beforeEach(() => {
  mockAuth.reset();
  resetMockAdmin();
  resetMockLinks();
  mockAuth.login('admin', 'admin');
  mockAuth.changePassword('admin', 'senha-simulada-1'); // a troca obrigatória do primeiro acesso
});

describe('convites simulados', () => {
  it('convite criado confere, registra a conta e só vale uma vez', async () => {
    const made = await call('createInvite', { email: 'Ana@Exemplo.com' });
    expect(made.json.invite).toMatchObject({ email: 'ana@exemplo.com', state: 'pending' });
    const token = made.json.token!;
    expect((await call('inviteCheck', { token })).json.email).toBe('ana@exemplo.com');
    expect((await call('authRegister', { token, password: 'uma-senha-boa-1' })).status).toBe(200);
    expect((await call('inviteCheck', { token })).json.error?.message).toBe(INVITE_INVALID);
    mockAuth.actAs('admin'); // o registro abriu a sessão da conta nova
    const list = await call('listInvites');
    expect(list.json.items?.[0]).toMatchObject({ state: 'used' });
  });
  it('e-mail que já é conta é recusado com 409', async () => {
    const r = await call('createInvite', { email: 'bia@exemplo.com' });
    expect(r.status).toBe(409);
    expect(r.json.error?.message).toBe('Já existe uma conta com esse e-mail');
  });
  it('gerar de novo mata o link antigo; revogar mata o atual', async () => {
    const first = (await call('createInvite', { email: 'ana@exemplo.com' })).json;
    const second = (await call('renewInvite', undefined, withId('renewInvite', first.invite!.id))).json;
    expect(second.token).not.toBe(first.token);
    expect((await call('inviteCheck', { token: first.token })).status).toBe(404);
    expect((await call('revokeInvite', undefined, withId('revokeInvite', second.invite!.id))).status).toBe(200);
    expect((await call('inviteCheck', { token: second.token })).status).toBe(404);
    expect((await call('listInvites')).json.items?.map((i) => i.state)).toEqual(['revoked', 'revoked']);
  });
  it('link de redefinição criado confere e troca a senha uma vez', async () => {
    const made = (await call('createResetLink', undefined, withId('createResetLink', 2))).json;
    expect((await call('resetCheck', { token: made.token })).json.account).toBe('bia');
    expect((await call('authReset', { token: made.token, password: 'outra-senha-boa-1' })).status).toBe(200);
    expect((await call('resetCheck', { token: made.token })).json.error?.message).toBe(RESET_INVALID);
  });
  it('quem só tem invites.manage convida para o Usuário e não lê cargos nem contas', async () => {
    mockAuth.actAs('inviter');
    expect((await call('createInvite', { email: 'ana@exemplo.com' })).status).toBe(200);
    expect((await call('createInvite', { email: 'caio@exemplo.com', roleId: 3 })).status).toBe(403);
    expect((await call('listRoles')).status).toBe(403);
    expect((await call('listAccounts')).status).toBe(403);
  });
});
