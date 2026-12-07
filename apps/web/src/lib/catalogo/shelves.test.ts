import type { Category, TitleListItem } from '@friend-cine/shared';
import { describe, expect, it } from 'vitest';
import { categoryShelves } from './shelves';

const cat = (id: number, slug: string, position: number) => ({ id, slug, name: slug, names: {}, position, count: 0 }) satisfies Category;
const title = (id: number, ...categoryIds: number[]) => ({ id, name: `T${id}`, categories: categoryIds.map((c) => ({ id: c, slug: `c${c}`, name: `c${c}` })) }) as unknown as TitleListItem;

describe('prateleiras por categoria', () => {
  it('uma prateleira por categoria, na ordem de position, só as com título', () => {
    const doc = cat(2, 'documentario', 0);
    const anime = cat(1, 'anime', 1);
    const vazia = cat(3, 'reality', 2);
    const shelves = categoryShelves([title(1, 1), title(2, 1), title(3, 2)], [anime, vazia, doc]);
    expect(shelves.map((s) => s.category.slug)).toEqual(['documentario', 'anime']);
    expect(shelves[1]!.items.map((t) => t.id)).toEqual([1, 2]);
  });
  it('título em duas categorias aparece nas duas, na ordem em que veio', () => {
    const shelves = categoryShelves([title(5, 1, 2), title(6, 2)], [cat(1, 'a', 0), cat(2, 'b', 1)]);
    expect(shelves.map((s) => s.items.map((t) => t.id))).toEqual([[5], [5, 6]]);
  });
  it('sem títulos ou sem categorias não há prateleira', () => {
    expect(categoryShelves([], [cat(1, 'a', 0)])).toEqual([]);
    expect(categoryShelves([title(1, 1)], [])).toEqual([]);
  });
});
