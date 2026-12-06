import { describe, expect, it } from 'vitest';
import { DEFAULT_FILTERS, fromQuery, toQuery, type Filters } from './filters';

describe('filtros do catálogo ↔ query string', () => {
  const full: Filters = { kind: 'series', genre: 'Drama', year: 2023, q: 'jogos' };

  it('gera a query na ordem tipo, genero, ano, q', () => {
    expect(toQuery(full)).toBe('?tipo=series&genero=Drama&ano=2023&q=jogos');
  });
  it('volta ao mesmo objeto', () => {
    expect(fromQuery(toQuery(full))).toEqual(full);
  });
  it('filtros padrão não geram query', () => {
    expect(toQuery(DEFAULT_FILTERS)).toBe('');
  });
  it('codifica acentos e espaços e volta igual', () => {
    const f: Filters = { kind: 'all', genre: 'Ficção científica', year: null, q: 'a b&c' };
    expect(fromQuery(toQuery(f))).toEqual(f);
  });
  it('valores inválidos na URL caem no padrão', () => {
    expect(fromQuery('?tipo=podcast&ano=abc&genero=&q=%20')).toEqual(DEFAULT_FILTERS);
    expect(fromQuery('?ano=1800')).toEqual(DEFAULT_FILTERS);
    expect(fromQuery('?ano=20.5')).toEqual(DEFAULT_FILTERS);
  });
});
