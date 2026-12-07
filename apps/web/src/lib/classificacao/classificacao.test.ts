import type { Genre } from '@friend-cine/shared';
import { describe, expect, it } from 'vitest';
import { countLabel, genreRows, matchesName, namesFrom, neighbourId, otherNames, parentChoices, tabTarget } from './classificacao';

const g = (id: number, name: string, parentId: number | null = null, categoryId: number | null = null): Genre => ({
  id, slug: null, name, names: { 'pt-BR': name }, parentId, categoryId, tmdbGenreId: null, count: 0,
});
const all = [g(1, 'Drama'), g(2, 'Fantasia'), g(3, 'Isekai', 2), g(4, 'Aventura'), g(5, 'Épico', 3)];

describe('namesFrom', () => {
  it('junta pt-BR e en, aparando espaços, e tira o idioma que ficou vazio', () => {
    expect(namesFrom({}, ' Verão ', 'Summer')).toEqual({ names: { 'pt-BR': 'Verão', en: 'Summer' } });
    expect(namesFrom({ 'pt-BR': 'Verão', en: 'Summer' }, 'Verão', '  ')).toEqual({ names: { 'pt-BR': 'Verão' } });
  });
  it('mantém os nomes de outros idiomas que a tela não edita', () => {
    expect(namesFrom({ 'pt-BR': 'A', ja: 'ア' }, 'B', '')).toEqual({ names: { 'pt-BR': 'B', ja: 'ア' } });
  });
  it('recusa sem nome nenhum e acima de 100 caracteres', () => {
    expect(namesFrom({}, ' ', '')).toEqual({ error: 'Escreva o nome em pt-BR ou em en.' });
    expect(namesFrom({}, 'a'.repeat(101), '')).toEqual({ error: 'O nome em pt-BR passa de 100 caracteres.' });
    expect(namesFrom({}, '', 'a'.repeat(101))).toEqual({ error: 'O nome em en passa de 100 caracteres.' });
    expect(namesFrom({}, 'a'.repeat(100), '')).toHaveProperty('names');
  });
});

describe('otherNames', () => {
  it('mostra os nomes que não são o exibido', () => {
    expect(otherNames({ 'pt-BR': 'Verão', en: 'Summer' }, 'Verão')).toEqual([{ lang: 'en', text: 'Summer' }]);
    expect(otherNames({ en: 'Summer' }, 'Summer')).toEqual([]);
  });
});

describe('genreRows', () => {
  it('põe cada filho logo abaixo do pai, com a profundidade, irmãos em ordem de nome', () => {
    expect(genreRows(all).map((r) => [r.genre.name, r.depth])).toEqual([
      ['Aventura', 0], ['Drama', 0], ['Fantasia', 0], ['Isekai', 1], ['Épico', 2],
    ]);
  });
  it('gênero com pai que não está na lista vai para o nível principal, e ciclo não trava', () => {
    expect(genreRows([g(1, 'Solto', 99)]).map((r) => r.depth)).toEqual([0]);
    const ciclo = [g(1, 'A', 2), g(2, 'B', 1)];
    expect(genreRows(ciclo)).toHaveLength(2);
  });
});

describe('parentChoices', () => {
  it('tira o próprio gênero e os descendentes (a API recusa o ciclo)', () => {
    expect(parentChoices(all, 2).map((x) => x.name)).toEqual(['Aventura', 'Drama']);
    expect(parentChoices(all, 4).map((x) => x.name)).toEqual(['Drama', 'Fantasia', 'Isekai', 'Épico']);
  });
});

describe('matchesName e countLabel', () => {
  it('filtro sem acento e sem caixa, em qualquer idioma', () => {
    expect(matchesName({ 'pt-BR': 'Verão', en: 'Summer' }, 'VERAO')).toBe(true);
    expect(matchesName({ 'pt-BR': 'Verão', en: 'Summer' }, 'summ')).toBe(true);
    expect(matchesName({ 'pt-BR': 'Verão' }, 'inverno')).toBe(false);
    expect(matchesName({ 'pt-BR': 'Verão' }, '  ')).toBe(true);
  });
  it('conta títulos no singular e no plural, e diz quando não há', () => {
    expect(countLabel(0)).toBe('Sem títulos');
    expect(countLabel(1)).toBe('1 título');
    expect(countLabel(3)).toBe('3 títulos');
  });
});

describe('tabTarget', () => {
  it('setas andam com volta nas pontas, Home e End vão às pontas', () => {
    expect(tabTarget('ArrowRight', 0, 3)).toBe(1);
    expect(tabTarget('ArrowRight', 2, 3)).toBe(0);
    expect(tabTarget('ArrowLeft', 0, 3)).toBe(2);
    expect(tabTarget('Home', 2, 3)).toBe(0);
    expect(tabTarget('End', 0, 3)).toBe(2);
  });
  it('outras teclas e atalhos do navegador (Alt+Esquerda, Ctrl+Home) passam', () => {
    expect(tabTarget('Enter', 0, 3)).toBeNull();
    expect(tabTarget('ArrowLeft', 1, 3, { altKey: true })).toBeNull();
    expect(tabTarget('Home', 1, 3, { ctrlKey: true })).toBeNull();
    expect(tabTarget('ArrowRight', 1, 3, { metaKey: true })).toBeNull();
  });
});

describe('neighbourId', () => {
  it('depois de apagar, o foco vai à linha seguinte, ou à anterior se era a última', () => {
    expect(neighbourId([4, 5, 6], 5)).toBe(6);
    expect(neighbourId([4, 5, 6], 6)).toBe(5);
    expect(neighbourId([4, 5, 6], 4)).toBe(5);
  });
  it('sem outra linha, ou id fora da lista, não há vizinho', () => {
    expect(neighbourId([4], 4)).toBeNull();
    expect(neighbourId([4, 5], 9)).toBeNull();
  });
});
