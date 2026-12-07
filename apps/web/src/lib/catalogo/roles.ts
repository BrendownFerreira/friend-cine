import type { CollectionRole } from '@friend-cine/shared';

import { ROLE_LABELS } from '../editor/classification';

/** Nota do cartão numa prateleira de coleção: o título aberto leva "Este título" (com o papel, se não for o principal); os demais só o papel, se não for o principal. */
export function roleNote(role: CollectionRole, current: boolean): string | null {
  if (current) return role === 'main' ? 'Este título' : `Este título: ${ROLE_LABELS[role].toLowerCase()}`;
  return role === 'main' ? null : ROLE_LABELS[role];
}
