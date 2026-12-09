import type { Permission, SessionAccount } from '@friend-cine/shared';
import { derived, writable } from 'svelte/store';
import { nickname } from '../nickname';

/** Conta da sessão: `undefined` enquanto carrega, `null` sem sessão. Separado de session.ts para o api.ts importar sem ciclo. */
export const account = writable<SessionAccount | null | undefined>(undefined);

/** Nome que assina o que a pessoa faz: o da conta, com sessão; senão o apelido deste aparelho. */
export const actorName = derived([account, nickname], ([a, nick]) => a?.displayName || nick);

export const hasPermission = (a: SessionAccount | null | undefined, permission: Permission) => !!a?.permissions.includes(permission);
