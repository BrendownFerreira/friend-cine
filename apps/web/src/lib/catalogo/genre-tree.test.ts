import type { Genre } from '@friend-cine/shared';
import { describe, expect, it } from 'vitest';
import { genreLabel, genreOptions } from './genre-tree';

const g = (id: number, name: string, extra: Partial<Genre> = {}): Genre => ({
  id, slug: null, name, names: { 'pt-BR': name }, parentId: null, categoryId: null, tmdbGenreId: null, count: 0, ...extra,
});
const ANIME = 5;
const all = [g(1, 'Ação'), g(2, 'Fantasia'), g(3, 'Isekai', { parentId: 2, categoryId: ANIME }), g(4, 'Drama')];

describe('genreLabel', () => {
  it('mostra o pai antes do gênero', () => {
    expect(genreLabel(all[2]!, all)).toBe('Fantasia › Isekai');
  });
  it('sem pai, só o nome', () => {
    expect(genreLabel(all[0]!, all)).toBe('Ação');
  });
  it('pai que não está na lista não derruba o rótulo', () => {
    expect(genreLabel(g(9, 'Órfão', { parentId: 99 }), all)).toBe('Órfão');
  });
});

describe('genreOptions', () => {
  it('filtra pela categoria: sem categoria o preso a anime fica de fora', () => {
    const ids = genreOptions(all, []).map((x) => x.id);
    expect(ids).toContain(1);
    expect(ids).not.toContain(3);
  });
  it('com a categoria dada, entram os dela e os livres', () => {
    expect(genreOptions(all, [ANIME]).map((x) => x.id)).toContain(3);
    expect(genreOptions(all, [ANIME]).map((x) => x.id)).toContain(1);
  });
  it('sai em ordem de rótulo', () => {
    expect(genreOptions(all, [ANIME]).map((x) => genreLabel(x, all))).toEqual(['Ação', 'Drama', 'Fantasia', 'Fantasia › Isekai']);
  });
});
