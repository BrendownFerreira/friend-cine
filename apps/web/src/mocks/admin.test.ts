// @vitest-environment jsdom
import { PERMISSIONS, routes } from '@friend-cine/shared';
import { setupServer } from 'msw/node';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { resetMockAdmin } from './admin';
import { handlers } from './handlers';

const server = setupServer(...handlers);
beforeAll(() => server.listen({ onUnhandledFrame: 'error' }));
afterAll(() => server.close());
beforeEach(() => resetMockAdmin());

type Name = keyof typeof routes;
async function call(name: Name, params: Record<string, string | number> = {}, body?: unknown) {
  const route = routes[name];
  const path = route.path.replace(/:(\w+)/g, (_, k: string) => String(params[k]));
  const res = await fetch(new URL(path, location.href), { method: route.method, headers: { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
  const json = (await res.json()) as never as { error?: { code: string } } & Record<string, unknown>;
  if (res.ok) (route.response as { parse: (v: unknown) => unknown }).parse(json);
  return { status: res.status, json };
}

describe('cadastros simulados', () => {
  it('as listas respondem no formato do contrato', async () => {
    for (const name of ['listAccounts', 'listRoles', 'listSessions', 'listSettings'] as const) expect((await call(name)).status, name).toBe(200);
    const sessoes = (await call('listSessions')).json.items as { current: boolean }[];
    expect(sessoes.filter((s) => s.current)).toHaveLength(1);
  });

  it('contas: criar, repetido, desligar a própria, repor a própria e a última gestora', async () => {
    const nova = await call('createAccount', {}, { username: 'eva', password: 'senha-boa-1', roleId: 2 });
    expect(nova.json).toMatchObject({ username: 'eva', mustChangePassword: true, role: { slug: 'user' } });
    expect((await call('createAccount', {}, { username: 'eva', password: 'senha-boa-1', roleId: 2 })).status).toBe(409);
    expect((await call('updateAccount', { id: 1 }, { disabled: true })).status).toBe(409);
    expect((await call('resetAccountPassword', { id: 1 }, { password: 'senha-boa-1' })).status).toBe(409);
    // a conta 1 é a única com accounts.manage
    expect((await call('updateAccount', { id: 1 }, { roleId: 3 })).json.error?.code).toBe('CONFLICT');
    expect((await call('updateRole', { id: 1 }, { permissions: PERMISSIONS.filter((p) => p !== 'accounts.manage') })).status).toBe(409);
    expect((await call('updateAccount', { id: 2 }, { disabled: true })).json.disabledAt).not.toBeNull();
    expect(((await call('listSessions')).json.items as { account: { id: number } }[]).some((s) => s.account.id === 2)).toBe(false);
  });

  it('cargos: sistema não se renomeia nem se apaga; em uso não se apaga; livre sim', async () => {
    expect((await call('updateRole', { id: 2 }, { name: 'Outro' })).status).toBe(409);
    expect((await call('updateRole', { id: 2 }, { permissions: ['catalog.write'] })).status).toBe(200);
    expect((await call('deleteRole', { id: 1 })).status).toBe(409);
    expect((await call('deleteRole', { id: 3 })).status).toBe(409);
    const r = await call('createRole', {}, { name: 'Curadoria', permissions: ['media.manage'] });
    expect(r.json).toMatchObject({ slug: 'curadoria-2', accountCount: 0 });
    expect((await call('deleteRole', { id: r.json.id as number })).status).toBe(200);
    expect((await call('createRole', {}, { name: 'X', permissions: ['root'] })).status).toBe(400);
  });

  it('sessões e configurações: encerrar some da lista; chave fora do registro é 404', async () => {
    expect((await call('endSession', { id: 3 })).status).toBe(200);
    expect((await call('endSession', { id: 3 })).status).toBe(404);
    expect((await call('endAccountSessions', { id: 1 })).json).toEqual({ count: 1 });
    expect((await call('updateSetting', { key: 'nada' }, { value: 1 })).status).toBe(404);
    expect((await call('updateSetting', { key: 'constructor' }, { value: 1 })).status).toBe(404);
  });
});
