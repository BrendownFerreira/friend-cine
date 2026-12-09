// @vitest-environment jsdom
import { routes } from '@friend-cine/shared';
import { setupServer } from 'msw/node';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { mockAuth } from './auth';
import { handlers } from './handlers';

const server = setupServer(...handlers);
beforeAll(() => server.listen({ onUnhandledFrame: 'error' }));
afterAll(() => server.close());

const call = async (name: keyof typeof routes, body?: unknown) => {
  const route = routes[name];
  const res = await fetch(new URL(route.path, location.href), { method: route.method, headers: { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: res.status, json: res.status === 204 ? null : ((await res.json()) as { account?: { mustChangePassword: boolean }; error?: { code: string; message: string } }) };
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
