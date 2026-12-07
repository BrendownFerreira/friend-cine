import type { Category, Genre } from '@friend-cine/shared';
import type { Filters } from './filters';
import { genreLabel } from './genre-tree';

const byLabel = (a: { label: string }, b: { label: string }) => a.label.localeCompare(b.label, 'pt-BR');

/** Categorias com título, na ordem delas; a escolhida fica mesmo vazia (o link continua mostrando o que filtra). */
export function categoryChoices(all: Category[], keep: string): { slug: string; label: string }[] {
  return all
    .filter((c) => c.count > 0 || c.slug === keep)
    .toSorted((a, b) => a.position - b.position)
    .map((c) => ({ slug: c.slug, label: c.name }));
}

/** Gêneros que cabem na categoria (ou todos) e têm título, ele mesmo ou um descendente; o escolhido fica sempre. */
export function genreChoices(all: Genre[], categorySlug: string, categories: Category[], keep: number | null): { id: number; label: string }[] {
  const categoryId = categories.find((c) => c.slug === categorySlug)?.id;
  const used = new Set<number>();
  for (const g of all.filter((x) => x.count > 0)) {
    for (let p: Genre | undefined = g; p && !used.has(p.id); p = all.find((x) => x.id === p!.parentId)) used.add(p.id);
  }
  return all
    .filter((g) => g.id === keep || (used.has(g.id) && (categoryId === undefined || g.categoryId === null || g.categoryId === categoryId)))
    .map((g) => ({ id: g.id, label: genreLabel(g, all) }))
    .sort(byLabel);
}

/** Etiquetas com título, por nome; a escolhida fica mesmo vazia. */
export function tagChoices(all: { id: number; name: string; count: number }[], keep: number | null): { id: number; label: string }[] {
  return all
    .filter((t) => t.count > 0 || t.id === keep)
    .map((t) => ({ id: t.id, label: t.name }))
    .sort(byLabel);
}

/** Troca a categoria e solta o gênero que está preso a outra (o filtro ficaria sem saída). */
export function pickCategory(f: Filters, slug: string, genres: Genre[], categories: Category[]): Filters {
  const categoryId = categories.find((c) => c.slug === slug)?.id;
  const bound = genres.find((g) => g.id === f.genre)?.categoryId ?? null;
  return { ...f, category: slug, genre: categoryId !== undefined && bound !== null && bound !== categoryId ? null : f.genre };
}
