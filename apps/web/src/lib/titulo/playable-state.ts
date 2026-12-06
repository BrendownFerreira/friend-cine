import type { Slot, VersionState } from '@friend-cine/shared';

type Input = { originalState: VersionState | null; versions?: { state: VersionState }[] };

/** Regra única de "dá para assistir": basta uma versão pronta, em qualquer posição. */
export function watchState({ originalState, versions = [] }: Input): { canWatch: boolean; reason: string | null } {
  const states = [originalState, ...versions.map((v) => v.state)];
  if (states.includes('ready')) return { canWatch: true, reason: null };
  if (states.some((s) => s === 'queued' || s === 'processing')) return { canWatch: false, reason: 'Versões em preparo' };
  return { canWatch: false, reason: 'Nenhuma versão pronta' };
}

/** "Original pronto", "1080p em preparo"; versão desligada não aparece. */
export function versionLabel(slot: Slot, state: VersionState): string | null {
  const words: Record<VersionState, string | null> = { off: null, queued: 'em preparo', processing: 'em preparo', ready: 'pronto', failed: 'falhou' };
  const word = words[state];
  return word && `${slot === 'original' ? 'Original' : slot} ${word}`;
}
