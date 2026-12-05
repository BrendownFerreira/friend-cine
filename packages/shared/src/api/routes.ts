import { z } from 'zod';
import {
  ActivitySchema, AudioTrackSchema, EpisodeSchema, JobSchema, PlayableSchema, SeasonSchema,
  SourceSchema, SubtitleTrackSchema, TitleSchema, VersionSchema,
} from '../domain/entities.js';
import { JobKind, JobState, Slot, TitleKind } from '../domain/enums.js';

/** Cabeçalho com o apelido de quem faz a mudança (rotas que alteram estado). */
export const ACTOR_HEADER = 'x-actor';
export const ActorSchema = z.string().trim().min(1).max(32);

export const paginated = <T extends z.ZodType>(item: T) =>
  z.object({ items: z.array(item), total: z.number().int().nonnegative() });

const pagination = {
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(200).default(50),
};
const paginationQuery = z.object(pagination);
const idParams = z.object({ id: z.coerce.number().int().positive() });
const ok = z.object({ ok: z.literal(true) });
const bool = z.enum(['true', 'false']).transform((v) => v === 'true');

const TitleInput = z.object({
  kind: TitleKind,
  name: z.string().min(1),
  originalName: z.string().nullable().optional(),
  year: z.number().int().nullable().optional(),
  overview: z.string().nullable().optional(),
  posterPath: z.string().nullable().optional(),
  backdropPath: z.string().nullable().optional(),
  genres: z.array(z.string()).optional(),
  tmdbId: z.number().int().nullable().optional(),
  tmdbKind: z.string().nullable().optional(),
  runtime: z.number().int().nullable().optional(),
});

export const TmdbResultSchema = z.object({
  tmdbId: z.number().int(),
  tmdbKind: z.string(),
  name: z.string(),
  originalName: z.string().nullable(),
  year: z.number().int().nullable(),
  overview: z.string().nullable(),
  posterPath: z.string().nullable(),
});

export const IncomingFileSchema = z.object({
  id: z.number().int().positive(),
  filename: z.string(),
  size: z.number().int().nonnegative(),
  suggestion: z.object({
    title: z.string(),
    year: z.number().int().nullable(),
    season: z.number().int().nullable(),
    episode: z.number().int().nullable(),
    tmdb: TmdbResultSchema.nullable(),
  }),
  createdAt: z.string().datetime(),
});

export const PlayableDetailSchema = z.object({
  playable: PlayableSchema,
  title: TitleSchema,
  sources: z.array(SourceSchema),
  versions: z.array(VersionSchema),
  audioTracks: z.array(AudioTrackSchema),
  subtitleTracks: z.array(SubtitleTrackSchema),
});

export const RoomSchema = z.object({
  id: z.string(),
  name: z.string(),
  playableId: z.number().int().positive(),
  members: z.number().int().nonnegative(),
  createdAt: z.string().datetime(),
});

const V1 = '/api/v1';

export const routes = {
  health: {
    method: 'GET', path: `${V1}/health`,
    response: z.object({ status: z.literal('ok'), uptime: z.number(), version: z.string() }),
  },
  listTitles: {
    method: 'GET', path: `${V1}/titles`,
    query: z.object({
      ...pagination,
      kind: TitleKind.optional(),
      genre: z.string().optional(),
      q: z.string().optional(),
      sort: z.enum(['name', 'year', 'createdAt']).default('name'),
    }),
    response: paginated(TitleSchema),
  },
  getTitle: { method: 'GET', path: `${V1}/titles/:id`, params: idParams, response: TitleSchema },
  createTitle: { method: 'POST', path: `${V1}/titles`, body: TitleInput, response: TitleSchema },
  updateTitle: {
    method: 'PATCH', path: `${V1}/titles/:id`, params: idParams, body: TitleInput.partial(), response: TitleSchema,
  },
  deleteTitle: {
    method: 'DELETE', path: `${V1}/titles/:id`, params: idParams,
    // o arquivo original só é apagado com confirmação explícita
    query: z.object({ deleteOriginals: bool.default(false) }),
    response: ok,
  },
  listSeasons: {
    method: 'GET', path: `${V1}/titles/:id/seasons`, params: idParams, query: paginationQuery,
    response: paginated(SeasonSchema),
  },
  listEpisodes: {
    method: 'GET', path: `${V1}/seasons/:id/episodes`, params: idParams, query: paginationQuery,
    response: paginated(EpisodeSchema),
  },
  tmdbSearch: {
    method: 'GET', path: `${V1}/tmdb/search`,
    query: z.object({ q: z.string().min(1), kind: z.enum(['movie', 'tv']).optional(), year: z.coerce.number().int().optional() }),
    response: z.object({ items: z.array(TmdbResultSchema) }),
  },
  tmdbDetails: {
    method: 'GET', path: `${V1}/tmdb/:kind/:id`,
    params: z.object({ kind: z.enum(['movie', 'tv']), id: z.coerce.number().int().positive() }),
    response: TmdbResultSchema.extend({ genres: z.array(z.string()), runtime: z.number().int().nullable(), backdropPath: z.string().nullable() }),
  },
  listIncoming: {
    method: 'GET', path: `${V1}/incoming`, query: paginationQuery, response: paginated(IncomingFileSchema),
  },
  classifyIncoming: {
    method: 'POST', path: `${V1}/incoming/:id/classify`, params: idParams,
    body: z.object({
      titleId: z.number().int().positive().optional(),
      newTitle: TitleInput.optional(),
      seasonNumber: z.number().int().nonnegative().nullable().optional(),
      episodeNumber: z.number().int().nonnegative().nullable().optional(),
    }).refine((b) => (b.titleId === undefined) !== (b.newTitle === undefined), {
      message: 'Informe titleId ou newTitle (um dos dois)',
    }),
    response: PlayableSchema,
  },
  getPlayable: { method: 'GET', path: `${V1}/playables/:id`, params: idParams, response: PlayableDetailSchema },
  activateVersion: {
    method: 'POST', path: `${V1}/playables/:id/versions/:slot/activate`,
    params: z.object({ id: z.coerce.number().int().positive(), slot: Slot }),
    response: VersionSchema,
  },
  deactivateVersion: {
    method: 'POST', path: `${V1}/playables/:id/versions/:slot/deactivate`,
    params: z.object({ id: z.coerce.number().int().positive(), slot: Slot }),
    response: VersionSchema,
  },
  updateAudioTrack: {
    method: 'PATCH', path: `${V1}/audio-tracks/:id`, params: idParams,
    body: z.object({ enabled: z.boolean(), isDefault: z.boolean(), label: z.string().nullable() }).partial(),
    response: AudioTrackSchema,
  },
  updateSubtitleTrack: {
    method: 'PATCH', path: `${V1}/subtitle-tracks/:id`, params: idParams,
    body: z.object({ enabled: z.boolean(), isDefault: z.boolean(), forced: z.boolean(), label: z.string().nullable() }).partial(),
    response: SubtitleTrackSchema,
  },
  listJobs: {
    method: 'GET', path: `${V1}/jobs`,
    query: z.object({ ...pagination, state: JobState.optional(), kind: JobKind.optional() }),
    response: paginated(JobSchema),
  },
  cancelJob: { method: 'POST', path: `${V1}/jobs/:id/cancel`, params: idParams, response: JobSchema },
  retryJob: { method: 'POST', path: `${V1}/jobs/:id/retry`, params: idParams, response: JobSchema },
  listActivity: {
    method: 'GET', path: `${V1}/activity`,
    query: z.object({ ...pagination, entity: z.string().optional(), actor: z.string().optional() }),
    response: paginated(ActivitySchema),
  },
  listRooms: { method: 'GET', path: `${V1}/rooms`, query: paginationQuery, response: paginated(RoomSchema) },
  createRoom: {
    method: 'POST', path: `${V1}/rooms`,
    body: z.object({ playableId: z.number().int().positive(), name: z.string().trim().min(1).max(60) }),
    response: RoomSchema,
  },
  closeRoom: { method: 'DELETE', path: `${V1}/rooms/:id`, params: z.object({ id: z.string() }), response: ok },
} as const;
