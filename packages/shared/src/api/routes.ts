import { z } from 'zod';
import {
  ActivitySchema, AudioTrackSchema, CategorySchema, CollectionDetailSchema, CollectionSchema, EpisodeListItemSchema, EpisodeSchema, GenreSchema, JobSchema, PersonSchema,
  NextEpisodeSchema, PlayableSchema, SeasonListItemSchema, SourceBase, SubtitleTrackSchema, TagSchema, TitleDetailSchema, TitleListItemSchema, TitleSchema, VersionSchema, sourceRoleRule,
} from '../domain/entities.js';
import { ActivityEntity, AgeRating, CollectionKind, CollectionRole, JobKind, JobState, Slot, TitleKind, TmdbKind } from '../domain/enums.js';
import { MAGNET_MAX, TORRENT_FILE_MAX_BYTES, TORRENT_REF_LINKS_MAX, TitleTorrentRefsSchema, TorrentLookupSchema, TorrentSchema } from '../domain/torrent.js';
import { CreatedRoomSchema, RoomPassword, RoomSchema } from '../domain/room.js';
import { ProgressBatchSchema, ProgressStateSchema } from '../domain/progress.js';
import {
  AccountSchema, CreatedInviteSchema, DisplayNameSchema, EmailSchema, InviteSchema, MySessionSchema, NewPasswordSchema, OpenSessionSchema, PermissionSchema, ResetLinkSchema,
  RoleNameSchema, RoleSchema, SessionAccountSchema, SettingSchema, UsernameSchema,
} from '../domain/auth.js';
import { IMDB_INVALID, parseImdbId } from '../rules/imdb.js';
import { LanguageCodeSchema } from '../rules/language.js';

/** Tamanho máximo de uma legenda enviada (.srt/.vtt). */
export const SUBTITLE_MAX_BYTES = 2 * 1024 * 1024;

export const paginated = <T extends z.ZodType>(item: T) =>
  z.object({ items: z.array(item), total: z.number().int().nonnegative() });

export interface RouteDef {
  method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  path: string;
  params?: z.ZodType;
  query?: z.ZodType;
  body?: z.ZodType;
  response: z.ZodType;
}

const pagination = {
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(200).default(50),
};
const paginationQuery = z.object(pagination);
const idParams = z.object({ id: z.coerce.number().int().positive() });
const progressAccountQuery = z.object({ account: z.coerce.number().int().positive() });
const slotParams = z.object({ id: z.coerce.number().int().positive(), slot: Slot });
const ok = z.object({ ok: z.literal(true) });
/** token de convite ou de redefinição, no corpo */
const tokenBody = z.string().min(1).max(256);
const bool = z.enum(['true', 'false']).transform((v) => v === 'true');
/**
 * Apagar título/playable (e, na fonte, a mesma regra): a mídia derivada (HLS, faixas, miniaturas, prévia) sempre é apagada.
 * `deleteOriginals=false` (padrão): os arquivos das fontes (original e custom) NÃO são apagados; voltam para a entrada,
 * com uma linha em `incoming_files` por fonte (mesmo `path`) criada na mesma transação, para classificar de novo.
 * `deleteOriginals=true`: os arquivos das fontes também são apagados do disco.
 * Antes de remover pastas, os jobs do playable são cancelados e o processo termina (ver fila).
 */
const deleteQuery = z.object({ deleteOriginals: bool.default(false) });

/** Cabem nas colunas VARCHAR do MySQL (que recusa o que passa; o SQLite aceitaria): a API recusa antes, igual nos dois. */
export const TITLE_NAME_MAX = 255;
export const GENRE_MAX = 100;

const id = z.number().int().positive();

/** Nomes por idioma na entrada: ao menos um, cada um até `max`. */
const labelNames = (max: number) =>
  z.record(LanguageCodeSchema, z.string().trim().min(1).max(max)).refine((n) => Object.keys(n).length > 0, 'Informe ao menos um nome');
/** Nomes de coleção (até TITLE_NAME_MAX). */
export const LabelNamesInput = labelNames(TITLE_NAME_MAX);
/** Nomes de categoria, gênero e tag (até GENRE_MAX, como `genres[{name}]` e `tags[{name}]` do título). */
export const AxisNamesInput = labelNames(GENRE_MAX);

const TitleInput = z.object({
  kind: TitleKind,
  name: z.string().trim().min(1).max(TITLE_NAME_MAX),
  originalName: z.string().max(TITLE_NAME_MAX).nullable().optional(),
  year: z.number().int().nullable().optional(),
  overview: z.string().nullable().optional(),
  // entrada: caminho da imagem escolhida (ex.: do TMDB); a API baixa, guarda relativo e expõe `posterUrl`
  posterPath: z.string().nullable().optional(),
  backdropPath: z.string().nullable().optional(),
  categories: z.array(id).optional(),
  // nome novo cria o gênero em pt-BR
  genres: z.array(z.union([id, z.object({ name: z.string().trim().min(1).max(GENRE_MAX) })])).optional(),
  // com tmdbKeywordId, acha ou cria a tag e grava o nome `en`
  tags: z.array(z.union([
    z.object({ id }),
    z.object({ tmdbKeywordId: z.number().int().positive(), name: z.string().trim().min(1).max(GENRE_MAX) }),
    z.object({ name: z.string().trim().min(1).max(GENRE_MAX) }),
  ])).optional(),
  // `{ name }` cria a coleção ao salvar, com a imagem do título; se o nome pt-BR já existe, usa a existente
  collections: z.array(z.union([
    z.object({ id, role: CollectionRole.optional() }),
    z.object({
      tmdbId: z.number().int().positive(), name: z.string().trim().min(1).max(TITLE_NAME_MAX),
      posterPath: z.string().nullable(), backdropPath: z.string().nullable(),
    }),
    z.object({ name: z.string().trim().min(1).max(TITLE_NAME_MAX), kind: CollectionKind.optional() }),
  ])).optional(),
  tmdbId: z.number().int().nullable().optional(),
  tmdbKind: TmdbKind.nullable().optional(),
  runtime: z.number().int().nullable().optional(),
  /** escolha manual da faixa (grava a origem `manual`); null devolve o título à regra automática */
  ageRating: AgeRating.nullable().optional(),
});

/** Resultado do TMDB: `posterPath` é o caminho da imagem no TMDB (não é URL nossa). */
export const TmdbResultSchema = z.object({
  tmdbId: z.number().int(),
  tmdbKind: TmdbKind,
  name: z.string(),
  originalName: z.string().nullable(),
  year: z.number().int().nullable(),
  overview: z.string().nullable(),
  posterPath: z.string().nullable(),
});

/** Id do IMDb colado pela pessoa: o código sozinho ou um texto que o contenha (endereço da página). */
export const ImdbRef = z.string().max(300).refine((s) => parseImdbId(s) !== null, { message: IMDB_INVALID });

/** O que um id do IMDb é no TMDB: o título (série ou filme) e, se o id for de episódio, temporada, número e nome. */
export const ImdbMatchSchema = z.object({
  imdbId: z.string(),
  tmdb: TmdbResultSchema,
  season: z.number().int().nullable(),
  episode: z.number().int().nullable(),
  episodeName: z.string().nullable(),
});

/** Legenda do mesmo torrent do vídeo; `paired`: casa com este vídeo pelo nome; `usedIn`: onde já foi ligada. */
export const IncomingSubtitleSchema = z.object({
  fileId: z.number().int().positive(),
  name: z.string(),
  language: z.string(),
  size: z.number().int().nonnegative(),
  paired: z.boolean(),
  usedIn: z.string().nullable(),
});

/** Legenda de torrent que sobrou sem vídeo; o caminho do servidor não sai. */
export const LooseSubtitleSchema = z.object({
  id: z.number().int().positive(),
  name: z.string(),
  language: z.string(),
  size: z.number().int().nonnegative(),
  torrentName: z.string().nullable(),
  createdAt: z.string().datetime(),
});

export const IncomingFileSchema = z.object({
  id: z.number().int().positive(),
  filename: z.string(),
  size: z.number().int().nonnegative(),
  /** série quando o nome traz episódio */
  suggestedKind: TitleKind,
  suggestion: z.object({
    title: z.string(),
    year: z.number().int().nullable(),
    season: z.number().int().nullable(),
    episode: z.number().int().nullable(),
    tmdb: TmdbResultSchema.nullable(),
  }),
  /**
   * Título do acervo com o mesmo TMDB da sugestão (o de menor id); calculado a cada listagem, não gravado.
   * `episodeHasFile`: a sugestão traz temporada e episódio e esse episódio já tem fonte original.
   */
  existing: z.object({ titleId: z.number().int(), name: z.string(), kind: TitleKind, episodeHasFile: z.boolean() }).nullable(),
  /** nulo quando o arquivo não veio de um torrent */
  torrent: z.object({ id: z.number().int().positive(), name: z.string(), subtitles: z.array(IncomingSubtitleSchema) }).nullable(),
  createdAt: z.string().datetime(),
});

export const PlayableDetailSchema = z.object({
  playable: PlayableSchema,
  title: TitleSchema,
  /** temporada, número e nome do episódio; nulo quando o playable é um filme */
  episode: z.object({ seasonNumber: z.number().int().nonnegative(), number: z.number().int().nonnegative(), name: z.string().nullable() }).nullable(),
  sources: z.array(
    SourceBase.extend({
      /** nulo quando nenhuma versão pronta usa esta fonte (o master dá 404) */
      masterUrl: z.string().nullable(),
      /** .vtt do sprite da barra; nulo até ser gerado */
      thumbsUrl: z.string().nullable(),
      previewUrl: z.string().nullable(),
    }).refine(sourceRoleRule, { message: 'role/slot incoerentes' }),
  ),
  versions: z.array(VersionSchema),
  audioTracks: z.array(AudioTrackSchema),
  subtitleTracks: z.array(SubtitleTrackSchema),
  /** jobs queued/running deste playable */
  activeJobs: z.array(JobSchema),
});

/** Espaço do disco de DATA_DIR em bytes; `committed` = o que falta dos envios em curso. */
export const DiskSchema = z.object({ free: z.number().nullable(), total: z.number().nullable(), reserve: z.number(), committed: z.number() });

const V1 = '/api/v1';

export const routes = {
  health: {
    method: 'GET', path: `${V1}/health`,
    response: z.object({
      status: z.literal('ok'), uptime: z.number(), version: z.string(),
      tmdbAvailable: z.boolean(), hwEncoder: z.string().nullable(), dbDriver: z.enum(['mysql', 'sqlite']),
      mediaServer: z.enum(['up', 'down', 'unknown', 'unconfigured', 'key_mismatch', 'dir_mismatch']),
    }),
  },
  getDisk: { method: 'GET', path: `${V1}/disk`, response: DiskSchema },
  /** `available` falso: a API subiu sem o Transmission configurado (as outras rotas de torrent respondem 503). */
  getTorrents: { method: 'GET', path: `${V1}/torrents`, response: z.object({ available: z.boolean(), items: z.array(TorrentSchema) }) },
  addTorrentMagnet: {
    method: 'POST', path: `${V1}/torrents/magnet`, body: z.object({ magnet: z.string().trim().min(1).max(MAGNET_MAX) }), response: TorrentSchema,
  },
  /** `content` em base64 */
  addTorrentFile: {
    method: 'POST', path: `${V1}/torrents/file`,
    body: z.object({ filename: z.string().min(1).max(255), content: z.string().min(1).max(Math.ceil((TORRENT_FILE_MAX_BYTES * 4) / 3) + 4) }),
    response: TorrentSchema,
  },
  startTorrent: {
    method: 'POST', path: `${V1}/torrents/:id/start`, params: idParams, body: z.object({ fileIds: z.array(id).min(1), imdbId: ImdbRef.optional() }), response: TorrentSchema,
  },
  controlTorrent: {
    method: 'POST', path: `${V1}/torrents/:id/:action`,
    params: z.object({ id: z.coerce.number().int().positive(), action: z.enum(['pause', 'resume', 'cancel', 'dismiss']) }), response: TorrentSchema,
  },
  /**
   * Referência de torrent por arquivo de origem (de onde o original pode ser obtido de novo). Todas pedem `torrent.manage`:
   * o link guardado pode trazer a chave pessoal de um rastreador privado, e só sai por estas rotas.
   */
  getTitleTorrentRefs: { method: 'GET', path: `${V1}/titles/:id/torrent-refs`, params: idParams, response: TitleTorrentRefsSchema },
  /** Lista os arquivos do torrent do link sem baixar o conteúdo; responde pelo banco quando o código já foi baixado antes. */
  lookupTorrentRef: {
    method: 'POST', path: `${V1}/torrent-refs/lookup`, body: z.object({ magnet: z.string().trim().min(1).max(MAGNET_MAX) }), response: TorrentLookupSchema,
  },
  /** Liga origens do título a arquivos do torrent (um pacote liga várias de uma vez); origem já ligada é trocada. 409 sem consulta recente. */
  linkTorrentRef: {
    method: 'POST', path: `${V1}/titles/:id/torrent-refs/link`, params: idParams,
    body: z.object({
      magnet: z.string().trim().min(1).max(MAGNET_MAX),
      links: z.array(z.object({ sourceId: id, fileIndex: z.number().int().nonnegative() })).min(1).max(TORRENT_REF_LINKS_MAX),
    }),
    response: TitleTorrentRefsSchema,
  },
  /** Troca o link (rastreadores, nome) de uma referência do título; o código tem de ser o mesmo (409 se for outro torrent). */
  updateTorrentRef: {
    method: 'PATCH', path: `${V1}/titles/:id/torrent-refs/:refId`,
    params: z.object({ id: z.coerce.number().int().positive(), refId: z.coerce.number().int().positive() }),
    body: z.object({ magnet: z.string().trim().min(1).max(MAGNET_MAX) }), response: TitleTorrentRefsSchema,
  },
  unlinkTorrentRef: { method: 'DELETE', path: `${V1}/sources/:id/torrent-ref`, params: idParams, response: ok },
  /** Métricas do servidor e do processo da API, para a tela da fila. Bytes em números inteiros; cpu.usage de 0 a 100. */
  metrics: {
    method: 'GET', path: `${V1}/metrics`,
    response: z.object({
      /** quando os números foram lidos (ISO) */
      at: z.string(),
      system: z.object({
        /** uso desde a leitura anterior (na primeira, desde o boot) */
        cpu: z.object({ usage: z.number(), cores: z.number().int(), model: z.string() }),
        memory: z.object({ total: z.number(), used: z.number() }),
        /** disco da pasta de dados; null se não deu para ler */
        disk: z.object({ total: z.number(), free: z.number() }).nullable(),
        uptime: z.number(),
        /** 1, 5 e 15 min; null no Windows, que não tem carga média */
        loadAvg: z.tuple([z.number(), z.number(), z.number()]).nullable(),
        platform: z.string(),
      }),
      process: z.object({
        uptime: z.number(), rss: z.number(), heapUsed: z.number(), heapTotal: z.number(), heapLimit: z.number(),
        version: z.string(), node: z.string(), dbDriver: z.enum(['mysql', 'sqlite']), hwEncoder: z.string().nullable(),
        jobs: z.object({ queued: z.number().int(), running: z.number().int() }),
      }),
    }),
  },
  listTitles: {
    method: 'GET', path: `${V1}/titles`,
    query: z.object({
      ...pagination,
      kind: TitleKind.optional(),
      /** slug da categoria */
      category: z.string().optional(),
      /** id do gênero; traz também os títulos dos gêneros filhos */
      genre: z.coerce.number().int().positive().optional(),
      tag: z.coerce.number().int().positive().optional(),
      /** traz também os títulos das coleções descendentes */
      collection: z.coerce.number().int().positive().optional(),
      /** id da pessoa (nosso): títulos em que ela está no elenco, na direção ou na criação */
      person: z.coerce.number().int().positive().optional(),
      q: z.string().optional(),
      year: z.coerce.number().int().optional(),
      sort: z.enum(['name', 'year', 'createdAt']).default('name'),
    }),
    response: paginated(TitleListItemSchema),
  },
  getTitle: { method: 'GET', path: `${V1}/titles/:id`, params: idParams, response: TitleDetailSchema },
  createTitle: { method: 'POST', path: `${V1}/titles`, body: TitleInput, response: TitleSchema },
  updateTitle: {
    method: 'PATCH', path: `${V1}/titles/:id`, params: idParams, body: TitleInput.partial(), response: TitleSchema,
  },
  /** Ver `deleteQuery` para a semântica de `deleteOriginals`. */
  deleteTitle: { method: 'DELETE', path: `${V1}/titles/:id`, params: idParams, query: deleteQuery, response: ok },
  listSeasons: {
    method: 'GET', path: `${V1}/titles/:id/seasons`, params: idParams, query: paginationQuery,
    response: paginated(SeasonListItemSchema),
  },
  listEpisodes: {
    method: 'GET', path: `${V1}/seasons/:id/episodes`, params: idParams, query: paginationQuery,
    response: paginated(EpisodeListItemSchema),
  },
  updateEpisode: {
    method: 'PATCH', path: `${V1}/episodes/:id`, params: idParams,
    body: z.object({ name: z.string().nullable(), overview: z.string().nullable(), number: z.number().int().nonnegative() }).partial(),
    response: EpisodeSchema,
  },
  /**
   * Traz do TMDB todas as temporadas e episódios da série; o que veio do TMDB troca o que foi escrito à mão. Nunca apaga.
   * `*Updated` conta só a linha que já existia e mudou de valor; sem nenhuma criação nem mudança (as quatro contagens em zero),
   * nada é gravado, nem a atividade.
   */
  syncTitleTmdb: {
    method: 'POST', path: `${V1}/titles/:id/tmdb-sync`, params: idParams,
    response: z.object({ seasonsCreated: z.number().int(), seasonsUpdated: z.number().int(), episodesCreated: z.number().int(), episodesUpdated: z.number().int() }),
  },
  tmdbSearch: {
    method: 'GET', path: `${V1}/tmdb/search`,
    query: z.object({ q: z.string().min(1), kind: TmdbKind.optional(), year: z.coerce.number().int().optional() }),
    response: z.object({ items: z.array(TmdbResultSchema) }),
  },
  tmdbFind: {
    method: 'GET', path: `${V1}/tmdb/find/:imdbId`, params: z.object({ imdbId: ImdbRef }), response: ImdbMatchSchema,
  },
  tmdbDetails: {
    method: 'GET', path: `${V1}/tmdb/:kind/:id`,
    params: z.object({ kind: TmdbKind, id: z.coerce.number().int().positive() }),
    response: TmdbResultSchema.extend({
      genres: z.array(z.object({ tmdbId: z.number().int(), name: z.string() })), originalLanguage: z.string().nullable(),
      runtime: z.number().int().nullable(), backdropPath: z.string().nullable(),
      collection: z.object({
        tmdbId: z.number().int(), name: z.string(), posterPath: z.string().nullable(), backdropPath: z.string().nullable(),
      }).nullable(),
      /** sugestão já traduzida para o catálogo; o dono confirma na tela */
      suggested: z.object({ categoryIds: z.array(id), genreIds: z.array(id) }),
      keywords: z.array(z.object({ tmdbId: z.number().int(), name: z.string(), tagId: id.nullable(), tagName: z.string().nullable() })),
      /** faixa do Brasil, ou a dos EUA convertida; null sem nenhuma das duas */
      ageRating: z.object({ value: AgeRating, source: z.enum(['br', 'us']) }).nullable(),
      voteAverage: z.number().nullable(), voteCount: z.number().int().nullable(), tagline: z.string().nullable(),
      status: z.string().nullable(), releaseDate: z.string().nullable(), countries: z.array(z.string()),
    }),
  },
  /** Pessoa do catálogo, para o cabeçalho do catálogo filtrado por ela. */
  getPerson: { method: 'GET', path: `${V1}/people/:id`, params: idParams, response: PersonSchema },
  /**
   * Relê o título no TMDB (sem cache) e grava só o que é do TMDB: faixa automática, nota, frase, situação, estreia, países,
   * elenco, direção, criação e empresas. Nome, sinopse, imagens e a faixa escolhida à mão ficam como estão. Sem vínculo: 409.
   */
  refreshTitleTmdb: { method: 'POST', path: `${V1}/titles/:id/tmdb-refresh`, params: idParams, response: TitleSchema },
  listCategories: { method: 'GET', path: `${V1}/categories`, response: z.object({ items: z.array(CategorySchema) }) },
  createCategory: { method: 'POST', path: `${V1}/categories`, body: z.object({ names: AxisNamesInput }), response: CategorySchema },
  updateCategory: {
    method: 'PATCH', path: `${V1}/categories/:id`, params: idParams,
    body: z.object({ names: AxisNamesInput.optional(), position: z.number().int().nonnegative().optional() }), response: CategorySchema,
  },
  /** tira a categoria dos títulos e solta os gêneros presos a ela */
  deleteCategory: { method: 'DELETE', path: `${V1}/categories/:id`, params: idParams, response: ok },
  /** árvore achatada: todos os gêneros, com `parentId` */
  listGenres: { method: 'GET', path: `${V1}/genres`, query: z.object({ q: z.string().optional() }), response: z.object({ items: z.array(GenreSchema) }) },
  createGenre: {
    method: 'POST', path: `${V1}/genres`,
    body: z.object({ names: AxisNamesInput, parentId: id.optional(), categoryId: id.optional() }), response: GenreSchema,
  },
  updateGenre: {
    method: 'PATCH', path: `${V1}/genres/:id`, params: idParams,
    body: z.object({ names: AxisNamesInput.optional(), parentId: id.nullable().optional(), categoryId: id.nullable().optional() }), response: GenreSchema,
  },
  deleteGenre: { method: 'DELETE', path: `${V1}/genres/:id`, params: idParams, response: ok },
  listTags: { method: 'GET', path: `${V1}/tags`, query: z.object({ q: z.string().optional() }), response: z.object({ items: z.array(TagSchema) }) },
  updateTag: { method: 'PATCH', path: `${V1}/tags/:id`, params: idParams, body: z.object({ names: AxisNamesInput }), response: TagSchema },
  deleteTag: { method: 'DELETE', path: `${V1}/tags/:id`, params: idParams, response: ok },
  listCollections: {
    method: 'GET', path: `${V1}/collections`,
    query: z.object({
      ...pagination, q: z.string().optional(), kind: CollectionKind.optional(),
      /** só as que não estão dentro de nenhuma */
      root: z.literal('1').optional(),
    }),
    response: paginated(CollectionSchema),
  },
  fillCollectionsFromTmdb: {
    method: 'POST', path: `${V1}/collections/tmdb-fill`,
    response: z.object({
      added: z.number().int().nonnegative(),
      collections: z.array(z.object({ id: z.number().int().positive(), name: z.string(), added: z.number().int().nonnegative() })),
    }),
  },
  getCollection: { method: 'GET', path: `${V1}/collections/:id`, params: idParams, response: CollectionDetailSchema },
  createCollection: {
    method: 'POST', path: `${V1}/collections`,
    body: z.object({
      names: LabelNamesInput, kind: CollectionKind.optional(), tmdbCollectionId: z.number().int().positive().optional(),
      posterPath: z.string().nullable().optional(), backdropPath: z.string().nullable().optional(),
      /** sem imagem do TMDB, copia o pôster e o fundo deste título */
      imageFromTitleId: id.optional(),
    }),
    response: CollectionSchema,
  },
  /** `items` substitui os itens, na ordem; pôr uma coleção que contém esta (ou ela mesma) é ciclo: 409 */
  updateCollection: {
    method: 'PATCH', path: `${V1}/collections/:id`, params: idParams,
    body: z.object({
      names: LabelNamesInput.optional(),
      kind: CollectionKind.optional(),
      items: z.array(z.union([z.object({ titleId: id }), z.object({ collectionId: id })]).and(z.object({ role: CollectionRole.optional() }))).optional(),
      posterFromTitleId: id.optional(),
      backdropFromTitleId: id.optional(),
    }),
    response: CollectionSchema,
  },
  deleteCollection: { method: 'DELETE', path: `${V1}/collections/:id`, params: idParams, response: ok },
  getSimilar: { method: 'GET', path: `${V1}/titles/:id/similar`, params: idParams, response: z.object({ items: z.array(TitleListItemSchema) }) },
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
      /** legendas do torrent a ligar: omitido, as do par; `[]`, nenhuma */
      subtitleFileIds: z.array(id).optional(),
    }).refine((b) => (b.titleId === undefined) !== (b.newTitle === undefined), {
      message: 'Informe titleId ou newTitle (um dos dois)',
    }),
    response: PlayableSchema,
  },
  getLooseSubtitles: { method: 'GET', path: `${V1}/loose-subtitles`, response: z.object({ items: z.array(LooseSubtitleSchema) }) },
  deleteLooseSubtitle: { method: 'DELETE', path: `${V1}/loose-subtitles/:id`, params: idParams, response: ok },
  /** A legenda solta continua na lista depois de ligada. */
  attachLooseSubtitle: {
    method: 'POST', path: `${V1}/sources/:id/loose-subtitle`, params: idParams,
    body: z.object({ looseId: id, language: LanguageCodeSchema, label: z.string().max(60).nullable() }),
    response: SubtitleTrackSchema,
  },
  identifyIncoming: {
    method: 'POST', path: `${V1}/incoming/:id/identify`, params: idParams, body: z.object({ imdbId: ImdbRef }), response: IncomingFileSchema,
  },
  discardIncoming: { method: 'DELETE', path: `${V1}/incoming/:id`, params: idParams, response: ok },
  getPlayable: { method: 'GET', path: `${V1}/playables/:id`, params: idParams, response: PlayableDetailSchema },
  getNextEpisode: { method: 'GET', path: `${V1}/playables/:id/next`, params: idParams, response: z.object({ next: NextEpisodeSchema.nullable() }) },
  /** Mesma semântica de `deleteOriginals` de `deleteTitle`. */
  deletePlayable: {
    method: 'DELETE', path: `${V1}/playables/:id`, params: idParams, query: deleteQuery, response: ok,
  },
  deleteSource: {
    // só fonte custom: a original se troca, não se apaga solta
    method: 'DELETE', path: `${V1}/sources/:id`, params: idParams, response: ok,
  },
  activateVersion: {
    method: 'POST', path: `${V1}/playables/:id/versions/:slot/activate`, params: slotParams, response: VersionSchema,
  },
  deactivateVersion: {
    method: 'POST', path: `${V1}/playables/:id/versions/:slot/deactivate`, params: slotParams, response: VersionSchema,
  },
  updateAudioTrack: {
    method: 'PATCH', path: `${V1}/audio-tracks/:id`, params: idParams,
    body: z.object({ enabled: z.boolean(), isDefault: z.boolean(), label: z.string().nullable(), language: LanguageCodeSchema }).partial(),
    response: AudioTrackSchema,
  },
  updateSubtitleTrack: {
    method: 'PATCH', path: `${V1}/subtitle-tracks/:id`, params: idParams,
    body: z.object({ enabled: z.boolean(), isDefault: z.boolean(), forced: z.boolean(), label: z.string().nullable(), language: LanguageCodeSchema }).partial(),
    response: SubtitleTrackSchema,
  },
  addSubtitle: {
    method: 'POST', path: `${V1}/sources/:id/subtitles`, params: idParams,
    body: z.object({ filename: z.string().min(1).max(255), language: LanguageCodeSchema, label: z.string().max(60).nullable(), content: z.string().min(1).max(SUBTITLE_MAX_BYTES) }),
    response: SubtitleTrackSchema,
  },
  deleteSubtitleTrack: {
    // só legenda enviada; a embutida no arquivo se desliga, não se apaga
    method: 'DELETE', path: `${V1}/subtitle-tracks/:id`, params: idParams, response: ok,
  },
  refreshThumbnails: {
    method: 'POST', path: `${V1}/sources/:id/refresh-thumbnails`, params: idParams, response: z.array(JobSchema),
  },
  listJobs: {
    method: 'GET', path: `${V1}/jobs`,
    query: z.object({
      ...pagination,
      state: JobState.optional(),
      kind: JobKind.optional(),
      playableId: z.coerce.number().int().positive().optional(),
    }),
    response: paginated(JobSchema),
  },
  cancelJob: { method: 'POST', path: `${V1}/jobs/:id/cancel`, params: idParams, response: JobSchema },
  retryJob: { method: 'POST', path: `${V1}/jobs/:id/retry`, params: idParams, response: JobSchema },
  listActivity: {
    method: 'GET', path: `${V1}/activity`,
    query: z.object({
      ...pagination,
      entity: ActivityEntity.optional(),
      entityId: z.coerce.number().int().optional(),
      actor: z.string().optional(),
    }),
    response: paginated(ActivitySchema),
  },
  listRooms: { method: 'GET', path: `${V1}/rooms`, query: paginationQuery, response: paginated(RoomSchema) },
  getRoom: { method: 'GET', path: `${V1}/rooms/:id`, params: z.object({ id: z.string().min(1) }), response: RoomSchema },
  createRoom: {
    method: 'POST', path: `${V1}/rooms`,
    /** `startAt`: posição inicial em segundos (a sala nasce pausada ali); omitida, a sala começa em 0 */
    body: z.object({ playableId: z.number().int().positive(), name: z.string().trim().min(1).max(60), password: RoomPassword.optional(), startAt: z.number().min(0).optional() }),
    response: CreatedRoomSchema,
  },
  /** com o dono na sala, só ele encerra (`ownerKey` no corpo, nunca na URL, que vai para o log); sem o dono, qualquer um, salvo em sala com senha (aí só com a chave) */
  closeRoom: {
    method: 'DELETE', path: `${V1}/rooms/:id`, params: z.object({ id: z.string().min(1) }),
    body: z.object({ ownerKey: z.string().max(128).optional() }).nullish(), response: ok,
  },
  /** cria a sessão e grava o cookie `fc_session`; `username` é "e-mail ou usuário" (com @, procura pelo e-mail); erro sempre igual para conta ou senha errada */
  authLogin: {
    method: 'POST', path: `${V1}/auth/login`,
    body: z.object({ username: z.string().trim().min(1).max(254), password: z.string().min(1).max(256) }),
    response: z.object({ account: SessionAccountSchema }),
  },
  /** encerra a sessão do cookie (se houver) e o apaga; responde 204 sem corpo */
  authLogout: { method: 'POST', path: `${V1}/auth/logout`, response: z.null() },
  /** sempre 200: sem sessão, `account` é nulo; `mail`: o servidor envia e-mail (MAIL_DRIVER) */
  authMe: { method: 'GET', path: `${V1}/auth/me`, response: z.object({ account: SessionAccountSchema.nullable(), mail: z.boolean(), publicUrl: z.string().nullable() }) },
  /** troca a senha da conta da sessão e encerra as outras sessões dela */
  authPassword: {
    method: 'POST', path: `${V1}/auth/password`,
    body: z.object({ current: z.string().min(1).max(256), next: NewPasswordSchema }),
    response: z.object({ account: SessionAccountSchema }),
  },
  /** troca o nome mostrado da própria conta (o que aparece nas salas e na atividade) */
  authProfile: {
    method: 'PATCH', path: `${V1}/auth/profile`, body: z.object({ displayName: DisplayNameSchema }), response: z.object({ account: SessionAccountSchema }),
  },
  /** as sessões abertas da própria conta, a mais recente primeiro; `current`: a de quem pede */
  listMySessions: { method: 'GET', path: `${V1}/auth/sessions`, response: z.object({ items: z.array(MySessionSchema) }) },
  /** encerra outra sessão da própria conta; a atual: 409 (use "Sair"); de outra conta, encerrada ou inexistente: 404 */
  endMySession: { method: 'DELETE', path: `${V1}/auth/sessions/:id`, params: idParams, response: ok },
  // rotas de token (convite e redefinição): públicas, com o limite de tentativas por endereço do login; o token vai no corpo, nunca
  // na URL. Todo token que não vale dá 404 com INVITE_INVALID ou RESET_INVALID, sempre a mesma resposta
  /** confere o convite e devolve o e-mail dele */
  inviteCheck: { method: 'POST', path: `${V1}/auth/invite/check`, body: z.object({ token: tokenBody }), response: z.object({ email: z.string() }) },
  /** cria a conta do convite (cargo do convite, sem troca pendente), consome o convite e abre a sessão (cookie `fc_session`) */
  authRegister: {
    method: 'POST', path: `${V1}/auth/register`, body: z.object({ token: tokenBody, password: NewPasswordSchema }), response: z.object({ account: SessionAccountSchema }),
  },
  /** confere o link de redefinição e devolve o rótulo da conta (usuário, senão e-mail) */
  resetCheck: { method: 'POST', path: `${V1}/auth/reset/check`, body: z.object({ token: tokenBody }), response: z.object({ account: z.string() }) },
  /** troca a senha pelo link, desliga a troca pendente e encerra todas as sessões da conta */
  authReset: { method: 'POST', path: `${V1}/auth/reset`, body: z.object({ token: tokenBody, password: NewPasswordSchema }), response: ok },
  // convites: invites.manage; convidar para cargo que não é o Usuário pede também accounts.manage, e ninguém convida para cargo com
  // permissão que não tem
  /** todos os convites (pendentes, usados, vencidos e revogados), do mais novo para o mais velho, sem paginação */
  listInvites: { method: 'GET', path: `${V1}/invites`, response: z.object({ items: z.array(InviteSchema) }) },
  /** `roleId` omitido: o cargo Usuário; e-mail que já tem conta: 409; revoga o convite pendente do mesmo e-mail; o token sai só aqui */
  createInvite: { method: 'POST', path: `${V1}/invites`, body: z.object({ email: EmailSchema, roleId: id.optional() }), response: CreatedInviteSchema },
  /** só o pendente (senão 409) */
  revokeInvite: { method: 'DELETE', path: `${V1}/invites/:id`, params: idParams, response: ok },
  /** revoga o anterior (se pendente) e cria outro com o mesmo e-mail e cargo; convite usado: 409 */
  renewInvite: { method: 'POST', path: `${V1}/invites/:id/renew`, params: idParams, response: CreatedInviteSchema },
  // cadastros da administração: contas, cargos e sessões pedem accounts.manage; configurações, settings.manage.
  // Regra de todos: sempre sobra ao menos uma conta ligada cujo cargo tem accounts.manage (senão 409).
  listAccounts: { method: 'GET', path: `${V1}/accounts`, response: z.object({ items: z.array(AccountSchema) }) },
  /** nasce com a troca de senha obrigatória; `displayName` omitido vale o usuário; usuário repetido: 409 */
  createAccount: {
    method: 'POST', path: `${V1}/accounts`,
    body: z.object({ username: UsernameSchema, displayName: DisplayNameSchema.optional(), password: NewPasswordSchema, roleId: id }),
    response: AccountSchema,
  },
  /** `disabled: true` desliga e encerra as sessões da conta; a própria conta não se desliga (409); `email` põe ou troca (repetido: 409) */
  updateAccount: {
    method: 'PATCH', path: `${V1}/accounts/:id`, params: idParams,
    body: z.object({ displayName: DisplayNameSchema, roleId: id, disabled: z.boolean(), email: EmailSchema }).partial(), response: AccountSchema,
  },
  /** repõe a senha de outra conta (a própria usa `authPassword`: 409), liga a troca obrigatória e encerra as sessões dela */
  resetAccountPassword: {
    method: 'POST', path: `${V1}/accounts/:id/password`, params: idParams, body: z.object({ password: NewPasswordSchema }), response: AccountSchema,
  },
  /** link de redefinição (24 h, uso único) de outra conta (a própria: 409); revoga os pendentes dela; o token sai só aqui */
  createResetLink: { method: 'POST', path: `${V1}/accounts/:id/reset-link`, params: idParams, response: ResetLinkSchema },
  /** encerra as sessões abertas da conta; na própria, menos a de quem pede */
  endAccountSessions: {
    method: 'DELETE', path: `${V1}/accounts/:id/sessions`, params: idParams, response: z.object({ count: z.number().int().nonnegative() }),
  },
  listRoles: { method: 'GET', path: `${V1}/roles`, response: z.object({ items: z.array(RoleSchema) }) },
  /** o slug sai do nome; permissão fora de PERMISSIONS: 400 */
  createRole: {
    method: 'POST', path: `${V1}/roles`, body: z.object({ name: RoleNameSchema, permissions: z.array(PermissionSchema) }), response: RoleSchema,
  },
  /** `permissions` troca a lista inteira; cargo de sistema não muda de nome e o `admin` não perde permissão (409) */
  updateRole: {
    method: 'PATCH', path: `${V1}/roles/:id`, params: idParams,
    body: z.object({ name: RoleNameSchema, permissions: z.array(PermissionSchema) }).partial(), response: RoleSchema,
  },
  /** cargo de sistema ou com alguma conta (desligada inclusive) não se apaga: 409 */
  deleteRole: { method: 'DELETE', path: `${V1}/roles/:id`, params: idParams, response: ok },
  /** sessões abertas (nem encerradas nem vencidas) de todas as contas, a mais recente primeiro */
  listSessions: { method: 'GET', path: `${V1}/sessions`, response: z.object({ items: z.array(OpenSessionSchema) }) },
  /** a própria também se encerra (o cookie é apagado); encerrada, vencida ou inexistente: 404 */
  endSession: { method: 'DELETE', path: `${V1}/sessions/:id`, params: idParams, response: ok },
  /** as chaves do registro SETTINGS, na ordem dele */
  listSettings: { method: 'GET', path: `${V1}/settings`, response: z.object({ items: z.array(SettingSchema) }) },
  /** chave fora do registro: 404; valor que o schema da chave não aceita: 400 */
  updateSetting: {
    method: 'PATCH', path: `${V1}/settings/:key`, params: z.object({ key: z.string().min(1).max(64) }), body: z.object({ value: z.unknown() }), response: SettingSchema,
  },
  // progresso de quem assiste: sempre da conta da sessão, sem permissão própria. `account` é a conta de que a aba acha que é (o cookie vale
  // para o navegador todo, e outra aba pode ter trocado de conta): só serve para o servidor recusar com 409 ACCOUNT_MISMATCH, nunca escolhe dados
  /** o que está na conta: um registro por vídeo e os títulos tirados da lista, em ordem crescente de vídeo e de título */
  getProgress: { method: 'GET', path: `${V1}/progress`, query: progressAccountQuery, response: ProgressStateSchema },
  /**
   * grava em lote (até PROGRESS_BATCH_MAX de cada lista) e devolve o estado final dos vídeos e títulos mandados que existem. Por registro, vale
   * o `changedAt` mais recente (igual ou mais velho que o do servidor é ignorado); data no futuro vira a hora do servidor; vídeo ou título
   * inexistente é ignorado sem erro e não volta na resposta; o título de cada vídeo vem do servidor
   */
  syncProgress: { method: 'PUT', path: `${V1}/progress`, query: progressAccountQuery, body: ProgressBatchSchema, response: ProgressStateSchema },
} as const satisfies Record<string, RouteDef>;

/**
 * As rotas que não pedem sessão (lista fechada; toda outra pede). Lida pela API (teste do mundo fechado), pela web (401 destas não é
 * sessão perdida) e pelo simulado. Logout e troca de senha conferem a sessão por dentro e precisam valer com a troca pendente.
 */
export const PUBLIC_ROUTES = ['health', 'authMe', 'authLogin', 'authLogout', 'authPassword', 'inviteCheck', 'authRegister', 'resetCheck', 'authReset'] as const satisfies readonly (keyof typeof routes)[];
