import { z } from 'zod';

/** Formato do título: só `series` tem temporadas e episódios. Anime é categoria, não formato. */
export const TitleKind = z.enum(['movie', 'series', 'other']);
export type TitleKind = z.infer<typeof TitleKind>;

export const Slot = z.enum(['original', '2160p', '1080p', '720p', '360p']);
export type Slot = z.infer<typeof Slot>;

export const SourceRole = z.enum(['original', 'custom']);
export type SourceRole = z.infer<typeof SourceRole>;

export const VersionState = z.enum(['off', 'queued', 'processing', 'ready', 'failed']);
export type VersionState = z.infer<typeof VersionState>;

export const VersionOrigin = z.enum(['passthrough', 'generated', 'custom']);
export type VersionOrigin = z.infer<typeof VersionOrigin>;

export const TrackState = z.enum(['queued', 'processing', 'ready', 'failed', 'unsupported']);
export type TrackState = z.infer<typeof TrackState>;

export const JobKind = z.enum(['probe', 'video', 'audio', 'subtitle', 'thumbnails', 'preview']);
export type JobKind = z.infer<typeof JobKind>;

export const JobResource = z.enum(['gpu', 'cpu', 'io']);
export type JobResource = z.infer<typeof JobResource>;

export const JobState = z.enum(['queued', 'running', 'done', 'failed', 'canceled']);
export type JobState = z.infer<typeof JobState>;

export const TmdbKind = z.enum(['movie', 'tv']);
export type TmdbKind = z.infer<typeof TmdbKind>;

/** Faixa da classificação indicativa brasileira. */
export const AgeRating = z.enum(['L', '10', '12', '14', '16', '18']);
export type AgeRating = z.infer<typeof AgeRating>;
/** De onde veio a faixa: do Brasil no TMDB, convertida da dos EUA, ou escolhida à mão no editor. */
export const AgeRatingSource = z.enum(['br', 'us', 'manual']);
export type AgeRatingSource = z.infer<typeof AgeRatingSource>;

/** Tipos de alvo de um job (coluna `jobs.target_type`). */
export const JobTargetType = z.enum(['source', 'version', 'audio_track', 'subtitle_track']);
export type JobTargetType = z.infer<typeof JobTargetType>;

/** Tipo da coleção (decide o visual da página). */
export const CollectionKind = z.enum(['universe', 'franchise', 'saga', 'theme', 'studio']);
export type CollectionKind = z.infer<typeof CollectionKind>;

/** Papel de um item (título ou coleção filha) dentro da coleção. */
export const CollectionRole = z.enum(['main', 'prequel', 'sequel', 'spinoff', 'special', 'crossover', 'related']);
export type CollectionRole = z.infer<typeof CollectionRole>;

/** Entidade registrada na atividade (coluna `activity.entity`). */
export const ActivityEntity = z.enum([
  'title', 'season', 'episode', 'playable', 'source', 'version', 'audio_track', 'subtitle_track', 'job', 'incoming', 'room', 'collection',
  'category', 'genre', 'tag', 'torrent', 'account', 'role', 'session', 'setting', 'invite',
]);
export type ActivityEntity = z.infer<typeof ActivityEntity>;

/** Ação registrada na atividade (coluna `activity.action`). */
export const ActivityAction = z.enum([
  'create', 'update', 'delete', 'classify', 'discard', 'upload', 'replace', 'activate', 'deactivate', 'cancel', 'retry', 'download', 'login', 'logout',
]);
export type ActivityAction = z.infer<typeof ActivityAction>;

export const TorrentState = z.enum(['metadata', 'choosing', 'queued', 'downloading', 'paused', 'delivering', 'done', 'failed', 'canceled']);
export type TorrentState = z.infer<typeof TorrentState>;

export const TorrentFileKind = z.enum(['video', 'subtitle', 'other']);
export type TorrentFileKind = z.infer<typeof TorrentFileKind>;

export const TorrentOrigin = z.enum(['magnet', 'file']);
export type TorrentOrigin = z.infer<typeof TorrentOrigin>;
