import type { Permission, SessionAccount } from '@friend-cine/shared';
import { writable } from 'svelte/store';

/** Conta da sessão: `undefined` enquanto carrega, `null` sem sessão. Separado de session.ts para o api.ts importar sem ciclo. */
export const account = writable<SessionAccount | null | undefined>(undefined);

export const hasPermission = (a: SessionAccount | null | undefined, permission: Permission) => !!a?.permissions.includes(permission);
