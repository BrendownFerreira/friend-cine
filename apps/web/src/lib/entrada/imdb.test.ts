import { IMDB_INVALID } from '@friend-cine/shared';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const apiCall = vi.hoisted(() => vi.fn());
vi.mock('../api', () => ({ apiCall }));
const { matchLabel, resolveImdb } = await import('./imdb');

const tmdb = { tmdbId: 1409, tmdbKind: 'tv' as const, name: 'Filhos da Anarquia', originalName: null, year: 2008, overview: null, posterPath: null };
// com chaves: função devolvida pelo beforeEach vira limpeza e chamaria o dublê depois do teste
beforeEach(() => {
  apiCall.mockReset();
});

describe('matchLabel', () => {
  it('série, episódio e filme', () => {
    expect(matchLabel({ imdbId: 'tt1124373', tmdb, season: null, episode: null, episodeName: null })).toBe('Filhos da Anarquia (2008), série');
    expect(matchLabel({ imdbId: 'tt1284388', tmdb, season: 1, episode: 1, episodeName: 'Piloto' })).toBe('Filhos da Anarquia (2008), temporada 1, episódio 1: Piloto');
    expect(matchLabel({ imdbId: 'tt7', tmdb: { ...tmdb, tmdbKind: 'movie', name: 'Filme', year: null }, season: null, episode: null, episodeName: null })).toBe('Filme, filme');
  });
});

describe('resolveImdb', () => {
  it('id inválido não chama a API e devolve a mensagem do desenho', async () => {
    expect(await resolveImdb('abc')).toEqual({ ok: false, message: IMDB_INVALID });
    expect(apiCall).not.toHaveBeenCalled();
  });
  it('id válido consulta tmdbFind com o código e devolve o resultado', async () => {
    const m = { imdbId: 'tt1124373', tmdb, season: null, episode: null, episodeName: null };
    apiCall.mockResolvedValue(m);
    expect(await resolveImdb('https://www.imdb.com/pt/title/tt1124373/')).toEqual({ ok: true, imdbId: 'tt1124373', match: m });
    expect(apiCall).toHaveBeenCalledWith('tmdbFind', { params: { imdbId: 'tt1124373' } });
  });
  it('erro da API vira a mensagem dela', async () => {
    apiCall.mockRejectedValue(new Error('O TMDB não conhece esse id'));
    expect(await resolveImdb('tt9999999')).toEqual({ ok: false, message: 'O TMDB não conhece esse id' });
  });
});
