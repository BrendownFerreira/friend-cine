import type { Activity, Episode, Playable, Season, Title } from '@friend-cine/shared';
import { IMAGES_PREFIX, MEDIA_PREFIX } from '@friend-cine/shared';
import type { Db } from '../db/index.js';

export interface TitleRow {
  id: number; kind: Title['kind']; name: string; original_name: string | null; year: number | null;
  overview: string | null; poster_path: string | null; backdrop_path: string | null; genres: string;
  tmdb_id: number | null; tmdb_kind: Title['tmdbKind']; runtime: number | null; created_at: string; updated_at: string;
}
export interface SeasonRow {
  id: number; title_id: number; number: number; name: string | null; overview: string | null;
  poster_path: string | null; created_at: string; updated_at: string;
}
export interface EpisodeRow {
  id: number; season_id: number; number: number; name: string | null; overview: string | null;
  still_path: string | null; air_date: string | null; created_at: string; updated_at: string;
}
export interface PlayableRow { id: number; title_id: number; episode_id: number | null; created_at: string; updated_at: string }
export interface ActivityRow {
  id: number; at: string; actor: string; entity: Activity['entity']; entity_id: number | null; action: Activity['action'];
  before: string | null; after: string | null; summary: string; created_at: string; updated_at: string;
}

const imageUrl = (p: string | null): string | null => (p ? `${IMAGES_PREFIX}/${p}` : null);

/** `fallbackPoster`: quadro do vídeo, usado quando o título não tem pôster. */
export const toTitle = (r: TitleRow, fallbackPoster: string | null = null): Title => ({
  id: r.id, kind: r.kind, name: r.name, originalName: r.original_name, year: r.year, overview: r.overview,
  posterUrl: imageUrl(r.poster_path) ?? fallbackPoster, backdropUrl: imageUrl(r.backdrop_path),
  genres: JSON.parse(r.genres) as string[], tmdbId: r.tmdb_id, tmdbKind: r.tmdb_kind, runtime: r.runtime,
  createdAt: r.created_at, updatedAt: r.updated_at,
});

export const toSeason = (r: SeasonRow): Season => ({
  id: r.id, titleId: r.title_id, number: r.number, name: r.name, overview: r.overview,
  posterUrl: imageUrl(r.poster_path), createdAt: r.created_at, updatedAt: r.updated_at,
});

export const toEpisode = (r: EpisodeRow): Episode => ({
  id: r.id, seasonId: r.season_id, number: r.number, name: r.name, overview: r.overview,
  stillUrl: imageUrl(r.still_path), airDate: r.air_date, createdAt: r.created_at, updatedAt: r.updated_at,
});

export const toPlayable = (r: PlayableRow): Playable => ({
  id: r.id, titleId: r.title_id, episodeId: r.episode_id, createdAt: r.created_at, updatedAt: r.updated_at,
});

export const toActivity = (r: ActivityRow): Activity => ({
  id: r.id, at: r.at, actor: r.actor, entity: r.entity, entityId: r.entity_id, action: r.action,
  before: r.before === null ? null : JSON.parse(r.before), after: r.after === null ? null : JSON.parse(r.after),
  summary: r.summary, createdAt: r.created_at, updatedAt: r.updated_at,
});

/** Pôster e prévia gerados pela mídia: só os caminhos que ela grava na fonte ao terminar (o arquivo existe truncado antes disso). */
export function playableMediaUrls(db: Db, originalSourceId: number | null) {
  const row = originalSourceId === null ? undefined : db.prepare('SELECT poster_path, preview_path FROM sources WHERE id = ?')
    .get(originalSourceId) as { poster_path: string | null; preview_path: string | null } | undefined;
  const url = (rel: string | null | undefined) => (rel ? `${MEDIA_PREFIX}/${rel}` : null);
  return { posterUrl: url(row?.poster_path), previewUrl: url(row?.preview_path) };
}
