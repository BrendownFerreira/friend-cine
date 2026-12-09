import { describe, expect, it } from 'vitest';
import { filterTitles, NO_QUALITY, qualityChoices } from './titles-list';

const items = [{ quality: '1080p' }, { quality: '4K' }, { quality: null }, { quality: '720p' }, { quality: '1080p' }, { quality: '8K' }];

describe('lista de títulos da administração', () => {
  it('as qualidades vêm sem repetir, da melhor para a pior, e as desconhecidas por último', () => {
    expect(qualityChoices(items)).toEqual(['4K', '1080p', '720p', '8K']);
    expect(qualityChoices([])).toEqual([]);
  });
  it('filtra por qualidade, inclusive "sem qualidade"', () => {
    expect(filterTitles(items, '1080p', 'all')).toHaveLength(2);
    expect(filterTitles(items, NO_QUALITY, 'all')).toEqual([{ quality: null }]);
    expect(filterTitles(items, '', 'all')).toHaveLength(6);
  });
  it('filtra pela versão pronta e combina com a qualidade', () => {
    expect(filterTitles(items, '', 'ready')).toHaveLength(5);
    expect(filterTitles(items, '', 'none')).toEqual([{ quality: null }]);
    expect(filterTitles(items, '4K', 'none')).toEqual([]);
    expect(filterTitles(items, '4K', 'ready')).toEqual([{ quality: '4K' }]);
  });
});
