import type { Category, TitleListItem } from '@friend-cine/shared';

/** Uma prateleira por categoria, na ordem de `position`; categoria sem título fica de fora. */
export function categoryShelves(titles: TitleListItem[], categories: Category[]): { category: Category; items: TitleListItem[] }[] {
  return categories
    .toSorted((a, b) => a.position - b.position)
    .map((category) => ({ category, items: titles.filter((t) => t.categories.some((c) => c.id === category.id)) }))
    .filter((s) => s.items.length > 0);
}
