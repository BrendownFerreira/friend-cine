import type { Permission, SessionAccount } from '@friend-cine/shared';
import { derived, type Readable } from 'svelte/store';
import { ApiClientError, apiCall, onAuthFailure } from '../api';
import { hasAdminArea } from '../admin/nav';
import { account, hasPermission, publicUrl } from './actor';

export { account };

let loading: Promise<void> | null = null;

/** Lê a sessão do cookie (`authMe`). Falha de rede vale como sem sessão: a tela de entrada tenta de novo. */
export function loadSession(): Promise<void> {
  loading ??= apiCall('authMe', {})
    .then((r) => (account.set(r.account), publicUrl.set(r.publicUrl)))
    .catch(() => account.set(null))
    .finally(() => (loading = null));
  return loading;
}

/** Erros da API (senha errada, muitas tentativas) sobem como ApiClientError para a tela mostrar. */
export async function login(username: string, password: string): Promise<SessionAccount> {
  const { account: a } = await apiCall('authLogin', { body: { username, password } });
  account.set(a);
  return a;
}

export async function logout(): Promise<void> {
  try {
    await apiCall('authLogout', {});
  } finally {
    account.set(null); // sem resposta do servidor, o cookie ainda vale lá; aqui a tela já não mostra a conta
  }
}

export async function changePassword(current: string, next: string): Promise<SessionAccount> {
  const { account: a } = await apiCall('authPassword', { body: { current, next } });
  account.set(a);
  return a;
}

/** Store de booleano: `const podeEditar = can('catalog.write')` e `{#if $podeEditar}`. */
export const can = (permission: Permission): Readable<boolean> => derived(account, (a) => hasPermission(a, permission));

const AUTH_PAGES = /^\/(?:login(?:[/?#]|$)|convite(?:[/?#]|$)|redefinir(?:[/?#]|$))/;

/** Destino depois do login: caminho do próprio site (nunca outro site, "//" ou "/\\"), fora das telas de entrada. */
export function safeNext(raw: string | null | undefined): string | null {
  // sem barra invertida nem caractere de controle: o navegador tira tab e quebra de linha do endereço, e "/<tab>/x" viraria "//x"
  if (!raw || !raw.startsWith('/') || raw.startsWith('//') || [...raw].some((c) => c < ' ' || c === '\\')) return null;
  return AUTH_PAGES.test(raw) ? null : raw;
}

/** Para onde vai quem acabou de entrar sem destino pedido: quem tem área do /admin, para lá; quem só tem conta, para o Início. */
export const homeFor = (a: SessionAccount): '/admin' | '/' => (hasAdminArea(a) ? '/admin' : '/');

/**
 * O login que leva de volta ao lugar de onde a pessoa veio. O `next` leva caminho e query; o fragmento (a senha da sala, `#senha=`)
 * continua fragmento, que o navegador não manda ao servidor, e volta junto.
 */
export const loginRedirect = (url: Pick<URL, 'pathname' | 'search' | 'hash'>): string => `/login?next=${encodeURIComponent(url.pathname + url.search)}${url.hash}`;

/** As telas de entrada (login, convite, redefinição): acessíveis sem sessão e com moldura própria. */
export const isAuthPage = (path: string): boolean => /^\/(?:login|convite|redefinir)(?:\/|$)/.test(path);

/** Sem o cabeçalho do site: as telas de entrada e o /admin, que tem a moldura dele. */
export const isBare = (path: string): boolean => isAuthPage(path) || /^\/admin(?:\/|$)/.test(path);

export const messageOf = (e: unknown) => (e instanceof ApiClientError ? e.message : 'Algo deu errado. Tente de novo.');

// 401: a sessão acabou (vencida ou encerrada em outro lugar); 403: pode ser a troca de senha pendente, então relê a conta
onAuthFailure((status) => {
  if (status === 401) account.set(null);
  else void loadSession();
});
