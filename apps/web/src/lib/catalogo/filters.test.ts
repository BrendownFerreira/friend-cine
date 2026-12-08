import { describe, expect, it } from 'vitest';
import { DEFAULT_FILTERS, fromQuery, personHref, toQuery, type Filters } from './filters';

describe('filtros do catálogo ↔ query string', () => {
  const full: Filters = { kind: 'series', category: '', genre: 3, tag: null, person: null, year: 2023, q: 'jogos' };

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
    const f: Filters = { kind: 'all', category: 'stand-up', genre: 7, tag: 12, person: 5, year: null, q: 'a b&c' };
    expect(fromQuery(toQuery(f))).toEqual(f);
  });
  it('a tag vai em ?tag= pelo id', () => {
    expect(toQuery({ ...DEFAULT_FILTERS, tag: 4 })).toBe('?tag=4');
    expect(fromQuery('?tag=4').tag).toBe(4);
    expect(fromQuery('').tag).toBeNull();
  });
  it('a pessoa vai em ?pessoa= pelo id e combina com os outros filtros', () => {
    expect(toQuery({ ...DEFAULT_FILTERS, kind: 'movie', person: 3, q: 'rua' })).toBe('?tipo=movie&pessoa=3&q=rua');
    expect(fromQuery('?pessoa=3&genero=2')).toEqual({ ...DEFAULT_FILTERS, person: 3, genre: 2 });
    expect(fromQuery('?pessoa=abc').person).toBeNull();
    expect(fromQuery('?pessoa=-1').person).toBeNull();
    expect(personHref(7)).toBe('/catalogo?pessoa=7');
  });
  it('toQuery com categoria e ids', () => {
    expect(toQuery({ ...DEFAULT_FILTERS, category: 'anime', genre: 12, tag: 7 })).toBe('?categoria=anime&genero=12&tag=7');
  });
  it('fromQuery lê a categoria pelo slug', () => {
    expect(fromQuery('?categoria=anime').category).toBe('anime');
  });
  it('fromQuery ignora id inválido', () => {
    expect(fromQuery('?genero=abc').genre).toBeNull();
    expect(fromQuery('?genero=Drama').genre).toBeNull();
    expect(fromQuery('?categoria=An%20ime%2F..').category).toBe('');
  });
  it('valores inválidos na URL caem no padrão', () => {
    expect(fromQuery('?tipo=podcast&ano=abc&genero=&q=%20')).toEqual(DEFAULT_FILTERS);
    expect(fromQuery('?tipo=anime&genero=Drama&tag=0')).toEqual(DEFAULT_FILTERS);
    expect(fromQuery('?ano=1800')).toEqual(DEFAULT_FILTERS);
    expect(fromQuery('?ano=20.5')).toEqual(DEFAULT_FILTERS);
  });
});
