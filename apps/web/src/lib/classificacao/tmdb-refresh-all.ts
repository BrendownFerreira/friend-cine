export type RefreshProgress = { done: number; total: number; failed: number };

type Options = {
  /** uma página da lista de títulos (`listTitles`) */
  list: (page: number, pageSize: number) => Promise<{ items: { id: number; tmdbId: number | null }[]; total: number }>;
  refresh: (id: number) => Promise<unknown>;
  wait: (ms: number) => Promise<void>;
  signal: AbortSignal;
  onprogress: (p: RefreshProgress) => void;
  pageSize?: number;
  /** pausa entre um pedido e o próximo: ~3 por segundo, longe do limite do TMDB */
  gap?: number;
};

/**
 * Atualiza pelo TMDB, um por vez, todos os títulos que têm vínculo nele. Falha conta e não para; o `signal` interrompe
 * entre um título e o próximo (o pedido em curso termina).
 */
export async function refreshAll({ list, refresh, wait, signal, onprogress, pageSize = 200, gap = 300 }: Options): Promise<RefreshProgress & { stopped: boolean }> {
  const ids: number[] = [];
  for (let page = 1, seen = 0; ; page++) {
    const r = await list(page, pageSize);
    ids.push(...r.items.flatMap((t) => (t.tmdbId === null ? [] : [t.id])));
    seen += r.items.length;
    if (!r.items.length || seen >= r.total || signal.aborted) break;
  }
  const p: RefreshProgress = { done: 0, total: ids.length, failed: 0 };
  onprogress(p);
  for (const [i, id] of ids.entries()) {
    if (signal.aborted) break;
    if (i > 0) await wait(gap);
    if (signal.aborted) break;
    try {
      await refresh(id);
    } catch {
      p.failed++;
    }
    p.done++;
    onprogress(p);
  }
  return { ...p, stopped: p.done < p.total };
}
