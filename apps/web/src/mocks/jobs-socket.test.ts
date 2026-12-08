import { JobServerEvents } from '@friend-cine/shared';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { jobsSocketMock } from './jobs-socket';
import { addMagnet, resetTorrents, startTorrent } from './torrents';

afterEach(() => {
  resetTorrents();
  vi.useRealTimers();
});

describe('socket falso de /jobs: torrents', () => {
  it('o relógio emite torrents:changed ao abrir a escolha e torrents:progress durante o download', () => {
    vi.useFakeTimers(); // antes do primeiro `on`, que arma o intervalo do módulo
    const changed: unknown[] = [];
    const progress: unknown[] = [];
    const onChanged = (p: unknown) => void changed.push(p);
    const onProgress = (p: unknown) => void progress.push(p);
    jobsSocketMock.on('torrents:changed', onChanged);
    jobsSocketMock.on('torrents:progress', onProgress);
    try {
      const t = addMagnet('magnet:?xt=urn:btih:c12fe1c06bba254a9dc9f519b335aa7c1367a88a&dn=Filme', 'Ana');
      vi.advanceTimersByTime(3000);
      expect(changed).toEqual([{ torrentId: t.id }]);
      expect(JobServerEvents['torrents:changed'].safeParse(changed[0]).success).toBe(true);

      // como a API: o progresso em choosing chega junto, e vai antes do changed
      expect(progress).toEqual([expect.objectContaining({ torrentId: t.id, state: 'choosing' })]);
      progress.length = 0;
      startTorrent(t.id, [1]);
      vi.advanceTimersByTime(1000);
      expect(progress).toHaveLength(1);
      expect(JobServerEvents['torrents:progress'].safeParse(progress[0]).success).toBe(true);
      expect(progress[0]).toMatchObject({ torrentId: t.id, state: 'downloading' });
    } finally {
      jobsSocketMock.off('torrents:changed', onChanged);
      jobsSocketMock.off('torrents:progress', onProgress);
    }
  });
});
