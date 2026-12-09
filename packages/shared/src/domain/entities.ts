import { z } from 'zod';
import {
  ActivityAction, ActivityEntity, AgeRating, AgeRatingSource, CollectionKind, CollectionRole, JobKind, JobTargetType, JobResource, JobState, Slot, SourceRole, TitleKind, TmdbKind, TrackState,
  VersionOrigin, VersionState,
} from './enums.js';

const id = z.number().int().positive();
const iso = z.string().datetime();
const timestamps = { createdAt: iso, updatedAt: iso };
const count = z.number().int().nonnegative();

/** Um nome por idioma, ex.: `{ 'pt-BR': 'Ação', en: 'Action' }`. O `name` ao lado é o já resolvido para a tela. */
export const LabelNamesSchema = z.record(z.string(), z.string());
export type LabelNames = z.infer<typeof LabelNamesSchema>;

export const CategoryRefSchema = z.object({ id, slug: z.string(), name: z.string() });
export type CategoryRef = z.infer<typeof CategoryRefSchema>;
export const GenreRefSchema = z.object({ id, name: z.string(), parentId: id.nullable() });
export type GenreRef = z.infer<typeof GenreRefSchema>;
export const TagRefSchema = z.object({ id, name: z.string() });
export type TagRef = z.infer<typeof TagRefSchema>;
/** Coleção em que o título está direto, com o papel e a posição dele nela. */
export const TitleCollectionRefSchema = z.object({ id, name: z.string(), kind: CollectionKind, role: CollectionRole, position: z.number().int() });
export type TitleCollectionRef = z.infer<typeof TitleCollectionRefSchema>;

export const CategorySchema = z.object({ id, slug: z.string(), name: z.string(), names: LabelNamesSchema, position: z.number().int(), count });
export type Category = z.infer<typeof CategorySchema>;
export const GenreSchema = z.object({
  id, slug: z.string().nullable(), name: z.string(), names: LabelNamesSchema, parentId: id.nullable(), categoryId: id.nullable(),
  tmdbGenreId: z.number().int().nullable(), count,
});
export type Genre = z.infer<typeof GenreSchema>;
export const TagSchema = z.object({ id, name: z.string(), names: LabelNamesSchema, tmdbKeywordIds: z.array(z.number().int()), count });
export type Tag = z.infer<typeof TagSchema>;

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
  categories: z.array(CategoryRefSchema),
  genres: z.array(GenreRefSchema),
  tags: z.array(TagRefSchema),
  collections: z.array(TitleCollectionRefSchema),
  tmdbId: z.number().int().nullable(),
  tmdbKind: TmdbKind.nullable(),
  runtime: z.number().int().nullable(),
  /** a escolha manual vence a automática; `ageRatingSource` diz qual das duas está valendo */
  ageRating: AgeRating.nullable(),
  ageRatingSource: AgeRatingSource.nullable(),
  /** nota do público no TMDB (0 a 10) e quantos votaram */
  voteAverage: z.number().nullable(),
  voteCount: z.number().int().nullable(),
  tagline: z.string().nullable(),
  /** situação crua do TMDB (`Released`, `Ended`, `Returning Series`...); a tela traduz */
  status: z.string().nullable(),
  /** estreia completa, AAAA-MM-DD */
  releaseDate: z.string().nullable(),
  /** países de origem, códigos ISO 3166-1 */
  countries: z.array(z.string()),
  /** chave do vídeo do YouTube do trailer; a tela monta o quadro em youtube-nocookie.com só no clique */
  trailerKey: z.string().nullable(),
  /** imagem do nome do título (logo), sob /images; sem logo, a tela usa o nome em texto */
  logoUrl: z.string().nullable(),
  ...timestamps,
});
export type Title = z.infer<typeof TitleSchema>;

/** Melhor qualidade pronta entre os arquivos do título (`4K`, `1080p`, `720p`...); nula sem versão pronta. */
const quality = z.string().nullable();

/** Item da lista de títulos: o título mais a prévia ao passar o mouse e a melhor qualidade pronta (badge do card). */
export const TitleListItemSchema = TitleSchema.extend({ previewUrl: z.string().nullable(), quality });
export type TitleListItem = z.infer<typeof TitleListItemSchema>;

/** Pessoa do TMDB guardada no catálogo; `id` é o nosso, usado no filtro do catálogo por pessoa. */
export const PersonSchema = z.object({ id, tmdbId: z.number().int(), name: z.string(), photoUrl: z.string().nullable() });
export type Person = z.infer<typeof PersonSchema>;
/** Empresa do TMDB: produtora (`studio`) ou canal/serviço original da série (`network`). */
export const CompanySchema = z.object({ id, tmdbId: z.number().int(), name: z.string(), logoUrl: z.string().nullable() });
export type Company = z.infer<typeof CompanySchema>;

export const TitleDetailSchema = TitleSchema.extend({
  /** direção (filme) ou criação (série) e os 20 primeiros do elenco na ordem do TMDB */
  credits: z.object({
    directors: z.array(PersonSchema),
    creators: z.array(PersonSchema),
    cast: z.array(PersonSchema.extend({ character: z.string().nullable() })),
  }),
  companies: z.object({ studios: z.array(CompanySchema), networks: z.array(CompanySchema) }),
  quality,
  /**
   * Badges de áudio, sobre as faixas prontas e ligadas (na série, o conjunto dos episódios): `dubbed`, faixa em português que
   * não é a original; `subtitled`, legenda em português; `surround`, alguma faixa com 6 canais ou mais.
   */
  audio: z.object({ dubbed: z.boolean(), subtitled: z.boolean(), surround: z.boolean() }),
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
  /** caminhos da raiz até cada coleção direta, para a trilha "Marvel › Homem-Aranha" */
  collectionPaths: z.array(z.array(z.object({ id, name: z.string() }))),
});
export type TitleDetail = z.infer<typeof TitleDetailSchema>;

export const CollectionSchema = z.object({
  id,
  name: z.string(),
  names: LabelNamesSchema,
  kind: CollectionKind,
  tmdbCollectionId: z.number().int().nullable(),
  posterUrl: z.string().nullable(),
  backdropUrl: z.string().nullable(),
  count,
  ...timestamps,
});
export type Collection = z.infer<typeof CollectionSchema>;

/** Item da coleção: um título ou uma coleção filha, cada um com papel e posição. */
export const CollectionItemSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('title'), role: CollectionRole, position: z.number().int(), title: TitleListItemSchema }),
  z.object({ type: z.literal('collection'), role: CollectionRole, position: z.number().int(), collection: CollectionSchema }),
]);
export type CollectionItem = z.infer<typeof CollectionItemSchema>;

/** Coleção com os pais e os itens em ordem de posição. */
export const CollectionDetailSchema = CollectionSchema.extend({
  parents: z.array(z.object({ id, name: z.string() })),
  items: z.array(CollectionItemSchema),
});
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

export const SeasonListItemSchema = SeasonSchema.extend({
  /** quantos episódios da temporada têm arquivo (playable com fonte `original`); calculado na listagem, não é coluna */
  episodesWithFile: z.number().int().nonnegative(),
});
export type SeasonListItem = z.infer<typeof SeasonListItemSchema>;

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

/** O episódio que vem depois do atual; `playableId` nulo e `ready` falso quando ainda não tem vídeo. */
export const NextEpisodeSchema = z.object({ episodeId: id, label: z.string(), name: z.string().nullable(), playableId: id.nullable(), ready: z.boolean() });
export type NextEpisode = z.infer<typeof NextEpisodeSchema>;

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
  /** conta que fez; nula para o histórico anterior às contas e para quem só tem apelido (salas) */
  accountId: z.number().int().nullable(),
  entity: ActivityEntity,
  entityId: z.number().int().nullable(),
  action: ActivityAction,
  before: z.unknown(),
  after: z.unknown(),
  summary: z.string(),
  ...timestamps,
});
export type Activity = z.infer<typeof ActivitySchema>;
