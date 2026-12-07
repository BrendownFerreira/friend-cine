import type { CollectionItem } from '@friend-cine/shared';
import { describe, expect, it } from 'vitest';
import { moveTitle } from './collection-view';

// só os campos que a conta lê
const title = (id: number) => ({ type: 'title', role: 'main', position: 0, title: { id } }) as unknown as CollectionItem;
const child = (id: number) => ({ type: 'collection', role: 'spinoff', position: 0, collection: { id } }) as unknown as CollectionItem;
const ids = (items: CollectionItem[]) => items.map((i) => (i.type === 'title' ? i.title.id : `c${i.collection.id}`));

describe('moveTitle', () => {
  it('2 títulos, desce o 1º', () => {
    expect(ids(moveTitle([title(1), title(2)], 0, 1))).toEqual([2, 1]);
  });
  it('3 títulos com uma coleção filha no meio, sobe o 3º: a coleção fica no lugar', () => {
    expect(ids(moveTitle([title(1), title(2), child(9), title(3)], 2, -1))).toEqual([1, 3, 'c9', 2]);
  });
  it('não muda a lista recebida', () => {
    const items = [title(1), title(2)];
    moveTitle(items, 0, 1);
    expect(ids(items)).toEqual([1, 2]);
  });
});
