import { beforeEach, describe, expect, it, vi } from 'vitest';

const { apiCall } = vi.hoisted(() => ({ apiCall: vi.fn() }));
vi.mock('../api', () => ({ apiCall }));

import { loadSeriesCard } from './continue-load';

const title = { id: 3, name: 'Noites de Cobre', kind: 'series' as const, quality: '1080p', posterUrl: '/p.jpg', backdropUrl: '/b.jpg' };
const progress = (playableId: number, finished = false) => ({ playableId, position: 600, duration: 1500, updatedAt: 1, finished, changedAt: 1 });
const replies = (map: Record<string, unknown>) =>
  apiCall.mockImplementation((name: string) => (name in map ? Promise.resolve(map[name]) : Promise.reject(new Error('sem rota ' + name))));

const playable = (state = 'ready', masterUrl: string | null = '/m.m3u8') => ({
  playable: { id: 34 }, title: { id: 3 }, episode: { seasonNumber: 1, number: 4, name: 'A balsa' },
  versions: [{ slot: 'original', state }], sources: [{ masterUrl }],
});
const seasons = { items: [{ id: 9, number: 1 }] };
const episodes = { items: [{ number: 4, stillUrl: '/still4.jpg' }, { number: 5, stillUrl: '/still5.jpg' }] };

beforeEach(() => {
  apiCall.mockReset();
});

describe('o cartão da série, com os pedidos', () => {
  it('episódio no meio: pede o episódio e a imagem dele, e usa a imagem', async () => {
    replies({ getPlayable: playable(), listSeasons: seasons, listEpisodes: episodes });
    const c = await loadSeriesCard({ titleId: 3, progress: progress(34) }, title);
    expect(c).toMatchObject({ playableId: 34, mode: 'resume', code: 'T1:E4', episodeName: 'A balsa', image: '/still4.jpg' });
    expect(apiCall.mock.calls.map((c) => c[0]).sort()).toEqual(['getPlayable', 'listEpisodes', 'listSeasons']);
  });

  it('episódio visto: o próximo pronto vira o cartão, com a imagem do próximo', async () => {
    replies({ getNextEpisode: { next: { episodeId: 5, label: 'T1:E5', name: 'O porto', playableId: 35, ready: true } }, listSeasons: seasons, listEpisodes: episodes });
    expect(await loadSeriesCard({ titleId: 3, progress: progress(34, true) }, title)).toMatchObject({ playableId: 35, mode: 'next', image: '/still5.jpg' });
  });

  it('visto sem próximo pronto: sai, sem pedir imagem', async () => {
    replies({ getNextEpisode: { next: { episodeId: 5, label: 'T1:E5', name: null, playableId: null, ready: false } } });
    expect(await loadSeriesCard({ titleId: 3, progress: progress(34, true) }, title)).toBeNull();
    replies({ getNextEpisode: { next: null } });
    expect(await loadSeriesCard({ titleId: 3, progress: progress(34, true) }, title)).toBeNull();
    expect(apiCall.mock.calls.some((c) => c[0] === 'listSeasons')).toBe(false);
  });

  it('episódio sem versão pronta, de outro título, apagado ou com erro de rede: sai sem lançar', async () => {
    replies({ getPlayable: playable('processing', null) });
    expect(await loadSeriesCard({ titleId: 3, progress: progress(34) }, title)).toBeNull();
    replies({ getPlayable: { ...playable(), title: { id: 99 } } });
    expect(await loadSeriesCard({ titleId: 3, progress: progress(34) }, title)).toBeNull();
    replies({});
    expect(await loadSeriesCard({ titleId: 3, progress: progress(34) }, title)).toBeNull();
  });

  it('sem a imagem do episódio, fica o fundo do título', async () => {
    replies({ getPlayable: playable() });
    expect(await loadSeriesCard({ titleId: 3, progress: progress(34) }, title)).toMatchObject({ image: '/b.jpg' });
  });
});
