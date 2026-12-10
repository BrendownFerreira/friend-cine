import type { Activity, Category, Collection, Episode, Genre, Playable, Season, Tag, Title, TitleCollectionRef } from '@friend-cine/shared';
import { IMAGES_PREFIX } from '@friend-cine/shared';
import type { Db } from '../db/index.js';
import type { MediaLink } from '../mediaserver/links.js';
import type {
  Prisma, Activity as ActivityRow, Category as CategoryRow, Collection as CollectionRow, Episode as EpisodeRow, Genre as GenreRow,
  Playable as PlayableRow, Season as SeasonRow, Title as TitleModel,
} from '../generated/mysql/client.js';
import { namesRecord, pickName } from './labels.js';

/** Cliente ou transação: o que as funções de escrita do catálogo aceitam. */
export type Tx = Prisma.TransactionClient | Db;
/**
 * Trava a linha do playable (pai das fontes e versões) antes de ler o que decide a escrita: no MariaDB outro pedido
 * no mesmo playable espera aqui, e as leituras seguintes já veem o que ele gravou. Falso = o playable sumiu.
 */
export const lockPlayable = async (tx: Tx, id: number): Promise<boolean> =>
  (await tx.playable.updateMany({ where: { id }, data: { updatedAt: new Date() } })).count === 1;
/** Versão que não é arquivo próprio (`origin IS NOT 'custom'`): o `not` do Prisma sozinho deixaria NULL de fora. */
export const NOT_CUSTOM = { OR: [{ origin: null }, { origin: { not: 'custom' } }] } satisfies Prisma.VersionWhereInput;
/** Nomes por idioma de categoria, gênero, tag ou coleção. */
export const NAMES = { select: { lang: true, name: true } } as const;
type Names = { names: { lang: string; name: string }[] };

/** `include` que traz categorias, gêneros (na ordem gravada), tags e coleções diretas, com os nomes por idioma. */
export const TITLE_INCLUDE = {
  categories: { select: { category: { select: { id: true, slug: true, position: true, names: NAMES } } } },
  genres: { select: { genre: { select: { id: true, parentId: true, names: NAMES } } }, orderBy: { position: 'asc' } },
  tags: { select: { tag: { select: { id: true, names: NAMES } } } },
  collectionItems: { select: { role: true, position: true, collection: { select: { id: true, kind: true, names: NAMES } } } },
} satisfies Prisma.TitleInclude;

export type { ActivityRow, EpisodeRow, PlayableRow, SeasonRow };
/** Título lido com `TITLE_INCLUDE`. */
export type TitleRow = TitleModel & {
  categories: { category: { id: number; slug: string; position: number } & Names }[];
  genres: { genre: { id: number; parentId: number | null } & Names }[];
  tags: { tag: { id: number } & Names }[];
  collectionItems: { role: string; position: number; collection: { id: number; kind: string } & Names }[];
};

export const imageUrl = (p: string | null): string | null => (p ? `${IMAGES_PREFIX}/${p}` : null);
const byName = (a: { id: number; name: string }, b: { id: number; name: string }) =>
  a.name.localeCompare(b.name, 'pt-BR', { sensitivity: 'base' }) || a.id - b.id;

/** `fallbackPoster`: quadro do vídeo, usado quando o título não tem pôster. `lang`: idioma dos nomes resolvidos. */
export const toTitle = (r: TitleRow, fallbackPoster: string | null = null, lang = 'pt-BR'): Title => ({
  id: r.id, kind: r.kind as Title['kind'], name: r.name, originalName: r.originalName, year: r.year, overview: r.overview,
  posterUrl: imageUrl(r.posterPath) ?? fallbackPoster, backdropUrl: imageUrl(r.backdropPath),
  categories: r.categories.map(({ category: c }) => c)
    .sort((a, b) => a.position - b.position || a.id - b.id)
    .map((c) => ({ id: c.id, slug: c.slug, name: pickName(c.names, lang) })),
  genres: r.genres.map(({ genre: g }) => ({ id: g.id, name: pickName(g.names, lang), parentId: g.parentId })),
  tags: r.tags.map(({ tag: t }) => ({ id: t.id, name: pickName(t.names, lang) })).sort(byName),
  collections: r.collectionItems.map((c) => ({
    id: c.collection.id, name: pickName(c.collection.names, lang), kind: c.collection.kind as Collection['kind'],
    role: c.role as TitleCollectionRef['role'], position: c.position,
  })).sort(byName),
  tmdbId: r.tmdbId, tmdbKind: r.tmdbKind as Title['tmdbKind'], runtime: r.runtime,
  // a faixa escolhida à mão vence a automática
  ageRating: (r.ageRatingManual ?? r.ageRating) as Title['ageRating'],
  ageRatingSource: (r.ageRatingManual ? 'manual' : r.ageRating ? r.ageRatingSource : null) as Title['ageRatingSource'],
  voteAverage: r.voteAverage, voteCount: r.voteCount, tagline: r.tagline, status: r.status, releaseDate: r.releaseDate,
  countries: r.countries ? r.countries.split(',') : [],
  trailerKey: r.trailerKey, logoUrl: imageUrl(r.logoPath),
  createdAt: r.createdAt.toISOString(), updatedAt: r.updatedAt.toISOString(),
});

/** `count`: quantos títulos a coleção tem direto (o chamador conta). */
export const toCollection = (r: CollectionRow & Names, count: number, lang = 'pt-BR'): Collection => ({
  id: r.id, name: pickName(r.names, lang), names: namesRecord(r.names), kind: r.kind as Collection['kind'], tmdbCollectionId: r.tmdbCollectionId,
  posterUrl: imageUrl(r.posterPath), backdropUrl: imageUrl(r.backdropPath), count,
  createdAt: r.createdAt.toISOString(), updatedAt: r.updatedAt.toISOString(),
});

export const toCategory = (r: CategoryRow & Names, count: number, lang = 'pt-BR'): Category => ({
  id: r.id, slug: r.slug, name: pickName(r.names, lang), names: namesRecord(r.names), position: r.position, count,
});

export const toGenre = (r: GenreRow & Names, count: number, lang = 'pt-BR'): Genre => ({
  id: r.id, slug: r.slug, name: pickName(r.names, lang), names: namesRecord(r.names), parentId: r.parentId, categoryId: r.categoryId,
  tmdbGenreId: r.tmdbGenreId, count,
});

export const toTag = (r: { id: number; keywords: { tmdbKeywordId: number }[] } & Names, count: number, lang = 'pt-BR'): Tag => ({
  id: r.id, name: pickName(r.names, lang), names: namesRecord(r.names), tmdbKeywordIds: r.keywords.map((k) => k.tmdbKeywordId), count,
});

export const toSeason = (r: SeasonRow): Season => ({
  id: r.id, titleId: r.titleId, number: r.number, name: r.name, overview: r.overview,
  posterUrl: imageUrl(r.posterPath), createdAt: r.createdAt.toISOString(), updatedAt: r.updatedAt.toISOString(),
});

export const toEpisode = (r: EpisodeRow): Episode => ({
  id: r.id, seasonId: r.seasonId, number: r.number, name: r.name, overview: r.overview,
  stillUrl: imageUrl(r.stillPath), airDate: r.airDate, createdAt: r.createdAt.toISOString(), updatedAt: r.updatedAt.toISOString(),
});

export const toPlayable = (r: PlayableRow): Playable => ({
  id: r.id, titleId: r.titleId, episodeId: r.episodeId, createdAt: r.createdAt.toISOString(), updatedAt: r.updatedAt.toISOString(),
});

export const toActivity = (r: ActivityRow): Activity => ({
  id: r.id, at: r.at.toISOString(), actor: r.actor, accountId: r.accountId, entity: r.entity as Activity['entity'], entityId: r.entityId,
  action: r.action as Activity['action'], before: r.before ?? null, after: r.after ?? null,
  summary: r.summary, createdAt: r.createdAt.toISOString(), updatedAt: r.updatedAt.toISOString(),
});

/**
 * Pôster e prévia gerados pela mídia: só os caminhos que ela grava na fonte ao terminar (o arquivo existe truncado antes disso).
 * Links assinados com a sessão do pedido; sem `link` (atividade e respostas de escrita), nulos.
 */
export function playableMediaUrls(source: { posterPath: string | null; previewPath: string | null } | null | undefined, link: MediaLink | null) {
  const url = (rel: string | null | undefined) => (rel && link ? link.url(rel) : null);
  return { posterUrl: url(source?.posterPath), previewUrl: url(source?.previewPath) };
}
