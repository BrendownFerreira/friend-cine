import { describe, expect, it } from 'vitest';
import { mockNextEpisode, mockRoomVideo } from './room-video';

describe('vídeo da sala no simulado', () => {
  it('dados do vídeo como a API monta', () => {
    expect(mockRoomVideo(13)).toEqual({ playableId: 13, titleName: 'Noites de Cobre (SIMULADO)', episodeLabel: 'T2:E1', posterUrl: '/images/poster-03.jpg', ready: true });
    expect(mockRoomVideo(1)).toEqual({ playableId: 1, titleName: 'Rua das Acácias (SIMULADO)', episodeLabel: null, posterUrl: '/images/poster-01.jpg', ready: true });
    expect(mockRoomVideo(11)?.ready).toBe(false);
    expect(mockRoomVideo(999)).toBeNull();
  });

  it('próximo episódio: pronto, não pronto, sem vídeo, virando a temporada e o último', () => {
    expect(mockNextEpisode(9)).toEqual({ episodeId: 2, label: 'T1:E2', name: 'Episódio 2 (SIMULADO)', playableId: 10, ready: true });
    expect(mockNextEpisode(10)).toMatchObject({ label: 'T1:E3', playableId: 11, ready: false });
    expect(mockNextEpisode(12)).toMatchObject({ label: 'T2:E1', playableId: 13, ready: true });
    expect(mockNextEpisode(14)).toEqual({ episodeId: 7, label: 'T2:E3', name: 'Episódio 3 (SIMULADO)', playableId: null, ready: false });
    expect(mockNextEpisode(17)).toBeNull();
    expect(mockNextEpisode(1)).toBeNull();
  });
});
