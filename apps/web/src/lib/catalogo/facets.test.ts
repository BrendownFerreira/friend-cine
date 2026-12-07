import type { Category, Genre } from '@friend-cine/shared';
import { describe, expect, it } from 'vitest';
import { DEFAULT_FILTERS } from './filters';
import { categoryChoices, genreChoices, pickCategory, tagChoices } from './facets';

const genre = (id: number, name: string, extra: Partial<Genre> = {}): Genre => ({ id, slug: null, name, names: {}, parentId: null, categoryId: null, tmdbGenreId: null, count: 0, ...extra });
const category = (id: number, slug: string, count: number): Category => ({ id, slug, name: slug, names: {}, position: id, count });

describe('opções dos filtros do catálogo', () => {
  const genres = [
    genre(1, 'Fantasia', { count: 0 }),
    genre(2, 'Isekai', { parentId: 1, categoryId: 10, count: 3 }),
    genre(3, 'Natureza', { categoryId: 20, count: 2 }),
    genre(4, 'Drama', { count: 5 }),
    genre(5, 'Vazio', { count: 0 }),
  ];
  it('gênero sem título direto fica se um filho tem; vazio some; ordem por rótulo da árvore', () => {
    expect(genreChoices(genres, '', [], null).map((c) => c.label)).toEqual(['Drama', 'Fantasia', 'Fantasia › Isekai', 'Natureza']);
  });
  it('com categoria só os gêneros livres ou presos a ela', () => {
    const cats = [category(10, 'anime', 1), category(20, 'documentario', 1)];
    expect(genreChoices(genres, 'anime', cats, null).map((c) => c.label)).toEqual(['Drama', 'Fantasia', 'Fantasia › Isekai']);
  });
  it('o gênero escolhido continua na lista mesmo vazio ou fora da categoria', () => {
    expect(genreChoices(genres, '', [], 5).map((c) => c.id)).toContain(5);
  });
  it('etiquetas só com título, mais a escolhida', () => {
    const tags = [{ id: 1, name: 'b', count: 2 }, { id: 2, name: 'a', count: 0 }, { id: 3, name: 'c', count: 1 }];
    expect(tagChoices(tags, null).map((c) => c.id)).toEqual([1, 3]);
    expect(tagChoices(tags, 2).map((c) => c.id)).toEqual([2, 1, 3]);
  });
  it('categorias só com título, mais a escolhida', () => {
    const cats = [category(1, 'anime', 2), category(2, 'reality', 0)];
    expect(categoryChoices(cats, '').map((c) => c.slug)).toEqual(['anime']);
    expect(categoryChoices(cats, 'reality').map((c) => c.slug)).toEqual(['anime', 'reality']);
  });
  it('trocar de categoria solta o gênero preso a outra categoria', () => {
    const cats = [category(10, 'anime', 1), category(20, 'documentario', 1)];
    const f = { ...DEFAULT_FILTERS, category: 'anime', genre: 2 };
    expect(pickCategory(f, 'documentario', genres, cats).genre).toBeNull();
    expect(pickCategory({ ...f, genre: 4 }, 'documentario', genres, cats)).toMatchObject({ category: 'documentario', genre: 4 });
    expect(pickCategory(f, '', genres, cats)).toMatchObject({ category: '', genre: 2 });
  });
});
