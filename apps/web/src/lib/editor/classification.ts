import type { CollectionKind, CollectionRole, Tag, Title } from '@friend-cine/shared';
import { sameChip } from '../ui/chips';

/** As quatro listas de classificação do formulário de editar. O ChipInput trabalha com rótulos; aqui ficam os dados. */
export type GenreField = number | { name: string };
export type TagField = { id: number; name: string } | { tmdbKeywordId: number; name: string } | { name: string };
export type CollectionField =
  | { id: number; name: string; role: CollectionRole }
  | { tmdbId: number; name: string; posterPath: string | null; backdropPath: string | null }
  | { name: string; kind: CollectionKind };
export type Lists = { categories: number[]; genres: GenreField[]; tags: TagField[]; collections: CollectionField[] };

export const ROLE_LABELS: Record<CollectionRole, string> = {
  main: 'Principal',
  prequel: 'Prelúdio',
  sequel: 'Continuação',
  spinoff: 'Derivado',
  special: 'Especial',
  crossover: 'Crossover',
  related: 'Relacionado',
};

export const listsFrom = (t: Title): Lists => ({
  categories: t.categories.map((c) => c.id),
  genres: t.genres.map((g) => g.id),
  tags: t.tags.map(({ id, name }) => ({ id, name })),
  collections: t.collections.map(({ id, name, role }) => ({ id, name, role })),
});

/** Só vão no pedido as listas que mudaram: editor aberto há tempo não regrava o que outra pessoa mudou. */
export function listsBody(f: Lists, base: Lists) {
  const changed = (k: keyof Lists) => JSON.stringify(f[k]) !== JSON.stringify(base[k]);
  return {
    ...(changed('categories') && { categories: f.categories }),
    ...(changed('genres') && { genres: f.genres }),
    ...(changed('tags') && { tags: f.tags.map((t) => ('id' in t ? { id: t.id } : t)) }),
    ...(changed('collections') && {
      collections: f.collections.map((c) => ('id' in c ? { id: c.id, role: c.role } : c)),
    }),
  };
}

/** O TMDB sugere, o dono confirma: entra o que faltava, nada do que ele já pôs sai. */
export function applySuggestion(f: Lists, d: { suggested: { categoryIds: number[]; genreIds: number[] } }): Lists {
  const add = <T>(have: T[], more: T[]) => [...have, ...more.filter((x) => !have.includes(x))];
  return { ...f, categories: add(f.categories, d.suggested.categoryIds), genres: add(f.genres, d.suggested.genreIds) };
}

type Keyword = { tmdbId: number; name: string; tagId: number | null; tagName: string | null };

/** Palavra-chave ligada a uma tag entra como a tag; sem ligação, entra com o id dela e o nome em inglês. */
export const keywordField = (k: Keyword): TagField =>
  k.tagId !== null ? { id: k.tagId, name: k.tagName ?? k.name } : { tmdbKeywordId: k.tmdbId, name: k.name };

/** Palavras-chave que ainda não são tag do título, sem repetir. */
export function pendingKeywords(keywords: Keyword[], tags: TagField[]): Keyword[] {
  const taken = (k: Keyword) =>
    tags.some((t) => ('id' in t && t.id === k.tagId) || ('tmdbKeywordId' in t && t.tmdbKeywordId === k.tmdbId) || sameChip(t.name, k.tagName ?? k.name));
  return keywords.filter((k, i) => !taken(k) && keywords.findIndex((o) => o.tmdbId === k.tmdbId) === i);
}

/** Sugestões do campo de tags: as com título e as que casam com palavra-chave do TMDB do título. */
export const tagChoices = (all: Tag[], keywords: Keyword[]): Tag[] =>
  all.filter((t) => t.count > 0 || keywords.some((k) => k.tagId === t.id));

/** Rótulos escolhidos no campo viram dados: o que já estava fica como estava, o que é novo passa por `make`. */
export const reconcile = <T>(labels: string[], current: T[], labelOf: (x: T) => string, make: (label: string) => T): T[] =>
  labels.map((l) => current.find((x) => labelOf(x) === l) ?? make(l));
