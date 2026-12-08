import type { Torrent } from '@friend-cine/shared';
import { get } from 'svelte/store';
import { describe, expect, it, vi } from 'vitest';
import { createTorrentsStore } from './torrents-store';

const torrent = (id: number, extra: Partial<Torrent> = {}) =>
  ({
    id, infoHash: 'a'.repeat(40), name: `Torrent ${id}`, origin: 'magnet', state: 'downloading', totalSize: 100, chosenSize: 100, downloaded: 10, rate: 5, peers: 2, etaSeconds: 30,
    error: null, videosInIncoming: 0, addedBy: 'Ana', files: [], createdAt: '2026-12-08T10:00:00.000Z', updatedAt: '2026-12-08T10:00:00.000Z', ...extra,
  }) as Torrent;

function setup(initial: Torrent[], available = true) {
  const handlers = new Map<string, (p: unknown) => void>();
  const socket = { on: (e: string, h: (p: unknown) => void) => void handlers.set(e, h), off: vi.fn(), emit: vi.fn(), disconnect: vi.fn() };
  const load = vi.fn(async () => ({ available, items: initial }));
  const store = createTorrentsStore({ socket: socket as never, load });
  return { handlers, socket, load, store };
}
const progress = (id: number, extra: object = {}) => ({ torrentId: id, state: 'downloading', downloaded: 50, rate: 9, peers: 4, etaSeconds: 7, ...extra });

describe('torrents-store', () => {
  it('carga inicial: lista e disponibilidade', async () => {
    const { store } = setup([torrent(1)], false);
    await vi.waitFor(() => expect(get(store.loading)).toBe(false));
    expect(get(store.torrents)).toHaveLength(1);
    expect(get(store.available)).toBe(false);
  });

  it('torrents:progress de torrent conhecido atualiza no lugar, sem recarregar', async () => {
    const { handlers, store, load } = setup([torrent(1), torrent(2)]);
    await vi.waitFor(() => expect(get(store.torrents)).toHaveLength(2));
    handlers.get('torrents:progress')?.(progress(2, { state: 'paused' }));
    const list = get(store.torrents);
    expect(list.map((t) => t.id)).toEqual([1, 2]);
    expect(list[1]).toMatchObject({ state: 'paused', downloaded: 50, rate: 9, peers: 4, etaSeconds: 7 });
    expect(load).toHaveBeenCalledTimes(1);
  });

  it('torrents:changed e evento de torrent desconhecido recarregam', async () => {
    const { handlers, store, load } = setup([torrent(1)]);
    await vi.waitFor(() => expect(get(store.torrents)).toHaveLength(1));
    handlers.get('torrents:changed')?.({ torrentId: 1 });
    await vi.waitFor(() => expect(load).toHaveBeenCalledTimes(2));
    handlers.get('torrents:progress')?.(progress(99));
    await vi.waitFor(() => expect(load).toHaveBeenCalledTimes(3));
  });

  it('descarta eventos fora do contrato', async () => {
    const { handlers, store, load } = setup([torrent(1)]);
    await vi.waitFor(() => expect(get(store.torrents)).toHaveLength(1));
    handlers.get('torrents:progress')?.(progress(1, { downloaded: -5 }));
    handlers.get('torrents:progress')?.('lixo');
    handlers.get('torrents:changed')?.({ torrentId: 'x' });
    expect(get(store.torrents)[0]!.downloaded).toBe(10);
    expect(load).toHaveBeenCalledTimes(1);
  });

  it('recarrega ao reconectar, mas não na primeira conexão', async () => {
    const { handlers, load } = setup([torrent(1)]);
    await vi.waitFor(() => expect(load).toHaveBeenCalledTimes(1));
    handlers.get('connect')?.(undefined);
    await new Promise((r) => setTimeout(r, 10));
    expect(load).toHaveBeenCalledTimes(1);
    handlers.get('connect')?.(undefined);
    await vi.waitFor(() => expect(load).toHaveBeenCalledTimes(2));
  });

  it('duas notificações com a leitura em voo viram UMA releitura extra no fim', async () => {
    const gates: Array<() => void> = [];
    const socket = { on: vi.fn(), off: vi.fn(), emit: vi.fn(), disconnect: vi.fn() };
    const load = vi.fn(() => new Promise<{ available: boolean; items: Torrent[] }>((res) => gates.push(() => res({ available: true, items: [] }))));
    const store = createTorrentsStore({ socket: socket as never, load });
    const changed = socket.on.mock.calls.find((c) => c[0] === 'torrents:changed')![1] as (p: unknown) => void;
    expect(load).toHaveBeenCalledTimes(1);
    changed({ torrentId: 1 });
    changed({ torrentId: 2 });
    expect(load).toHaveBeenCalledTimes(1);
    gates[0]!();
    await vi.waitFor(() => expect(load).toHaveBeenCalledTimes(2));
    gates[1]!();
    await new Promise((r) => setTimeout(r, 10));
    expect(load).toHaveBeenCalledTimes(2);
    expect(get(store.loading)).toBe(false);
  });

  it('falha de carga vira mensagem e destroy desinscreve', async () => {
    const socket = { on: vi.fn(), off: vi.fn(), emit: vi.fn(), disconnect: vi.fn() };
    const store = createTorrentsStore({ socket: socket as never, load: async () => Promise.reject(new Error('x')) });
    await vi.waitFor(() => expect(get(store.error)).toBe('Não foi possível carregar os torrents.'));
    store.destroy();
    expect(socket.off).toHaveBeenCalledWith('torrents:progress', expect.any(Function));
    expect(socket.off).toHaveBeenCalledWith('torrents:changed', expect.any(Function));
    expect(socket.off).toHaveBeenCalledWith('connect', expect.any(Function));
    expect(socket.disconnect).toHaveBeenCalled();
  });
});
