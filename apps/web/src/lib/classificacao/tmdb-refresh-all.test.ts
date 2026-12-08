import { describe, expect, it, vi } from 'vitest';
import { refreshAll, type RefreshProgress } from './tmdb-refresh-all';

// 5 títulos em páginas de 2; o 2 e o 4 não têm TMDB
const all = [1, 2, 3, 4, 5].map((id) => ({ id, tmdbId: id % 2 ? id * 100 : null }));
const list = vi.fn(async (page: number, pageSize: number) => ({ items: all.slice((page - 1) * pageSize, page * pageSize), total: all.length }));

const setup = (refresh: (id: number) => Promise<unknown>, onwait?: (n: number) => void) => {
  const controller = new AbortController();
  const waits: number[] = [];
  const progress: RefreshProgress[] = [];
  const run = refreshAll({
    list,
    pageSize: 2,
    refresh,
    wait: async (ms) => {
      waits.push(ms);
      onwait?.(waits.length);
    },
    signal: controller.signal,
    onprogress: (p) => progress.push({ ...p }),
  });
  return { run, controller, waits, progress };
};

describe('refreshAll', () => {
  it('pagina a lista, atualiza só os que têm TMDB, um por vez com 300 ms entre eles', async () => {
    const seen: number[] = [];
    const { run, waits, progress } = setup(async (id) => void seen.push(id));
    expect(await run).toEqual({ done: 3, total: 3, failed: 0, stopped: false });
    expect(seen).toEqual([1, 3, 5]);
    expect(waits).toEqual([300, 300]); // entre os pedidos, não depois do último
    expect(progress.map((p) => p.done)).toEqual([0, 1, 2, 3]);
    expect(progress[0]).toEqual({ done: 0, total: 3, failed: 0 });
  });

  it('conta as falhas e segue', async () => {
    const { run } = setup(async (id) => {
      if (id === 3) throw new Error('falhou');
    });
    expect(await run).toEqual({ done: 3, total: 3, failed: 1, stopped: false });
  });

  it('interromper durante a espera não faz o próximo pedido', async () => {
    const refresh = vi.fn(async () => {});
    const ctx = setup(refresh, () => ctx.controller.abort());
    expect(await ctx.run).toEqual({ done: 1, total: 3, failed: 0, stopped: true });
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it('interromper antes de começar não chama nada', async () => {
    const refresh = vi.fn(async () => {});
    const ctx = setup(refresh);
    ctx.controller.abort();
    expect((await ctx.run).stopped).toBe(true);
    expect(refresh).not.toHaveBeenCalled();
  });
});
