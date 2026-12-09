import type { SessionAccount } from '@friend-cine/shared';
import { get } from 'svelte/store';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { account, hasPermission, publicOrigin, publicUrl } from './actor';
import { can, changePassword, homeFor, isAuthPage, isBare, loadSession, login, loginRedirect, logout, safeNext } from './session';

const conta = (over: Partial<SessionAccount> = {}): SessionAccount => ({
  id: 1, username: 'admin', email: null, displayName: 'Dono', role: { id: 1, slug: 'admin', name: 'Administrador' }, permissions: ['queue.manage'], mustChangePassword: false, ...over,
});
const answer = (body: unknown, status = 200) => vi.fn(async () => (status === 204 ? new Response(null, { status }) : Response.json(body, { status })));

afterEach(() => {
  vi.unstubAllGlobals();
  account.set(undefined);
});

describe('sessão', () => {
  it('loadSession guarda a conta, ou null sem sessão, ou null se a rede falha', async () => {
    vi.stubGlobal('fetch', answer({ account: conta(), mail: false, publicUrl: null }));
    await loadSession();
    expect(get(account)?.displayName).toBe('Dono');
    vi.stubGlobal('fetch', answer({ account: null, mail: false, publicUrl: null }));
    await loadSession();
    expect(get(account)).toBeNull();
    vi.stubGlobal('fetch', vi.fn(async () => Promise.reject(new Error('rede'))));
    account.set(conta());
    await loadSession();
    expect(get(account)).toBeNull();
  });
  it('loadSession guarda o publicUrl da API, também sem sessão; sem ele (null) guarda null', async () => {
    vi.stubGlobal('fetch', answer({ account: null, mail: false, publicUrl: 'https://cine.exemplo.com' }));
    await loadSession();
    expect(get(publicUrl)).toBe('https://cine.exemplo.com');
    vi.stubGlobal('fetch', answer({ account: null, mail: false, publicUrl: null }));
    await loadSession();
    expect(get(publicUrl)).toBeNull();
  });
  it('publicOrigin: o publicUrl da API; sem ele, a origem da aba como antes', () => {
    vi.stubGlobal('location', { origin: 'http://192.168.2.14:4000' });
    expect(publicOrigin()).toBe('http://192.168.2.14:4000');
    publicUrl.set('https://cine.exemplo.com');
    expect(publicOrigin()).toBe('https://cine.exemplo.com');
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
  it('401 de rota que não é pública encerra a sessão na tela; 401 de rota pública não', async () => {
    account.set(conta());
    vi.stubGlobal('fetch', answer({ error: { code: 'UNAUTHORIZED', message: 'Entre com a sua conta' } }, 401));
    const { apiCall } = await import('../api');
    await expect(apiCall('authLogin', { body: { username: 'a', password: 'b' } })).rejects.toBeDefined();
    await expect(apiCall('resetCheck', { body: { token: 'x' } })).rejects.toBeDefined();
    expect(get(account)).not.toBeNull();
    // authProfile também começa com "auth", e mesmo assim pede sessão: o nome não decide, a lista PUBLIC_ROUTES decide
    await expect(apiCall('authProfile', { body: { displayName: 'X' } })).rejects.toBeDefined();
    expect(get(account)).toBeNull();
  });
  it('safeNext: só caminho do próprio site, fora das telas de entrada', () => {
    expect(safeNext('/salas')).toBe('/salas');
    expect(safeNext('/sala/abc?x=1')).toBe('/sala/abc?x=1');
    expect(safeNext('/admin/fila?x=1')).toBe('/admin/fila?x=1');
    for (const ruim of [null, undefined, '', 'salas', '//mal.site', '/\\mal.site', '/\t/mal.site', '/\n/mal.site', '/a\\mal', 'https://mal.site', '/login', '/login/senha?next=/x', '/convite', '/redefinir', '/convite#abc'])
      expect(safeNext(ruim), String(ruim)).toBeNull();
  });
  it('homeFor: quem tem área do /admin vai para lá; quem só tem conta, para o Início', () => {
    expect(homeFor(conta({ permissions: [] }))).toBe('/');
    expect(homeFor(conta({ permissions: ['invites.manage'] }))).toBe('/admin');
    expect(homeFor(conta({ permissions: ['server.read'] }))).toBe('/admin');
  });
  it('loginRedirect: o next leva caminho e query; o fragmento segue fragmento, fora da query', () => {
    const r = loginRedirect(new URL('http://h/sala/abc?x=1#senha=s3gredo'));
    expect(r).toBe('/login?next=%2Fsala%2Fabc%3Fx%3D1#senha=s3gredo');
    expect(r.split('#')[0]).not.toContain('s3gredo');
    expect(loginRedirect(new URL('http://h/salas'))).toBe('/login?next=%2Fsalas');
  });
  it('isAuthPage e isBare: login, convite e redefinir não têm a moldura do site; o /admin tem a própria', () => {
    for (const p of ['/login', '/login/senha', '/convite', '/redefinir']) expect(isAuthPage(p), p).toBe(true);
    for (const p of ['/', '/conta', '/convites', '/salas', '/admin', '/loginx']) expect(isAuthPage(p), p).toBe(false);
    for (const p of ['/login', '/login/senha', '/convite', '/redefinir', '/admin', '/admin/contas']) expect(isBare(p), p).toBe(true);
    for (const p of ['/', '/conta', '/convites', '/salas', '/administracao']) expect(isBare(p), p).toBe(false);
  });
});
