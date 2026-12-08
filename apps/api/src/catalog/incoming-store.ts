import { explicitSeason, leadingEpisode, parseMediaFilename, seasonFromText, type TitleKind } from '@friend-cine/shared';
import { existsSync } from 'node:fs';
import path from 'node:path';
import type { Prisma } from '../generated/mysql/client.js';
import type { ImdbMatch } from '../tmdb/client.js';
import type { Tx } from './mappers.js';

export interface Suggestion {
  title: string;
  year: number | null;
  season: number | null;
  episode: number | null;
  tmdb: unknown;
}

export interface IncomingInput {
  /** relativo a DATA_DIR, com `/` */
  path: string;
  originalName: string;
  size: number;
  suggestedKind: TitleKind;
  suggestion: Suggestion;
}

/** Sugestão pelo nome do arquivo (sem TMDB; listIncoming completa depois). */
export function suggestFromFilename(filename: string): { suggestedKind: TitleKind; suggestion: Suggestion } {
  const p = parseMediaFilename(filename);
  return { suggestedKind: p.episode !== null ? 'series' : 'movie', suggestion: { ...p, tmdb: null } };
}

/**
 * Sugestão de um id do IMDb forçado: título e ano do TMDB; série com a temporada marcada no arquivo (`S01E02`),
 * senão a do contexto (id de episódio no torrent), senão a escrita nos textos (`texts`, do mais específico ao mais geral:
 * pasta, depois nome do torrent), senão a suposta pelo nome; episódio do arquivo (`S01E02`, `Nome - 05`, `01 - Nome`).
 */
export function suggestionFromMatch(
  match: ImdbMatch, filename: string, context: { texts: string[]; season: number | null },
): { suggestedKind: TitleKind; suggestion: Suggestion } {
  const base = { title: match.tmdb.name, year: match.tmdb.year, tmdb: match.tmdb };
  if (match.tmdb.tmdbKind === 'movie') return { suggestedKind: 'movie', suggestion: { ...base, season: null, episode: null } };
  if (match.episode !== null) return { suggestedKind: 'series', suggestion: { ...base, season: match.season, episode: match.episode } };
  const p = parseMediaFilename(filename);
  return {
    suggestedKind: 'series',
    suggestion: {
      ...base,
      season: explicitSeason(filename) ?? context.season ?? context.texts.map(seasonFromText).find((n) => n !== null) ?? p.season,
      episode: p.episode ?? leadingEpisode(filename),
    },
  };
}

/** Insere a linha de entrada; devolve o id. `path` é único: repetir lança P2002 (`isUniqueViolation`). */
export async function insertIncoming(tx: Tx, i: IncomingInput): Promise<number> {
  const now = new Date();
  const { id } = await tx.incomingFile.create({
    data: {
      path: i.path, originalName: i.originalName, size: BigInt(i.size), suggestedKind: i.suggestedKind,
      suggestion: i.suggestion as unknown as Prisma.InputJsonValue, createdAt: now, updatedAt: now,
    },
    select: { id: true },
  });
  return id;
}

interface SourceForReturn {
  path: string;
  size: number | bigint;
  playableId: number;
}

/**
 * Devolve o arquivo de uma fonte para a entrada (mesmo `path`), com nome e sugestão montados do título,
 * para reclassificar sem perder o que já se sabia. Chamar dentro da transação que apaga a fonte.
 * Sem o arquivo no disco não há o que devolver: não cria a linha e devolve `null` (o chamador avisa).
 */
export async function returnSourceToIncoming(tx: Tx, dataDir: string, source: SourceForReturn): Promise<number | null> {
  if (!existsSync(path.join(dataDir, source.path))) return null;
  const p = await tx.playable.findUnique({
    where: { id: source.playableId },
    select: {
      title: { select: { kind: true, name: true, year: true } },
      episode: { select: { number: true, season: { select: { number: true } } } },
    },
  });
  const row = p && { kind: p.title.kind as TitleKind, name: p.title.name, year: p.title.year, season: p.episode?.season.number ?? null, episode: p.episode?.number ?? null };
  const ext = /\.[A-Za-z0-9]+$/.exec(source.path)?.[0] ?? '';
  const pad = (n: number) => String(n).padStart(2, '0');
  const name = !row
    ? source.path.split('/').pop()!
    : row.episode !== null && row.season !== null
      ? `${row.name} S${pad(row.season)}E${pad(row.episode)}${ext}`
      : `${row.name}${row.year ? ` (${row.year})` : ''}${ext}`;
  return insertIncoming(tx, {
    path: source.path,
    originalName: name,
    size: Number(source.size),
    suggestedKind: row?.kind ?? 'movie',
    suggestion: {
      title: row?.name ?? name,
      year: row?.year ?? null,
      season: row?.season ?? null,
      episode: row?.episode ?? null,
      tmdb: null,
    },
  });
}
