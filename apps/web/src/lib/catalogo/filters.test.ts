import { describe, expect, it } from 'vitest';
import { DEFAULT_FILTERS, fromQuery, toQuery, type Filters } from './filters';

describe('filtros do catálogo ↔ query string', () => {
  const full: Filters = { kind: 'series', genre: 3, tag: null, year: 2023, q: 'jogos' };

  it('gera a query na ordem tipo, genero, ano, q', () => {
    expect(toQuery(full)).toBe('?tipo=series&genero=3&ano=2023&q=jogos');
  });
  it('volta ao mesmo objeto', () => {
    expect(fromQuery(toQuery(full))).toEqual(full);
  });
  it('filtros padrão não geram query', () => {
    expect(toQuery(DEFAULT_FILTERS)).toBe('');
  });
  it('codifica acentos e espaços e volta igual', () => {
    const f: Filters = { kind: 'all', genre: 7, tag: 12, year: null, q: 'a b&c' };
    expect(fromQuery(toQuery(f))).toEqual(f);
  });
  it('a tag vai em ?tag= pelo id', () => {
    expect(toQuery({ ...DEFAULT_FILTERS, tag: 4 })).toBe('?tag=4');
    expect(fromQuery('?tag=4').tag).toBe(4);
    expect(fromQuery('').tag).toBeNull();
  });
  it('valores inválidos na URL caem no padrão', () => {
    expect(fromQuery('?tipo=podcast&ano=abc&genero=&q=%20')).toEqual(DEFAULT_FILTERS);
    expect(fromQuery('?tipo=anime&genero=Drama&tag=0')).toEqual(DEFAULT_FILTERS);
    expect(fromQuery('?ano=1800')).toEqual(DEFAULT_FILTERS);
    expect(fromQuery('?ano=20.5')).toEqual(DEFAULT_FILTERS);
  });
});
