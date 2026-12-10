import type { Permission, SessionAccount } from '@friend-cine/shared';
import { get, writable } from 'svelte/store';

/** Conta da sessão: `undefined` enquanto carrega, `null` sem sessão. Separado de session.ts para o api.ts importar sem ciclo. */
export const account = writable<SessionAccount | null | undefined>(undefined);

/** Endereço público do site (`PUBLIC_URL` da API), lido junto com a sessão; null: não configurado. */
export const publicUrl = writable<string | null>(null);

/** Origem dos links que as pessoas copiam (convite, redefinição, sala): o endereço público da API ou, sem ele, o da aba. */
export const publicOrigin = (): string => get(publicUrl) ?? location.origin;

export const hasPermission = (a: SessionAccount | null | undefined, permission: Permission) => !!a?.permissions.includes(permission);
