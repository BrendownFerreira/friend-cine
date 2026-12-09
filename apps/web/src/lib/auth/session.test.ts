import type { SessionAccount } from '@friend-cine/shared';
import { get } from 'svelte/store';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { nickname } from '../nickname';
import { account, actorName, hasPermission } from './actor';
import { can, changePassword, loadSession, login, logout, safeNext } from './session';

const conta = (over: Partial<SessionAccount> = {}): SessionAccount => ({
  id: 1, username: 'admin', email: null, displayName: 'Dono', role: { id: 1, slug: 'admin', name: 'Administrador' }, permissions: ['queue.manage'], mustChangePassword: false, ...over,
});
const answer = (body: unknown, status = 200) => vi.fn(async () => (status === 204 ? new Response(null, { status }) : Response.json(body, { status })));

afterEach(() => {
  vi.unstubAllGlobals();
  account.set(undefined);
  nickname.set('');
});

describe('sessão', () => {
  it('loadSession guarda a conta, ou null sem sessão, ou null se a rede falha', async () => {
    vi.stubGlobal('fetch', answer({ account: conta(), mail: false }));
    await loadSession();
    expect(get(account)?.displayName).toBe('Dono');
    vi.stubGlobal('fetch', answer({ account: null, mail: false }));
    await loadSession();
    expect(get(account)).toBeNull();
    vi.stubGlobal('fetch', vi.fn(async () => Promise.reject(new Error('rede'))));
    account.set(conta());
    await loadSession();
    expect(get(account)).toBeNull();
  });
  it('login guarda a conta; erro da API sobe e não guarda', async () => {
    vi.stubGlobal('fetch', answer({ account: conta() }));
    await login('admin', 'x');
    expect(get(account)?.username).toBe('admin');
    account.set(null);
    vi.stubGlobal('fetch', answer({ error: { code: 'UNAUTHORIZED', message: 'Usuário ou senha incorretos' } }, 401));
    await expect(login('admin', 'errada')).rejects.toMatchObject({ code: 'UNAUTHORIZED', message: 'Usuário ou senha incorretos', status: 401 });
    expect(get(account)).toBeNull();
  });
  it('logout aceita o 204 sem corpo e limpa a conta, mesmo se o servidor não responde', async () => {
    account.set(conta());
    vi.stubGlobal('fetch', answer(null, 204));
    await logout();
    expect(get(account)).toBeNull();
    account.set(conta());
    vi.stubGlobal('fetch', vi.fn(async () => Promise.reject(new Error('rede'))));
    await expect(logout()).rejects.toBeDefined();
    expect(get(account)).toBeNull();
  });
  it('changePassword troca a conta pela resposta (sem troca pendente)', async () => {
    account.set(conta({ mustChangePassword: true }));
    vi.stubGlobal('fetch', answer({ account: conta() }));
    await changePassword('admin', 'uma-senha-boa');
    expect(get(account)?.mustChangePassword).toBe(false);
  });
  it('can e hasPermission seguem as permissões da conta', () => {
    const pode = can('queue.manage');
    expect(get(pode)).toBe(false);
    account.set(conta());
    expect(get(pode)).toBe(true);
    expect(get(can('catalog.write'))).toBe(false);
    expect(hasPermission(null, 'queue.manage')).toBe(false);
  });
  it('o nome de quem age é o da conta; sem sessão, o apelido', () => {
    nickname.set('Ana');
    expect(get(actorName)).toBe('Ana');
    account.set(conta());
    expect(get(actorName)).toBe('Dono');
    account.set(null);
    expect(get(actorName)).toBe('Ana');
  });
  it('401 de rota de gestão encerra a sessão na tela; 401 do login não', async () => {
    account.set(conta());
    vi.stubGlobal('fetch', answer({ error: { code: 'UNAUTHORIZED', message: 'Entre com a sua conta' } }, 401));
    const { apiCall } = await import('../api');
    await expect(apiCall('authLogin', { body: { username: 'a', password: 'b' } })).rejects.toBeDefined();
    expect(get(account)).not.toBeNull();
    await expect(apiCall('metrics', {})).rejects.toBeDefined();
    expect(get(account)).toBeNull();
  });
  it('safeNext só aceita endereços do /admin', () => {
    expect(safeNext('/admin/fila?x=1')).toBe('/admin/fila?x=1');
    expect(safeNext('/admin')).toBe('/admin');
    for (const ruim of ['https://outro.site', '//outro.site', '/catalogo', '/administracao', '', null, undefined]) expect(safeNext(ruim)).toBe('/admin');
  });
});
