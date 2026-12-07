// Semente de categorias e gêneros e o mapa do TMDB para os eixos do catálogo. A migração 0004 grava esta mesma
// semente (com os ids na ordem das listas); o teste db.migracao-0004 confere que as duas batem.

export type SementeCategoria = { slug: string; ptBR: string; en: string };
export type SementeGenero = { slug: string; ptBR: string; en: string; tmdbGenreId: number | null; parent: string | null; category: string | null };

export const SEMENTE_CATEGORIAS: readonly SementeCategoria[] = [
  { slug: 'anime', ptBR: 'Anime', en: 'Anime' },
  { slug: 'documentario', ptBR: 'Documentário', en: 'Documentary' },
  { slug: 'infantil', ptBR: 'Infantil', en: 'Kids' },
  { slug: 'reality', ptBR: 'Reality', en: 'Reality' },
  { slug: 'talk-show', ptBR: 'Talk show', en: 'Talk show' },
  { slug: 'novela', ptBR: 'Novela', en: 'Soap' },
  { slug: 'stand-up', ptBR: 'Stand-up', en: 'Stand-up comedy' },
];

const geral = (slug: string, ptBR: string, en: string, tmdbGenreId: number | null): SementeGenero => ({ slug, ptBR, en, tmdbGenreId, parent: null, category: null });
const de = (category: string, slug: string, ptBR: string, en: string, parent: string | null = null): SementeGenero => ({ slug, ptBR, en, tmdbGenreId: null, parent, category });

// pais antes dos filhos
export const SEMENTE_GENEROS: readonly SementeGenero[] = [
  geral('acao', 'Ação', 'Action', 28),
  geral('aventura', 'Aventura', 'Adventure', 12),
  geral('animacao', 'Animação', 'Animation', 16),
  geral('comedia', 'Comédia', 'Comedy', 35),
  geral('crime', 'Crime', 'Crime', 80),
  geral('drama', 'Drama', 'Drama', 18),
  geral('familia', 'Família', 'Family', 10751),
  geral('fantasia', 'Fantasia', 'Fantasy', 14),
  geral('historia', 'História', 'History', 36),
  geral('terror', 'Terror', 'Horror', 27),
  geral('musica', 'Música', 'Music', 10402),
  geral('misterio', 'Mistério', 'Mystery', 9648),
  geral('romance', 'Romance', 'Romance', 10749),
  geral('ficcao-cientifica', 'Ficção científica', 'Science Fiction', 878),
  geral('thriller', 'Thriller', 'Thriller', 53),
  geral('guerra', 'Guerra', 'War', 10752),
  geral('faroeste', 'Faroeste', 'Western', 37),
  geral('politica', 'Política', 'Politics', null),
  de('anime', 'isekai', 'Isekai', 'Isekai', 'fantasia'),
  de('anime', 'mecha', 'Mecha', 'Mecha', 'ficcao-cientifica'),
  de('anime', 'shounen', 'Shounen', 'Shounen'),
  de('anime', 'shoujo', 'Shoujo', 'Shoujo'),
  de('anime', 'seinen', 'Seinen', 'Seinen'),
  de('anime', 'slice-of-life', 'Slice of life', 'Slice of life'),
  de('anime', 'mahou-shoujo', 'Mahou shoujo', 'Mahou shoujo', 'fantasia'),
  de('documentario', 'natureza', 'Natureza', 'Nature'),
  de('documentario', 'true-crime', 'True crime', 'True crime', 'crime'),
  de('documentario', 'biografia', 'Biografia', 'Biography'),
  de('documentario', 'esporte', 'Esporte', 'Sports'),
];

const nada = { genres: [], categories: [] };

/** Ids do TMDB que não viram um gênero só: viram vários gêneros, uma categoria ou nada. */
export const TMDB_GENERO_ESPECIAL: Readonly<Record<number, { genres: string[]; categories: string[] }>> = {
  10759: { genres: ['acao', 'aventura'], categories: [] },
  10765: { genres: ['ficcao-cientifica', 'fantasia'], categories: [] },
  10768: { genres: ['guerra', 'politica'], categories: [] },
  10762: { genres: [], categories: ['infantil'] },
  10764: { genres: [], categories: ['reality'] },
  10767: { genres: [], categories: ['talk-show'] },
  10766: { genres: [], categories: ['novela'] },
  99: { genres: [], categories: ['documentario'] },
  10763: nada,
  10770: nada,
};

const t = TMDB_GENERO_ESPECIAL;

/** Nomes que o banco de hoje guarda em title_genres e que não viram o gênero de mesmo nome. */
export const NOME_DE_GENERO_ANTIGO: Readonly<Record<string, { genres: string[]; categories: string[] }>> = {
  'Action & Adventure': t[10759]!,
  'Sci-Fi & Fantasy': t[10765]!,
  'War & Politics': t[10768]!,
  Kids: t[10762]!,
  Reality: t[10764]!,
  Talk: t[10767]!,
  Soap: t[10766]!,
  News: t[10763]!,
  Documentário: t[99]!,
  Documentary: t[99]!,
  'Cinema TV': t[10770]!,
  'TV Movie': t[10770]!,
};
