import { JobServerEvents, type Job } from '@friend-cine/shared';
import { writable } from 'svelte/store';
import { ApiClientError, apiCall } from '../api';
import type { JobsSocket } from '../socket-jobs';

/** Lista de jobs ao vivo: carga inicial, progresso aplicado no lugar e recarga quando a lista muda ou o job é desconhecido. */
export function createJobsStore({ socket, load }: { socket: JobsSocket; load: () => Promise<Job[]> }) {
  const jobs = writable<Job[]>([]);
  const loading = writable(true);
  const error = writable('');
  let current: Job[] = [];
  let busy = false;
  let again = false;
  let dead = false;
  jobs.subscribe((v) => (current = v));

  async function reload() {
    if (busy) return void (again = true); // uma carga por vez; o que chegou no meio vira uma nova
    busy = true;
    try {
      const list = await load();
      if (!dead) {
        jobs.set(list);
        error.set('');
      }
    } catch (e) {
      if (!dead) error.set(e instanceof ApiClientError ? e.message : 'Não foi possível carregar a fila.');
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
    const parsed = JobServerEvents['jobs:progress'].safeParse(raw);
    if (!parsed.success) return;
    const p = parsed.data;
    if (!current.some((j) => j.id === p.jobId)) return void reload();
    jobs.update((list) => list.map((j) => (j.id === p.jobId ? { ...j, state: p.state, progress: p.progress, fps: p.fps, etaSeconds: p.etaSeconds } : j)));
  };
  const onChanged = (raw: unknown) => {
    if (JobServerEvents['jobs:changed'].safeParse(raw).success) void reload();
  };
  socket.on('jobs:progress', onProgress);
  socket.on('jobs:changed', onChanged);
  // reconexão: o que mudou enquanto caiu não chegou; a primeira conexão já é coberta pela carga inicial
  let seen = !!socket.connected;
  const onConnect = () => (seen ? void reload() : (seen = true));
  socket.on('connect', onConnect);
  void reload();

  return {
    jobs: { subscribe: jobs.subscribe },
    loading: { subscribe: loading.subscribe },
    error: { subscribe: error.subscribe },
    reload,
    destroy() {
      dead = true;
      socket.off('jobs:progress', onProgress);
      socket.off('jobs:changed', onChanged);
      socket.off('connect', onConnect);
      socket.disconnect();
    },
  };
}

/** Ativos (todos) e os 12 mais recentes de cada estado final: a rota filtra por um estado só, então são cinco chamadas. */
export async function loadJobs(): Promise<Job[]> {
  const ask = (state: Job['state'], pageSize: number) => apiCall('listJobs', { query: { state, pageSize } }).then((r) => r.items);
  const lists = await Promise.all([ask('queued', 200), ask('running', 200), ask('done', 12), ask('failed', 12), ask('canceled', 12)]);
  return lists.flat();
}
