import { beforeEach, describe, expect, it, vi } from 'vitest';

const apiCall = vi.hoisted(() => vi.fn());
vi.mock('../api', () => ({ apiCall }));

import { detailsOf } from './suggest';

const tmdb = { tmdbId: 9002, tmdbKind: 'tv' as const, name: 'Kaze no Tabi', year: 2022, posterPath: null };
const details = { tmdbKind: 'tv', suggested: { categoryIds: [1], genreIds: [2] } };

beforeEach(() => apiCall.mockReset());

describe('detailsOf', () => {
  it('episódios do mesmo seriado repartem uma chamada só enquanto ela está em voo', async () => {
    apiCall.mockResolvedValue(details);
    const all = await Promise.all([detailsOf(tmdb), detailsOf({ ...tmdb }), detailsOf(tmdb)]);
    expect(apiCall).toHaveBeenCalledTimes(1);
    expect(all.every((d) => d === details)).toBe(true);
  });
  it('TMDB diferente é outra chamada', async () => {
    apiCall.mockResolvedValue(details);
    await Promise.all([detailsOf(tmdb), detailsOf({ ...tmdb, tmdbId: 1, tmdbKind: 'movie' as const })]);
    expect(apiCall).toHaveBeenCalledTimes(2);
  });
  it('a falha devolve null e a próxima tentativa chama de novo', async () => {
    apiCall.mockRejectedValueOnce(new Error('fora do ar')).mockResolvedValueOnce(details);
    expect(await detailsOf(tmdb)).toBeNull();
    expect(await detailsOf(tmdb)).toBe(details);
    expect(apiCall).toHaveBeenCalledTimes(2);
  });
});
