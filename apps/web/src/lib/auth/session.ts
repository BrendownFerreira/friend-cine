import type { Permission, SessionAccount } from '@friend-cine/shared';
import { derived, type Readable } from 'svelte/store';
import { ApiClientError, apiCall, onAuthFailure } from '../api';
import { account, hasPermission } from './actor';

export { account };

let loading: Promise<void> | null = null;

/** Lê a sessão do cookie (`authMe`). Falha de rede vale como sem sessão: a tela de entrada tenta de novo. */
export function loadSession(): Promise<void> {
  loading ??= apiCall('authMe', {})
    .then((r) => account.set(r.account))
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

/** Destino depois do login: só endereços do /admin (nunca outro site nem "//"). */
export function safeNext(raw: string | null | undefined): string {
  return raw && /^\/admin(?:[/?#]|$)/.test(raw) && !raw.startsWith('//') ? raw : '/admin';
}

export const messageOf = (e: unknown) => (e instanceof ApiClientError ? e.message : 'Algo deu errado. Tente de novo.');

// 401: a sessão acabou (vencida ou encerrada em outro lugar); 403: pode ser a troca de senha pendente, então relê a conta
onAuthFailure((status) => {
  if (status === 401) account.set(null);
  else void loadSession();
});
