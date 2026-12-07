import type { CollectionItem } from '@friend-cine/shared';

/** Sobe ou desce o título da posição `index` (contada só entre os títulos); as coleções filhas ficam no lugar. */
export function moveTitle(items: CollectionItem[], index: number, by: -1 | 1): CollectionItem[] {
  // a fila dos títulos na ordem nova; depois cada vaga de título recebe o próximo da fila
  const queue = items.filter((i) => i.type === 'title');
  const [moved] = queue.splice(index, 1);
  if (!moved) return items;
  queue.splice(index + by, 0, moved);
  let k = 0;
  return items.map((i) => (i.type === 'title' ? queue[k++]! : i));
}
