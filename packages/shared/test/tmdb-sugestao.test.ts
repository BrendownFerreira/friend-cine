import { describe, expect, it } from 'vitest';
import { suggestFromTmdb } from '../src/rules/tmdb-sugestao.js';

describe('suggestFromTmdb', () => {
  it('animação japonesa sugere anime', () => {
    expect(suggestFromTmdb([16, 10759], 'ja')).toEqual({ genreSlugs: ['animacao', 'acao', 'aventura'], categorySlugs: ['anime'] });
  });
  it('animação de outro idioma não sugere anime', () => {
    expect(suggestFromTmdb([16], 'en').categorySlugs).toEqual([]);
  });
  it('reality vira categoria', () => {
    expect(suggestFromTmdb([10764], 'pt')).toEqual({ genreSlugs: [], categorySlugs: ['reality'] });
  });
  it('id sem destino some', () => {
    expect(suggestFromTmdb([10770], null)).toEqual({ genreSlugs: [], categorySlugs: [] });
  });
});
