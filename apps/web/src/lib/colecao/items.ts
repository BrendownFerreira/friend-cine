import type { CollectionItem, CollectionKind, CollectionRole } from '@friend-cine/shared';

/** Nome do tipo na tela, no singular e no plural (os grupos da página Coleções). */
export const KIND_LABELS: Record<CollectionKind, { one: string; many: string }> = {
  universe: { one: 'Universo', many: 'Universos' },
  franchise: { one: 'Franquia', many: 'Franquias' },
  saga: { one: 'Saga', many: 'Sagas' },
  theme: { one: 'Coleção temática', many: 'Coleções temáticas' },
  studio: { one: 'Estúdio', many: 'Estúdios' },
};

/** Chave única do item entre títulos e coleções filhas (ids das duas tabelas se repetem). */
export const itemKey = (i: CollectionItem): string => (i.type === 'title' ? `t${i.title.id}` : `c${i.collection.id}`);

/**
 * Ordem de lançamento: pelo ano do título, ou pelo menor ano da coleção filha (`childYears`, que a tela
 * calcula dos títulos dela); sem ano vai para o fim, e empate fica na ordem da história.
 */
export function byRelease(items: CollectionItem[], childYears: Record<number, number | null> = {}): CollectionItem[] {
  const year = (i: CollectionItem) => (i.type === 'title' ? i.title.year : childYears[i.collection.id]) ?? Infinity;
  // sort é estável; Infinity - Infinity dá NaN, e o `|| 0` o trata como empate
  return [...items].sort((a, b) => year(a) - year(b) || 0);
}

/** Troca o item com o vizinho; no limite (ou com índice fora da lista) devolve a mesma lista. */
export function moveItem(items: CollectionItem[], index: number, delta: -1 | 1): CollectionItem[] {
  const to = index + delta;
  if (index < 0 || to < 0 || index >= items.length || to >= items.length) return items;
  const out = [...items];
  [out[index], out[to]] = [out[to]!, out[index]!];
  return out;
}

/** Corpo de `updateCollection.items`: os itens na ordem, cada um com o papel. */
export const toItemsInput = (items: CollectionItem[]): ((({ titleId: number } | { collectionId: number }) & { role: CollectionRole })[]) =>
  items.map((i) => (i.type === 'title' ? { titleId: i.title.id, role: i.role } : { collectionId: i.collection.id, role: i.role }));
