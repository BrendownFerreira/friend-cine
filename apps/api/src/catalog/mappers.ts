import type { Activity, Episode, Playable, Season, Title } from '@friend-cine/shared';
import { IMAGES_PREFIX, MEDIA_PREFIX } from '@friend-cine/shared';
import type { Db } from '../db/index.js';
import type {
  Prisma, Activity as ActivityRow, Episode as EpisodeRow, Playable as PlayableRow, Season as SeasonRow, Title as TitleModel,
  TitleGenre,
} from '../generated/mysql/client.js';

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
/** `include` que traz os gêneros na ordem gravada (`position`). */
export const WITH_GENRES = { genres: { select: { name: true }, orderBy: { position: 'asc' } } } satisfies Prisma.TitleInclude;

export type { ActivityRow, EpisodeRow, PlayableRow, SeasonRow };
/** Título com os gêneros (`include: { genres: { orderBy: { position: 'asc' } } }`). */
export type TitleRow = TitleModel & { genres: Pick<TitleGenre, 'name'>[] };

const imageUrl = (p: string | null): string | null => (p ? `${IMAGES_PREFIX}/${p}` : null);

/** `fallbackPoster`: quadro do vídeo, usado quando o título não tem pôster. */
export const toTitle = (r: TitleRow, fallbackPoster: string | null = null): Title => ({
  id: r.id, kind: r.kind as Title['kind'], name: r.name, originalName: r.originalName, year: r.year, overview: r.overview,
  posterUrl: imageUrl(r.posterPath) ?? fallbackPoster, backdropUrl: imageUrl(r.backdropPath),
  genres: r.genres.map((g) => g.name), tmdbId: r.tmdbId, tmdbKind: r.tmdbKind as Title['tmdbKind'], runtime: r.runtime,
  createdAt: r.createdAt.toISOString(), updatedAt: r.updatedAt.toISOString(),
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
  id: r.id, at: r.at.toISOString(), actor: r.actor, entity: r.entity as Activity['entity'], entityId: r.entityId,
  action: r.action as Activity['action'], before: r.before ?? null, after: r.after ?? null,
  summary: r.summary, createdAt: r.createdAt.toISOString(), updatedAt: r.updatedAt.toISOString(),
});

/** Pôster e prévia gerados pela mídia: só os caminhos que ela grava na fonte ao terminar (o arquivo existe truncado antes disso). */
export function playableMediaUrls(source: { posterPath: string | null; previewPath: string | null } | null | undefined) {
  const url = (rel: string | null | undefined) => (rel ? `${MEDIA_PREFIX}/${rel}` : null);
  return { posterUrl: url(source?.posterPath), previewUrl: url(source?.previewPath) };
}
