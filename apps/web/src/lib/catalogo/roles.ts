import type { CollectionRole } from '@friend-cine/shared';

// shortcut: rótulos só em pt-BR; a Tarefa 10 define os mesmos em lib/editor/classification.ts, e a junção deixa uma lista só.
export const ROLE_LABELS: Record<CollectionRole, string> = {
  main: 'Principal',
  prequel: 'Prelúdio',
  sequel: 'Continuação',
  spinoff: 'Spin-off',
  special: 'Especial',
  crossover: 'Crossover',
  related: 'Relacionado',
};

/** Nota do cartão numa prateleira de coleção: o título aberto leva "Este título" (com o papel, se não for o principal); os demais só o papel, se não for o principal. */
export function roleNote(role: CollectionRole, current: boolean): string | null {
  if (current) return role === 'main' ? 'Este título' : `Este título: ${ROLE_LABELS[role].toLowerCase()}`;
  return role === 'main' ? null : ROLE_LABELS[role];
}
