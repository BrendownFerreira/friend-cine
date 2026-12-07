import type { CollectionItem } from '@friend-cine/shared';
import { describe, expect, it } from 'vitest';
import { byRelease, moveItem, toItemsInput } from './items';

// só os campos que as contas leem
const title = (id: number, year: number | null = null, role = 'main') => ({ type: 'title', role, position: 0, title: { id, year } }) as unknown as CollectionItem;
const child = (id: number, role = 'spinoff') => ({ type: 'collection', role, position: 0, collection: { id } }) as unknown as CollectionItem;
const ids = (items: CollectionItem[]) => items.map((i) => (i.type === 'title' ? i.title.id : `c${i.collection.id}`));

describe('byRelease', () => {
  it('2015, sem ano e 2012 viram 2012, 2015, sem ano', () => {
    expect(ids(byRelease([title(1, 2015), title(2), title(3, 2012)]))).toEqual([3, 1, 2]);
  });
  it('mesmo ano e sem ano mantêm a ordem da história', () => {
    expect(ids(byRelease([title(1), title(2, 2010), title(3), title(4, 2010)]))).toEqual([2, 4, 1, 3]);
  });
  it('coleção filha usa o menor ano dela; sem ano conhecido vai para o fim', () => {
    expect(ids(byRelease([child(8), title(1, 2015), child(9)], { 9: 2001 }))).toEqual(['c9', 1, 'c8']);
  });
  it('não muda a lista recebida', () => {
    const items = [title(1, 2015), title(2, 2012)];
    byRelease(items);
    expect(ids(items)).toEqual([1, 2]);
  });
});

describe('moveItem', () => {
  it('desce o 1º e sobe uma coleção filha', () => {
    expect(ids(moveItem([title(1), title(2)], 0, 1))).toEqual([2, 1]);
    expect(ids(moveItem([title(1), title(2), child(9)], 2, -1))).toEqual([1, 'c9', 2]);
  });
  it('no limite não muda: subir o 1º, descer o último, índice fora da lista', () => {
    const items = [title(1), child(9), title(2)];
    expect(moveItem(items, 0, -1)).toBe(items);
    expect(moveItem(items, 2, 1)).toBe(items);
    expect(moveItem(items, -1, 1)).toBe(items);
    expect(moveItem(items, 3, -1)).toBe(items);
    expect(ids(items)).toEqual([1, 'c9', 2]);
  });
  it('não muda a lista recebida', () => {
    const items = [title(1), title(2)];
    moveItem(items, 0, 1);
    expect(ids(items)).toEqual([1, 2]);
  });
});

describe('toItemsInput', () => {
  it('leva o papel de cada item, na ordem', () => {
    expect(toItemsInput([title(4, 2012, 'prequel'), child(9, 'spinoff'), title(5)])).toEqual([
      { titleId: 4, role: 'prequel' },
      { collectionId: 9, role: 'spinoff' },
      { titleId: 5, role: 'main' },
    ]);
  });
});
