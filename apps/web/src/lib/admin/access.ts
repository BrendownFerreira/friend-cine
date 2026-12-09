import type { Permission } from '@friend-cine/shared';
import { derived, type Readable } from 'svelte/store';
import { account, hasPermission } from '../auth/actor';
import { ADMIN_NAV } from './nav';

const anyOf = (permissions: Permission[]): Readable<boolean> => derived(account, (a) => permissions.some((p) => hasPermission(a, p)));
const of = (href: string) => ADMIN_NAV.find((i) => i.href === href)?.permissions ?? [];

/** Quem pode abrir a Entrada: as telas de uso só mostram o atalho para ela com isto. */
export const canOpenIncoming = anyOf(of('/admin/entrada'));
/** Quem pode editar títulos (a mesma regra da lista de Títulos da administração). */
export const canEditTitles = anyOf(of('/admin/titulos'));
