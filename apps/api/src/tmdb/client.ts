import { IMDB_UNKNOWN, TmdbResultSchema, type ImdbMatchSchema, type routes } from '@friend-cine/shared';
import type { z } from 'zod';
import { AppError } from '../errors.js';

export type TmdbResult = z.infer<typeof TmdbResultSchema>;
export type ImdbMatch = z.infer<typeof ImdbMatchSchema>;
/** O que o TMDB dá; a sugestão para o catálogo (`suggested`) quem monta é a rota. */
export type TmdbDetails = Omit<z.infer<(typeof routes.tmdbDetails)['response']>, 'suggested'> & TmdbCredits & TmdbMedia;

/** Trailer e logo: só o refresh usa; a rota `tmdbDetails` não os envia. */
export interface TmdbMedia { trailerKey: string | null; logoPath: string | null }

export interface TmdbPerson { tmdbId: number; name: string; profilePath: string | null }
export interface TmdbCompany { tmdbId: number; name: string; logoPath: string | null }
/** Elenco, direção, criação e empresas: só o refresh usa; a rota `tmdbDetails` não os envia (o zod da resposta descarta). */
export interface TmdbCredits {
  cast: (TmdbPerson & { character: string | null })[];
  directors: TmdbPerson[];
  creators: TmdbPerson[];
  studios: TmdbCompany[];
  networks: TmdbCompany[];
}

export interface TmdbSeasonRef { number: number }
export interface TmdbEpisode { number: number; name: string | null; overview: string | null; stillPath: string | null; airDate: string | null }
export interface TmdbSeason { number: number; name: string | null; overview: string | null; posterPath: string | null; episodes: TmdbEpisode[] }

export interface TmdbClient {
  readonly available: boolean;
  search(q: string, opts?: { kind?: 'movie' | 'tv'; year?: number }): Promise<TmdbResult[]>;
  /** `fresh`: lê sem o cache (o botão de atualizar); o resto usa o cache de 24 h. */
  details(kind: 'movie' | 'tv', id: number, opts?: { fresh?: boolean }): Promise<TmdbDetails>;
  /** Números das temporadas da série (inclui a 0, dos especiais). Sem cache: temporada nova tem de aparecer no mesmo dia. */
  tvSeasons(id: number): Promise<TmdbSeasonRef[]>;
  /** Uma temporada com os episódios; sem cache, pois série em lançamento muda no mesmo dia. */
  season(id: number, number: number, language?: 'pt-BR' | 'en-US'): Promise<TmdbSeason>;
  /** O título de um id do IMDb já normalizado (`tt…`); id de episódio traz a série, a temporada e o número. 404 se o TMDB não o conhece. */
  find(imdbId: string): Promise<ImdbMatch>;
}

const BASE = 'https://api.themoviedb.org/3';
const TIMEOUT_MS = 8000;
export const UNAVAILABLE = 'TMDB indisponível: configure TMDB_API_TOKEN ou TMDB_API_KEY, ou preencha à mão';

type Raw = Record<string, unknown>;
const str = (v: unknown): string | null => (typeof v === 'string' && v !== '' ? v : null);
const yearOf = (date: unknown): number | null => {
  const m = /^(\d{4})/.exec(typeof date === 'string' ? date : '');
  return m ? Number(m[1]) : null;
};

const isObj = (v: unknown): v is Raw => typeof v === 'object' && v !== null;

// item fora da forma (sem id inteiro ou sem nome) é descartado, como os gêneros
function collectionOf(c: unknown): TmdbDetails['collection'] {
  if (!isObj(c) || !Number.isInteger(c.id) || !str(c.name)) return null;
  return { tmdbId: c.id as number, name: c.name as string, posterPath: str(c.poster_path), backdropPath: str(c.backdrop_path) };
}

// filme manda `keywords.keywords`, série manda `keywords.results`; `tagId` e `tagName` quem preenche é a rota
function keywordsOf(kind: 'movie' | 'tv', k: unknown): TmdbDetails['keywords'] {
  const list = isObj(k) ? k[kind === 'movie' ? 'keywords' : 'results'] : undefined;
  if (!Array.isArray(list)) return [];
  return list.flatMap((x) => (isObj(x) && Number.isInteger(x.id) && str(x.name) ? [{ tmdbId: x.id as number, name: x.name as string, tagId: null, tagName: null }] : []));
}

const isoDate = (v: unknown): string | null => (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : null);

const AGE_RATINGS = ['L', '10', '12', '14', '16', '18'];
// faixa dos EUA → a mais próxima da brasileira; o que não está aqui (NR, TV-Y7-FV...) é ignorado
const US_TO_BR: Record<'movie' | 'tv', Record<string, string>> = {
  movie: { G: 'L', PG: '10', 'PG-13': '12', R: '16', 'NC-17': '18' },
  tv: { 'TV-Y': 'L', 'TV-G': 'L', 'TV-Y7': '10', 'TV-PG': '10', 'TV-14': '14', 'TV-MA': '18' },
};

/** Valores de um país: no filme, o `certification` de cada lançamento (cinema, tipo 3, primeiro); na série, o `rating`. */
function certificationsOf(kind: 'movie' | 'tv', block: unknown, country: string): string[] {
  const list = isObj(block) && Array.isArray(block.results) ? block.results : [];
  const entry = list.find((x) => isObj(x) && x.iso_3166_1 === country);
  if (!isObj(entry)) return [];
  if (kind === 'tv') return [str(entry.rating) ?? ''];
  const dates = (Array.isArray(entry.release_dates) ? entry.release_dates : []).filter(isObj);
  return [...dates.filter((d) => d.type === 3), ...dates.filter((d) => d.type !== 3)].map((d) => str(d.certification) ?? '');
}

function ageRatingOf(kind: 'movie' | 'tv', r: Raw): TmdbDetails['ageRating'] {
  const block = kind === 'movie' ? r.release_dates : r.content_ratings;
  const br = certificationsOf(kind, block, 'BR').find((c) => AGE_RATINGS.includes(c));
  if (br) return { value: br as NonNullable<TmdbDetails['ageRating']>['value'], source: 'br' };
  const us = certificationsOf(kind, block, 'US').map((c) => US_TO_BR[kind][c]).find((c) => c !== undefined);
  return us ? { value: us as NonNullable<TmdbDetails['ageRating']>['value'], source: 'us' } : null;
}

// série manda `origin_country`; o filme só tem os países de produção
function countriesOf(r: Raw): string[] {
  const code = (v: unknown): v is string => typeof v === 'string' && /^[A-Z]{2}$/.test(v);
  const origin = Array.isArray(r.origin_country) ? r.origin_country.filter(code) : [];
  if (origin.length) return origin;
  return (Array.isArray(r.production_countries) ? r.production_countries : []).flatMap((c) => (isObj(c) && code(c.iso_3166_1) ? [c.iso_3166_1] : []));
}

const CAST_LIMIT = 20;
const list = (v: unknown): Raw[] => (Array.isArray(v) ? v.filter(isObj) : []);
/** Item com id inteiro e nome, sem repetir o id; o resto é descartado, como os gêneros. */
function distinct<T>(items: Raw[], pick: (x: Raw) => T & { tmdbId: number }): T[] {
  const seen = new Set<number>();
  return items.flatMap((x) => {
    if (!Number.isInteger(x.id) || !str(x.name) || seen.has(x.id as number)) return [];
    seen.add(x.id as number);
    return [pick(x)];
  });
}
// nome em VARCHAR(255): corta por caractere (não parte par substituto)
const cut = (s: string) => Array.from(s).slice(0, 255).join('');
const personOf = (x: Raw): TmdbPerson => ({ tmdbId: x.id as number, name: cut(x.name as string), profilePath: str(x.profile_path) });
const companyOf = (x: Raw): TmdbCompany => ({ tmdbId: x.id as number, name: cut(x.name as string), logoPath: str(x.logo_path) });

// série: o personagem é o do papel com mais episódios
const characterOf = (kind: 'movie' | 'tv', x: Raw): string | null => {
  if (kind === 'movie') return str(x.character);
  const roles = list(x.roles).sort((a, b) => (Number(b.episode_count) || 0) - (Number(a.episode_count) || 0));
  return str(roles[0]?.character);
};

function creditsOf(kind: 'movie' | 'tv', r: Raw): TmdbCredits {
  const block = r[kind === 'movie' ? 'credits' : 'aggregate_credits'];
  const order = (x: Raw) => (typeof x.order === 'number' ? x.order : Infinity);
  const cast = isObj(block) ? list(block.cast).sort((a, b) => order(a) - order(b)) : [];
  const crew = isObj(block) ? list(block.crew).filter((x) => x.job === 'Director') : [];
  return {
    cast: distinct(cast, (x) => ({ ...personOf(x), character: characterOf(kind, x) })).slice(0, CAST_LIMIT),
    directors: kind === 'movie' ? distinct(crew, personOf) : [],
    creators: kind === 'tv' ? distinct(list(r.created_by), personOf) : [],
    studios: distinct(list(r.production_companies), companyOf),
    networks: kind === 'tv' ? distinct(list(r.networks), companyOf) : [],
  };
}

// a chave vai para uma URL: só o formato do YouTube passa
const YT_KEY = /^[A-Za-z0-9_-]{6,20}$/;
// o caminho tem de passar na rota de imagens, que não aceita svg
const LOGO_PATH = /^\/[A-Za-z0-9_-]+\.png$/;
const rank = (lang: unknown, order: unknown[]) => order.indexOf(lang ?? null);

/** Trailer do YouTube: português antes de inglês; no idioma, oficial antes e depois o mais recente. Sem trailer, null (teaser não vale). */
function trailerOf(r: Raw): string | null {
  const best = list(isObj(r.videos) ? r.videos.results : undefined)
    .filter((v) => v.site === 'YouTube' && v.type === 'Trailer' && typeof v.key === 'string' && YT_KEY.test(v.key) && rank(v.iso_639_1, ['pt', 'en']) >= 0)
    .sort((a, b) =>
      rank(a.iso_639_1, ['pt', 'en']) - rank(b.iso_639_1, ['pt', 'en'])
      || Number(b.official === true) - Number(a.official === true)
      || (str(b.published_at) ?? '').localeCompare(str(a.published_at) ?? ''))[0];
  return best ? (best.key as string) : null;
}

/** Logo do título: pt, depois en, depois sem idioma; no idioma, a maior nota. Só png. */
function logoOf(r: Raw): string | null {
  const order = ['pt', 'en', null];
  const best = list(isObj(r.images) ? r.images.logos : undefined)
    .filter((l) => typeof l.file_path === 'string' && LOGO_PATH.test(l.file_path) && rank(l.iso_639_1, order) >= 0)
    .sort((a, b) => rank(a.iso_639_1, order) - rank(b.iso_639_1, order) || (Number(b.vote_average) || 0) - (Number(a.vote_average) || 0))[0];
  return best ? (best.file_path as string) : null;
}

function mapSeason(r: Raw, number: number): TmdbSeason {
  const eps = Array.isArray(r.episodes) ? r.episodes : [];
  return {
    number,
    name: str(r.name),
    overview: str(r.overview),
    posterPath: str(r.poster_path),
    // episódio sem número inteiro é descartado, como os gêneros
    episodes: eps.flatMap((e) =>
      isObj(e) && Number.isInteger(e.episode_number)
        ? [{ number: e.episode_number as number, name: str(e.name), overview: str(e.overview), stillPath: str(e.still_path), airDate: isoDate(e.air_date) }]
        : [],
    ),
  };
}

function mapResult(kind: 'movie' | 'tv', r: Raw): TmdbResult {
  const movie = kind === 'movie';
  return {
    tmdbId: r.id as number,
    tmdbKind: kind,
    name: str(movie ? r.title : r.name) ?? '',
    originalName: str(movie ? r.original_title : r.original_name),
    year: yearOf(movie ? r.release_date : r.first_air_date),
    overview: str(r.overview),
    posterPath: str(r.poster_path),
  };
}

function mapDetails(kind: 'movie' | 'tv', id: number, r: Raw): TmdbDetails {
  if (typeof r !== 'object' || r === null) throw new AppError('TMDB_UNAVAILABLE', UNAVAILABLE, 503);
  const eps = Array.isArray(r.episode_run_time) ? (r.episode_run_time as unknown[]) : [];
  const runtime = kind === 'movie' ? r.runtime : eps[0];
  return {
    ...mapResult(kind, { ...r, id }),
    genres: Array.isArray(r.genres)
      ? (r.genres as Raw[]).flatMap((g) => (isObj(g) && Number.isInteger(g.id) && typeof g.name === 'string' ? [{ tmdbId: g.id as number, name: g.name }] : []))
      : [],
    originalLanguage: str(r.original_language),
    // o TMDB manda 0 quando não sabe
    runtime: Number.isInteger(runtime) && (runtime as number) > 0 ? (runtime as number) : null,
    backdropPath: str(r.backdrop_path),
    collection: collectionOf(r.belongs_to_collection),
    keywords: keywordsOf(kind, r.keywords),
    ageRating: ageRatingOf(kind, r),
    // sem voto o TMDB manda 0 nos dois
    voteAverage: Number(r.vote_count) > 0 && typeof r.vote_average === 'number' ? r.vote_average : null,
    voteCount: Number.isInteger(r.vote_count) && (r.vote_count as number) > 0 ? (r.vote_count as number) : null,
    tagline: str(r.tagline),
    status: str(r.status),
    releaseDate: isoDate(kind === 'movie' ? r.release_date : r.first_air_date),
    countries: countriesOf(r),
    ...creditsOf(kind, r),
    trailerKey: trailerOf(r),
    logoPath: logoOf(r),
  };
}

export function createTmdbClient(opts: {
  apiKey?: string;
  fetch?: typeof fetch;
  ttlMs?: number;
  maxEntries?: number;
}): TmdbClient {
  const { apiKey } = opts;
  const doFetch = opts.fetch ?? fetch;
  const ttlMs = opts.ttlMs ?? 24 * 3600_000;
  const maxEntries = opts.maxEntries ?? 500;
  const cache = new Map<string, { at: number; value: unknown }>();
  const unavailable = () => new AppError('TMDB_UNAVAILABLE', UNAVAILABLE, 503);

  // `map` roda antes do cache: guarda-se o resultado já mapeado, não a resposta bruta (com créditos ela chega a megabytes)
  async function get<T = Raw>(pathname: string, params: Record<string, string | number | undefined>, { fresh = false, map }: { fresh?: boolean; map?: (r: Raw) => T } = {}): Promise<T> {
    if (!apiKey) throw unavailable();
    const url = new URL(BASE + pathname);
    url.searchParams.set('language', 'pt-BR');
    for (const [k, v] of Object.entries(params)) if (v !== undefined) url.searchParams.set(k, String(v));
    // a chave não entra na URL de cache nem em log
    const key = url.toString();
    const hit = fresh ? undefined : cache.get(key);
    if (hit && Date.now() - hit.at < ttlMs) return hit.value as T;

    const headers: Record<string, string> = {};
    if (apiKey.startsWith('eyJ')) headers.Authorization = `Bearer ${apiKey}`;
    else url.searchParams.set('api_key', apiKey);

    let res: Response;
    try {
      res = await doFetch(url, { headers, signal: AbortSignal.timeout(TIMEOUT_MS) });
    } catch {
      throw unavailable();
    }
    if (res.status === 404) throw new AppError('NOT_FOUND', 'Não encontrado no TMDB', 404);
    if (!res.ok) throw unavailable();
    let value: T;
    try {
      const raw = (await res.json()) as Raw;
      value = map ? map(raw) : (raw as T);
    } catch (err) {
      if (err instanceof AppError) throw err;
      throw unavailable();
    }
    if (!fresh) {
      cache.delete(key);
      cache.set(key, { at: Date.now(), value });
      // Map preserva a ordem de inserção: a primeira chave é a mais antiga
      if (cache.size > maxEntries) cache.delete(cache.keys().next().value as string);
    }
    return value;
  }

  // item fora do contrato (sem id, id quebrado) é descartado em vez de virar 500 na serialização
  const valid = (items: TmdbResult[]) => items.filter((x) => TmdbResultSchema.safeParse(x).success);

  return {
    available: Boolean(apiKey),
    async search(q, o = {}) {
      const list = (r: Raw) => (Array.isArray(r?.results) ? (r.results as Raw[]).filter((x) => typeof x === 'object' && x !== null) : []);
      if (o.kind) {
        const r = await get(`/search/${o.kind}`, {
          query: q,
          [o.kind === 'movie' ? 'year' : 'first_air_date_year']: o.year,
        });
        return valid(list(r).map((x) => mapResult(o.kind!, x)));
      }
      const r = await get('/search/multi', { query: q });
      return valid(
        list(r)
          .filter((x) => x.media_type === 'movie' || x.media_type === 'tv')
          .map((x) => mapResult(x.media_type as 'movie' | 'tv', x))
          .filter((x) => o.year === undefined || x.year === o.year),
      );
    },
    details(kind, id, o) {
      // o pedido é em pt-BR, que sozinho filtraria vídeos e logos: os idiomas entram à parte
      const append = (kind === 'movie' ? 'keywords,release_dates,credits' : 'keywords,content_ratings,aggregate_credits') + ',videos,images';
      return get(`/${kind}/${id}`, { append_to_response: append, include_video_language: 'pt,en', include_image_language: 'pt,en,null' }, { fresh: o?.fresh, map: (r) => mapDetails(kind, id, r) });
    },
    async tvSeasons(id) {
      const r = await get(`/tv/${id}`, {}, { fresh: true });
      const list = isObj(r) && Array.isArray(r.seasons) ? r.seasons : [];
      return list.flatMap((s) => (isObj(s) && Number.isInteger(s.season_number) ? [{ number: s.season_number as number }] : []));
    },
    async find(imdbId) {
      const r = await get(`/find/${imdbId}`, { external_source: 'imdb_id' });
      const first = (k: string) => {
        const v = isObj(r) && Array.isArray(r[k]) ? (r[k] as unknown[]).find(isObj) : undefined;
        return v as Raw | undefined;
      };
      const none = { season: null, episode: null, episodeName: null };
      const movie = first('movie_results');
      if (movie) return { imdbId, tmdb: mapResult('movie', movie), ...none };
      const tv = first('tv_results');
      if (tv) return { imdbId, tmdb: mapResult('tv', tv), ...none };
      const ep = first('tv_episode_results');
      if (ep && Number.isInteger(ep.show_id)) {
        const show = await get(`/tv/${ep.show_id as number}`, {});
        const num = (v: unknown) => (Number.isInteger(v) ? (v as number) : null);
        return { imdbId, tmdb: mapResult('tv', show), season: num(ep.season_number), episode: num(ep.episode_number), episodeName: str(ep.name) };
      }
      throw new AppError('NOT_FOUND', IMDB_UNKNOWN, 404);
    },
    async season(id, number, language) {
      const r = await get(`/tv/${id}/season/${number}`, { language }, { fresh: true });
      if (!isObj(r)) throw unavailable();
      return mapSeason(r, number);
    },
  };
}
