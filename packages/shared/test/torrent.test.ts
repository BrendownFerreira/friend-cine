import { describe, it, expect } from 'vitest';
import { ActivityAction, ActivityEntity, ErrorCode, JobServerEvents, MAGNET_MAX, TorrentSchema, routes } from '../src/index.js';

const arquivo = { id: 1, index: 0, path: 'Filme/filme.mkv', size: 1000, kind: 'video', chosen: true, lockedReason: null };
const torrent = {
  id: 1, infoHash: 'a'.repeat(40), name: 'Filme', origin: 'magnet', state: 'choosing', totalSize: 1000, chosenSize: 0, downloaded: 0, rate: 0, peers: 0,
  etaSeconds: null, error: null, videosInIncoming: 0, addedBy: 'ana', files: [arquivo], createdAt: '2026-12-07T00:00:00.000Z', updatedAt: '2026-12-07T00:00:00.000Z',
};

describe('contrato do torrent', () => {
  it('TorrentSchema aceita um torrent completo e recusa estado desconhecido', () => {
    expect(TorrentSchema.safeParse(torrent).success).toBe(true);
    expect(TorrentSchema.safeParse({ ...torrent, state: 'x' }).success).toBe(false);
  });
  it('o corpo do magnet recusa vazio e acima do limite', () => {
    expect(routes.addTorrentMagnet.body.safeParse({ magnet: '' }).success).toBe(false);
    expect(routes.addTorrentMagnet.body.safeParse({ magnet: 'm'.repeat(MAGNET_MAX + 1) }).success).toBe(false);
    expect(routes.addTorrentMagnet.body.safeParse({ magnet: 'magnet:?xt=urn:btih:abc' }).success).toBe(true);
  });
  it('o corpo do .torrent recusa conteúdo vazio', () => {
    expect(routes.addTorrentFile.body.safeParse({ filename: 'a.torrent', content: '' }).success).toBe(false);
    expect(routes.addTorrentFile.body.safeParse({ filename: 'a.torrent', content: 'AAAA' }).success).toBe(true);
  });
  it('controlTorrent só aceita as quatro ações', () => {
    expect(routes.controlTorrent.params.safeParse({ id: 1, action: 'apagar' }).success).toBe(false);
    expect(routes.controlTorrent.params.safeParse({ id: 1, action: 'dismiss' }).success).toBe(true);
  });
  it('startTorrent exige ao menos um arquivo', () => {
    expect(routes.startTorrent.body.safeParse({ fileIds: [] }).success).toBe(false);
    expect(routes.startTorrent.body.safeParse({ fileIds: [1] }).success).toBe(true);
  });
  it('eventos, atividade e código de erro', () => {
    expect(JobServerEvents['torrents:progress'].safeParse({ torrentId: 1, state: 'downloading', downloaded: 1, rate: 1, peers: 1, etaSeconds: null }).success).toBe(true);
    expect(JobServerEvents['torrents:changed'].safeParse({ torrentId: 1 }).success).toBe(true);
    expect(ActivityEntity.options).toContain('torrent');
    expect(ActivityAction.options).toContain('download');
    expect(ErrorCode.options).toContain('TORRENT_UNAVAILABLE');
  });
});
