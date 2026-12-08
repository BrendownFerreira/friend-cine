import { TmdbResultSchema, type routes } from '@friend-cine/shared';
import type { z } from 'zod';
import { AppError } from '../errors.js';

export type TmdbResult = z.infer<typeof TmdbResultSchema>;
/** O que o TMDB dá; a sugestão para o catálogo (`suggested`) quem monta é a rota. */
export type TmdbDetails = Omit<z.infer<(typeof routes.tmdbDetails)['response']>, 'suggested'>;

export interface TmdbSeasonRef { number: number }
export interface TmdbEpisode { number: number; name: string | null; overview: string | null; stillPath: string | null; airDate: string | null }
export interface TmdbSeason { number: number; name: string | null; overview: string | null; posterPath: string | null; episodes: TmdbEpisode[] }

export interface TmdbClient {
  readonly available: boolean;
  search(q: string, opts?: { kind?: 'movie' | 'tv'; year?: number }): Promise<TmdbResult[]>;
  details(kind: 'movie' | 'tv', id: number): Promise<TmdbDetails>;
  /** Números das temporadas da série (inclui a 0, dos especiais). Sem cache: temporada nova tem de aparecer no mesmo dia. */
  tvSeasons(id: number): Promise<TmdbSeasonRef[]>;
  /** Uma temporada com os episódios; sem cache, pois série em lançamento muda no mesmo dia. */
  season(id: number, number: number, language?: 'pt-BR' | 'en-US'): Promise<TmdbSeason>;
}

const BASE = 'https://api.themoviedb.org/3';
const TIMEOUT_MS = 8000;
const UNAVAILABLE = 'TMDB indisponível: configure TMDB_API_TOKEN ou TMDB_API_KEY, ou preencha à mão';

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

  async function get(pathname: string, params: Record<string, string | number | undefined>, { fresh = false }: { fresh?: boolean } = {}): Promise<Raw> {
    if (!apiKey) throw unavailable();
    const url = new URL(BASE + pathname);
    url.searchParams.set('language', 'pt-BR');
    for (const [k, v] of Object.entries(params)) if (v !== undefined) url.searchParams.set(k, String(v));
    // a chave não entra na URL de cache nem em log
    const key = url.toString();
    const hit = fresh ? undefined : cache.get(key);
    if (hit && Date.now() - hit.at < ttlMs) return hit.value as Raw;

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
    let value: Raw;
    try {
      value = (await res.json()) as Raw;
    } catch {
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
    async details(kind, id) {
      const r = await get(`/${kind}/${id}`, { append_to_response: 'keywords' });
      if (typeof r !== 'object' || r === null) throw unavailable();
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
      };
    },
    async tvSeasons(id) {
      const r = await get(`/tv/${id}`, {}, { fresh: true });
      const list = isObj(r) && Array.isArray(r.seasons) ? r.seasons : [];
      return list.flatMap((s) => (isObj(s) && Number.isInteger(s.season_number) ? [{ number: s.season_number as number }] : []));
    },
    async season(id, number, language) {
      const r = await get(`/tv/${id}/season/${number}`, { language }, { fresh: true });
      if (!isObj(r)) throw unavailable();
      return mapSeason(r, number);
    },
  };
}
