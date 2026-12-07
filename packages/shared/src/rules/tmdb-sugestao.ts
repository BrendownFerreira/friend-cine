import { SEMENTE_GENEROS, TMDB_GENERO_ESPECIAL } from './taxonomia.js';

const ID_ANIMACAO = 16;

/** Slugs sugeridos a partir dos gêneros do TMDB e do idioma original. Id sem destino no catálogo some. */
export function suggestFromTmdb(genreIds: number[], originalLanguage: string | null): { genreSlugs: string[]; categorySlugs: string[] } {
  const genreSlugs: string[] = [];
  const categorySlugs: string[] = [];
  const add = (lista: string[], slug: string) => { if (!lista.includes(slug)) lista.push(slug); };
  for (const id of genreIds) {
    const especial = TMDB_GENERO_ESPECIAL[id];
    if (especial) {
      especial.genres.forEach((s) => add(genreSlugs, s));
      especial.categories.forEach((s) => add(categorySlugs, s));
      continue;
    }
    const genero = SEMENTE_GENEROS.find((g) => g.tmdbGenreId === id);
    if (genero) add(genreSlugs, genero.slug);
  }
  if (originalLanguage === 'ja' && genreIds.includes(ID_ANIMACAO)) add(categorySlugs, 'anime');
  return { genreSlugs, categorySlugs };
}
