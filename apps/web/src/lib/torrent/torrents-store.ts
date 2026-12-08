import { JobServerEvents, type Torrent } from '@friend-cine/shared';
import { writable } from 'svelte/store';
import { ApiClientError, apiCall } from '../api';
import type { JobsSocket } from '../socket-jobs';

type Loaded = { available: boolean; items: Torrent[] };

/** Torrents ao vivo: carga inicial, progresso aplicado no lugar e recarga quando a lista muda ou o torrent é desconhecido. */
export function createTorrentsStore({ socket, load }: { socket: JobsSocket; load: () => Promise<Loaded> }) {
  const torrents = writable<Torrent[]>([]);
  const available = writable(true);
  const loading = writable(true);
  const error = writable('');
  let current: Torrent[] = [];
  let busy = false;
  let again = false;
  let dead = false;
  torrents.subscribe((v) => (current = v));

  async function reload() {
    if (busy) return void (again = true); // uma carga por vez; o que chegou no meio vira uma nova
    busy = true;
    try {
      const r = await load();
      if (!dead) {
        torrents.set(r.items);
        available.set(r.available);
        error.set('');
      }
    } catch (e) {
      if (!dead) error.set(e instanceof ApiClientError ? e.message : 'Não foi possível carregar os torrents.');
    } finally {
      busy = false;
      loading.set(false);
      if (again && !dead) {
        again = false;
        void reload();
      }
    }
  }

  // carga fora do contrato é descartada
  const onProgress = (raw: unknown) => {
    const parsed = JobServerEvents['torrents:progress'].safeParse(raw);
    if (!parsed.success) return;
    const { torrentId, ...p } = parsed.data;
    if (!current.some((t) => t.id === torrentId)) return void reload();
    torrents.update((list) => list.map((t) => (t.id === torrentId ? { ...t, ...p } : t)));
  };
  const onChanged = (raw: unknown) => {
    if (JobServerEvents['torrents:changed'].safeParse(raw).success) void reload();
  };
  socket.on('torrents:progress', onProgress);
  socket.on('torrents:changed', onChanged);
  // reconexão: o que mudou enquanto caiu não chegou; a primeira conexão já é coberta pela carga inicial
  let seen = !!socket.connected;
  const onConnect = () => (seen ? void reload() : (seen = true));
  socket.on('connect', onConnect);
  void reload();

  return {
    torrents: { subscribe: torrents.subscribe },
    available: { subscribe: available.subscribe },
    loading: { subscribe: loading.subscribe },
    error: { subscribe: error.subscribe },
    reload,
    destroy() {
      dead = true;
      socket.off('torrents:progress', onProgress);
      socket.off('torrents:changed', onChanged);
      socket.off('connect', onConnect);
      socket.disconnect();
    },
  };
}

export const loadTorrents = (): Promise<Loaded> => apiCall('getTorrents', {});
