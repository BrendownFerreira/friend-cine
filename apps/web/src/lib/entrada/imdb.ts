import { IMDB_INVALID, parseImdbId, type ImdbMatchSchema } from '@friend-cine/shared';
import type { z } from 'zod';
import { apiCall } from '../api';

export type ImdbMatch = z.infer<typeof ImdbMatchSchema>;
export type ImdbResolved = { ok: true; imdbId: string; match: ImdbMatch } | { ok: false; message: string };

/** O que o id é, numa linha: "Filhos da Anarquia (2008), série" ou "…, temporada 1, episódio 1: Piloto". */
export function matchLabel(m: ImdbMatch): string {
  const name = m.tmdb.year ? `${m.tmdb.name} (${m.tmdb.year})` : m.tmdb.name;
  if (m.tmdb.tmdbKind === 'movie') return `${name}, filme`;
  if (m.season === null || m.episode === null) return `${name}, série`;
  return `${name}, temporada ${m.season}, episódio ${m.episode}${m.episodeName ? `: ${m.episodeName}` : ''}`;
}

/** Valida o texto colado e pergunta ao TMDB o que o id é; texto sem id não vai à API. */
export async function resolveImdb(text: string): Promise<ImdbResolved> {
  const imdbId = parseImdbId(text);
  if (!imdbId) return { ok: false, message: IMDB_INVALID };
  try {
    const match = await apiCall('tmdbFind', { params: { imdbId } });
    return { ok: true, imdbId, match };
  } catch (e) {
    return { ok: false, message: e instanceof Error ? e.message : 'A busca falhou.' };
  }
}
