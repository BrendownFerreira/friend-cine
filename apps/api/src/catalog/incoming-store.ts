import { parseMediaFilename, type TitleKind } from '@friend-cine/shared';
import { existsSync } from 'node:fs';
import path from 'node:path';
import type { Db } from '../db/index.js';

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

/** Insere a linha de entrada; devolve o id. `path` é único: repetir lança SQLITE_CONSTRAINT_UNIQUE. */
export function insertIncoming(db: Db, i: IncomingInput): number {
  const now = new Date().toISOString();
  return Number(
    db.prepare(
      `INSERT INTO incoming_files (path, original_name, size, suggested_kind, suggestion, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    ).run(i.path, i.originalName, i.size, i.suggestedKind, JSON.stringify(i.suggestion), now, now).lastInsertRowid,
  );
}

interface SourceForReturn {
  path: string;
  size: number;
  playable_id: number;
}

/**
 * Devolve o arquivo de uma fonte para a entrada (mesmo `path`), com nome e sugestão montados do título,
 * para reclassificar sem perder o que já se sabia. Chamar dentro da transação que apaga a fonte.
 * Sem o arquivo no disco não há o que devolver: não cria a linha e devolve `null` (o chamador avisa).
 */
export function returnSourceToIncoming(db: Db, dataDir: string, source: SourceForReturn): number | null {
  if (!existsSync(path.join(dataDir, source.path))) return null;
  const row = db.prepare(
    `SELECT t.kind, t.name, t.year, s.number AS season, e.number AS episode
       FROM playables p JOIN titles t ON t.id = p.title_id
       LEFT JOIN episodes e ON e.id = p.episode_id LEFT JOIN seasons s ON s.id = e.season_id
      WHERE p.id = ?`,
  ).get(source.playable_id) as
    | { kind: TitleKind; name: string; year: number | null; season: number | null; episode: number | null }
    | undefined;
  const ext = /\.[A-Za-z0-9]+$/.exec(source.path)?.[0] ?? '';
  const pad = (n: number) => String(n).padStart(2, '0');
  const name = !row
    ? source.path.split('/').pop()!
    : row.episode !== null && row.season !== null
      ? `${row.name} S${pad(row.season)}E${pad(row.episode)}${ext}`
      : `${row.name}${row.year ? ` (${row.year})` : ''}${ext}`;
  return insertIncoming(db, {
    path: source.path,
    originalName: name,
    size: source.size,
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
