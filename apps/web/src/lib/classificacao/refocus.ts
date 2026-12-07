import { tick } from 'svelte';

/** Depois de uma ação, o foco vai ao primeiro botão pedido que ainda serve; se o que tinha o foco sumiu
 *  (apagar) ou ficou desabilitado (fim da fila), vai ao painel. Se o foco ainda está num lugar bom, fica. */
export async function refocus(...preferred: string[]) {
  await tick();
  const next = preferred.map((s) => document.querySelector<HTMLButtonElement>(s)).find((b) => b && !b.disabled);
  if (next) next.focus({ preventScroll: true });
  else if (document.activeElement === document.body || (document.activeElement as HTMLButtonElement | null)?.disabled) document.querySelector<HTMLElement>('[role="tabpanel"]:not([hidden])')?.focus({ preventScroll: true });
}
