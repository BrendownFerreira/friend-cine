/** Mensagens do id do IMDb forçado na Entrada (desenho de 2026-12-08). */
export const IMDB_INVALID = 'Cole um id do IMDb (tt…) ou o endereço da página do título';
export const IMDB_UNKNOWN = 'O TMDB não conhece esse id';

/** O id do IMDb (`tt` e 7 a 10 dígitos), sozinho ou dentro de um texto como o endereço da página; em minúsculas. */
export function parseImdbId(text: string): string | null {
  const m = /(?<![\p{L}\d])tt(\d{7,10})(?!\d)/iu.exec(text);
  return m ? `tt${m[1]}` : null;
}
