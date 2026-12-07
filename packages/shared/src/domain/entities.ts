import { z } from 'zod';
import {
  ActivityAction, ActivityEntity, JobKind, JobTargetType, JobResource, JobState, Slot, SourceRole, TitleKind, TmdbKind, TrackState, VersionOrigin, VersionState,
} from './enums.js';

const id = z.number().int().positive();
const iso = z.string().datetime();
const timestamps = { createdAt: iso, updatedAt: iso };

export const TitleSchema = z.object({
  id,
  kind: TitleKind,
  name: z.string(),
  originalName: z.string().nullable(),
  year: z.number().int().nullable(),
  overview: z.string().nullable(),
  /** URL sob /images (ou /media, no pôster de reserva), nunca caminho de disco; sem TMDB cai no pôster de reserva */
  posterUrl: z.string().nullable(),
  backdropUrl: z.string().nullable(),
  genres: z.array(z.string()),
  tags: z.array(z.string()),
  collections: z.array(z.object({ id, name: z.string() })),
  tmdbId: z.number().int().nullable(),
  tmdbKind: TmdbKind.nullable(),
  runtime: z.number().int().nullable(),
  ...timestamps,
});
export type Title = z.infer<typeof TitleSchema>;

/** Item da lista de títulos: o título mais a prévia ao passar o mouse. */
export const TitleListItemSchema = TitleSchema.extend({ previewUrl: z.string().nullable() });
export type TitleListItem = z.infer<typeof TitleListItemSchema>;

export const TitleDetailSchema = TitleSchema.extend({
  playables: z.array(
    z.object({
      id,
      episodeId: id.nullable(),
      originalSourceId: id.nullable(),
      originalState: VersionState.nullable(),
      /** pôster de reserva (quadro do vídeo) */
      posterUrl: z.string().nullable(),
      previewUrl: z.string().nullable(),
    }),
  ),
});
export type TitleDetail = z.infer<typeof TitleDetailSchema>;

export const NameCountSchema = z.object({ name: z.string(), count: z.number().int().nonnegative() });
export type NameCount = z.infer<typeof NameCountSchema>;

export const CollectionSchema = z.object({
  id,
  name: z.string(),
  tmdbCollectionId: z.number().int().nullable(),
  posterUrl: z.string().nullable(),
  backdropUrl: z.string().nullable(),
  count: z.number().int().nonnegative(),
  ...timestamps,
});
export type Collection = z.infer<typeof CollectionSchema>;

/** Coleção com os títulos em ordem de posição. */
export const CollectionDetailSchema = CollectionSchema.extend({ titles: z.array(TitleListItemSchema) });
export type CollectionDetail = z.infer<typeof CollectionDetailSchema>;

export const SeasonSchema = z.object({
  id,
  titleId: id,
  number: z.number().int().nonnegative(),
  name: z.string().nullable(),
  overview: z.string().nullable(),
  posterUrl: z.string().nullable(),
  ...timestamps,
});
export type Season = z.infer<typeof SeasonSchema>;

export const EpisodeSchema = z.object({
  id,
  seasonId: id,
  number: z.number().int().nonnegative(),
  name: z.string().nullable(),
  overview: z.string().nullable(),
  stillUrl: z.string().nullable(),
  airDate: z.string().nullable(),
  ...timestamps,
});
export type Episode = z.infer<typeof EpisodeSchema>;

export const EpisodeListItemSchema = EpisodeSchema.extend({
  playableId: id.nullable(),
  /** estado da versão `original` */
  state: VersionState.nullable(),
  previewUrl: z.string().nullable(),
  /** pôster de reserva do playable (quadro do vídeo) */
  posterUrl: z.string().nullable(),
});
export type EpisodeListItem = z.infer<typeof EpisodeListItemSchema>;

export const PlayableSchema = z.object({
  id,
  titleId: id,
  episodeId: id.nullable(),
  ...timestamps,
});
export type Playable = z.infer<typeof PlayableSchema>;

export const SourceBase = z.object({
  id,
  playableId: id,
  role: SourceRole,
  slot: Slot.nullable(),
  size: z.number().int().nonnegative(),
  probe: z.unknown(),
  duration: z.number().nullable(),
  videoCodec: z.string().nullable(),
  width: z.number().int().nullable(),
  height: z.number().int().nullable(),
  pixFmt: z.string().nullable(),
  hdr: z.boolean(),
  ...timestamps,
});
// o caminho do arquivo no servidor não sai pela API (versão/faixas também só expõem URLs, nunca pastas)
export const sourceRoleRule = (s: { role: SourceRole; slot: Slot | null }) =>
  s.role === 'original' ? s.slot === null : s.slot !== null && s.slot !== 'original';
const sourceRoleMessage = { message: 'Fonte original não tem posição; custom exige posição diferente de original' };
export const SourceSchema = SourceBase.refine(sourceRoleRule, sourceRoleMessage);
export type Source = z.infer<typeof SourceSchema>;

export const VersionSchema = z.object({
  id,
  playableId: id,
  slot: Slot,
  state: VersionState,
  origin: VersionOrigin.nullable(),
  sourceId: id.nullable(),
  codec: z.string().nullable(),
  width: z.number().int().nullable(),
  height: z.number().int().nullable(),
  bitrate: z.number().int().nullable(),
  error: z.string().nullable(),
  ...timestamps,
});
export type Version = z.infer<typeof VersionSchema>;

export const AudioTrackSchema = z.object({
  id,
  sourceId: id,
  streamIndex: z.number().int().nonnegative(),
  language: z.string(),
  label: z.string().nullable(),
  codec: z.string().nullable(),
  channels: z.number().int().nullable(),
  isOriginal: z.boolean(),
  enabled: z.boolean(),
  isDefault: z.boolean(),
  state: TrackState,
  ...timestamps,
});
export type AudioTrack = z.infer<typeof AudioTrackSchema>;

export const SubtitleTrackSchema = z.object({
  id,
  sourceId: id,
  /** nulo: legenda enviada (.srt/.vtt), não veio de um fluxo do arquivo */
  streamIndex: z.number().int().nonnegative().nullable(),
  language: z.string(),
  label: z.string().nullable(),
  format: z.string().nullable(),
  forced: z.boolean(),
  enabled: z.boolean(),
  isDefault: z.boolean(),
  supported: z.boolean(),
  /** URL do .vtt sob /media; nulo enquanto não foi extraída */
  vttUrl: z.string().nullable(),
  state: TrackState,
  ...timestamps,
});
export type SubtitleTrack = z.infer<typeof SubtitleTrackSchema>;

export const JobSchema = z.object({
  id,
  kind: JobKind,
  resource: JobResource,
  state: JobState,
  progress: z.number().min(0).max(1),
  fps: z.number().nullable(),
  etaSeconds: z.number().nullable(),
  payload: z.unknown(),
  error: z.string().nullable(),
  pid: z.number().int().nullable(),
  attempts: z.number().int().nonnegative(),
  startedAt: iso.nullable(),
  finishedAt: iso.nullable(),
  targetType: JobTargetType.nullable(),
  targetId: z.number().int().nullable(),
  playableId: id.nullable(),
  /** texto pronto para a interface, montado no servidor (ex.: "Filme — 720p") */
  label: z.string(),
  ...timestamps,
});
export type Job = z.infer<typeof JobSchema>;

export const ActivitySchema = z.object({
  id,
  at: iso,
  actor: z.string(),
  entity: ActivityEntity,
  entityId: z.number().int().nullable(),
  action: ActivityAction,
  before: z.unknown(),
  after: z.unknown(),
  summary: z.string(),
  ...timestamps,
});
export type Activity = z.infer<typeof ActivitySchema>;
