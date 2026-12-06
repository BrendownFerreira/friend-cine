import { get } from 'svelte/store';
import { describe, expect, it, vi } from 'vitest';
import type { Job } from '@friend-cine/shared';
import { createJobsStore } from './jobs-store';

const job = (id: number, extra: Partial<Job> = {}) =>
  ({ id, kind: 'video', resource: 'gpu', state: 'running', progress: 0.1, fps: 10, etaSeconds: 100, label: `Tarefa ${id}`, ...extra }) as Job;

function setup(initial: Job[]) {
  const handlers = new Map<string, (p: unknown) => void>();
  const socket = {
    on: (e: string, h: (p: unknown) => void) => void handlers.set(e, h),
    off: vi.fn(),
    emit: vi.fn(),
    disconnect: vi.fn(),
  };
  const load = vi.fn(async () => initial);
  const store = createJobsStore({ socket: socket as never, load });
  const link = (id: number) => ({ jobId: id, playableId: null, targetType: null, targetId: null });
  return { handlers, socket, load, store, link };
}

describe('jobs-store', () => {
  it('jobs:progress de job conhecido atualiza progress, fps e etaSeconds sem reordenar', async () => {
    const { handlers, store, link, load } = setup([job(1), job(2)]);
    await vi.waitFor(() => expect(get(store.jobs)).toHaveLength(2));
    handlers.get('jobs:progress')?.({ ...link(2), state: 'running', progress: 0.5, fps: 42, etaSeconds: 7 });
    const list = get(store.jobs);
    expect(list.map((j) => j.id)).toEqual([1, 2]);
    expect(list[1]).toMatchObject({ progress: 0.5, fps: 42, etaSeconds: 7 });
    expect(load).toHaveBeenCalledTimes(1);
  });

  it('jobs:changed dispara recarga', async () => {
    const { handlers, store, link, load } = setup([job(1)]);
    await vi.waitFor(() => expect(get(store.jobs)).toHaveLength(1));
    handlers.get('jobs:changed')?.(link(1));
    await vi.waitFor(() => expect(load).toHaveBeenCalledTimes(2));
  });

  it('evento de job desconhecido dispara recarga', async () => {
    const { handlers, store, link, load } = setup([job(1)]);
    await vi.waitFor(() => expect(get(store.jobs)).toHaveLength(1));
    handlers.get('jobs:progress')?.({ ...link(99), state: 'running', progress: 0.2, fps: null, etaSeconds: null });
    await vi.waitFor(() => expect(load).toHaveBeenCalledTimes(2));
  });

  it('descarta eventos fora do contrato', async () => {
    const { handlers, store, link, load } = setup([job(1)]);
    await vi.waitFor(() => expect(get(store.jobs)).toHaveLength(1));
    handlers.get('jobs:progress')?.({ ...link(1), state: 'running', progress: 7, fps: null, etaSeconds: null });
    handlers.get('jobs:progress')?.('lixo');
    handlers.get('jobs:changed')?.({ jobId: 'x' });
    expect(get(store.jobs)[0]!.progress).toBe(0.1);
    expect(load).toHaveBeenCalledTimes(1);
  });

  it('destroy desinscreve os ouvintes', async () => {
    const { socket, store } = setup([job(1)]);
    store.destroy();
    expect(socket.off).toHaveBeenCalledWith('jobs:progress', expect.any(Function));
    expect(socket.off).toHaveBeenCalledWith('jobs:changed', expect.any(Function));
    expect(socket.disconnect).toHaveBeenCalled();
  });

  it('recarrega ao reconectar, mas não na primeira conexão', async () => {
    const { handlers, load } = setup([job(1)]);
    await vi.waitFor(() => expect(load).toHaveBeenCalledTimes(1));
    handlers.get('connect')?.(undefined);
    await new Promise((r) => setTimeout(r, 10));
    expect(load).toHaveBeenCalledTimes(1);
    handlers.get('connect')?.(undefined);
    await vi.waitFor(() => expect(load).toHaveBeenCalledTimes(2));
  });
});
