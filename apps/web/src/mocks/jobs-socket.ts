// Socket falso de /jobs: a cada ~1 s avança os jobs 'running' das fixtures e emite jobs:progress.
import { JobServerEvents } from '@friend-cine/shared';
import type { z } from 'zod';
import { fixtures } from './fixtures';
import { tickTorrents } from './torrents';

type Events = { [K in keyof typeof JobServerEvents]: z.infer<(typeof JobServerEvents)[K]> };
type Listener = (payload: never) => void;

/** Um só socket para o app inteiro: um único relógio avança os jobs. */
function createJobsSocket() {
  const listeners = new Map<string, Set<Listener>>();
  const emitLocal = <K extends keyof Events>(event: K, payload: Events[K]) => listeners.get(event)?.forEach((l) => (l as (p: Events[K]) => void)(payload));

  let timer: ReturnType<typeof setInterval> | undefined;
  const tick = () => {
    for (const j of fixtures.jobs.filter((x) => x.state === 'running')) {
      j.progress = Math.min(1, j.progress + 0.03);
      j.etaSeconds = j.etaSeconds === null ? null : Math.max(0, Math.round(j.etaSeconds * (1 - 0.03)));
      const link = { jobId: j.id, playableId: j.playableId, targetType: j.targetType, targetId: j.targetId };
      if (j.progress >= 1) {
        Object.assign(j, { state: 'done', finishedAt: new Date().toISOString(), fps: null, etaSeconds: null });
        emitLocal('jobs:changed', link);
      }
      emitLocal('jobs:progress', { ...link, state: j.state, progress: j.progress, fps: j.fps, etaSeconds: j.etaSeconds });
    }
    const { progress, changed } = tickTorrents();
    for (const p of progress) emitLocal('torrents:progress', p);
    for (const torrentId of changed) emitLocal('torrents:changed', { torrentId });
  };
  const start = () => (timer ??= setInterval(tick, 1000));

  const socket = {
    connected: true,
    on(event: string, listener: Listener) {
      if (!listeners.has(event)) listeners.set(event, new Set());
      listeners.get(event)?.add(listener);
      start();
      return socket;
    },
    off(event: string, listener?: Listener) {
      if (listener) listeners.get(event)?.delete(listener);
      else listeners.delete(event);
      return socket;
    },
    emit: () => socket,
    disconnect: () => socket, // compartilhado: quem sai remove os próprios ouvintes com off
  };
  return socket;
}

export const jobsSocketMock = createJobsSocket();
