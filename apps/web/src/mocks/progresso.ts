// Progresso simulado, por conta, com as regras da API: o `changedAt` mais recente vence (igual ou menor é ignorado), data no futuro
// vale a hora de agora, vídeo e título que não existem são ignorados, e a resposta traz o estado final do que foi mandado.
// Fica no localStorage (e não na memória do módulo) para que o que uma aba gravou outra leia; sem armazenamento vale só nesta carga.
// Dois contextos de navegador não o dividem: cada um tem o seu localStorage.
import type { ProgressBatch, ProgressState } from '@friend-cine/shared';
import { fixtures } from './fixtures';

type Store = Record<number, Omit<ProgressState, 'now'>>;
const KEY = 'friend-cine:mock-progresso';

const storage = (): Storage | null => {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
};
let memory: Store = {};
function read(): Store {
  const s = storage();
  if (!s) return memory;
  try {
    const raw = s.getItem(KEY);
    return raw ? (JSON.parse(raw) as Store) : {};
  } catch {
    return memory; // valor ilegível: fica o da memória
  }
}
function write(next: Store) {
  memory = next;
  try {
    storage()?.setItem(KEY, JSON.stringify(next));
  } catch {
    /* sem armazenamento: vale só nesta carga */
  }
}

export const mockProgress = {
  get: (accountId: number): ProgressState => ({ items: [], hidden: [], ...read()[accountId], now: new Date().toISOString() }),

  sync(accountId: number, batch: ProgressBatch): ProgressState {
    const all = read();
    const mine = all[accountId] ?? { items: [], hidden: [] };
    const agora = Date.now();
    const corta = (iso: string) => new Date(Math.min(Date.parse(iso), agora)).toISOString();
    const titleOf = new Map(fixtures.playables.map((p) => [p.playable.id, p.playable.titleId]));
    const titles = new Set(fixtures.titles.map((t) => t.id));
    const items = new Map(mine.items.map((i) => [i.playableId, i]));
    const hidden = new Map(mine.hidden.map((h) => [h.titleId, h]));
    const touchedVideos = new Set<number>();
    const touchedTitles = new Set<number>();
    for (const i of batch.items ?? []) {
      const titleId = titleOf.get(i.playableId);
      if (titleId === undefined) continue;
      touchedVideos.add(i.playableId);
      const next = { ...i, titleId, watchedAt: corta(i.watchedAt), changedAt: corta(i.changedAt) };
      const old = items.get(i.playableId);
      if (!old || next.changedAt > old.changedAt) items.set(i.playableId, next);
    }
    for (const h of batch.hidden ?? []) {
      if (!titles.has(h.titleId)) continue;
      touchedTitles.add(h.titleId);
      const next = { titleId: h.titleId, hiddenAt: h.hiddenAt === null ? null : corta(h.hiddenAt), changedAt: corta(h.changedAt) };
      const old = hidden.get(h.titleId);
      if (!old || next.changedAt > old.changedAt) hidden.set(h.titleId, next);
    }
    write({
      ...all,
      [accountId]: { items: [...items.values()].sort((a, b) => a.playableId - b.playableId), hidden: [...hidden.values()].sort((a, b) => a.titleId - b.titleId) },
    });
    return {
      items: [...touchedVideos].sort((a, b) => a - b).flatMap((id) => items.get(id) ?? []),
      hidden: [...touchedTitles].sort((a, b) => a - b).flatMap((id) => hidden.get(id) ?? []),
      now: new Date().toISOString(),
    };
  },
};
