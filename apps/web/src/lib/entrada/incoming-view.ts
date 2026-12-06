import type { IncomingFileSchema, TitleKind, TmdbKind } from '@friend-cine/shared';
import type { z } from 'zod';
import { formatBytes } from '../ui/format';

export type IncomingFile = z.infer<typeof IncomingFileSchema>;

/** Uma linha da lista de pendentes: o que a tela mostra e edita. Números ficam como texto, como nos campos. */
export type Row = {
  id: number;
  filename: string;
  sizeLabel: string;
  /** tipo sugerido, editável quando o título é novo */
  kind: TitleKind;
  mode: 'new' | 'existing';
  title: string;
  year: string;
  season: string;
  episode: string;
  tmdb: { tmdbId: number; tmdbKind: TmdbKind; name: string; year: number | null; posterPath: string | null } | null;
  useTmdb: boolean;
  titleId: number | null;
  titleKind: TitleKind | null;
  selected: boolean;
  status: 'idle' | 'busy' | 'error';
  message: string;
};

export type ClassifyBody = {
  titleId?: number;
  newTitle?: { kind: TitleKind; name: string; year: number | null; tmdbId?: number; tmdbKind?: TmdbKind; posterPath?: string | null };
  seasonNumber?: number | null;
  episodeNumber?: number | null;
};

/** O nome vem da API; se vier com pasta (de qualquer sistema), fica só o último pedaço. */
const baseName = (filename: string) => filename.split(/[\\/]/).at(-1) || filename;
const text = (n: number | null) => (n === null ? '' : String(n));

export function toRow(f: IncomingFile): Row {
  const s = f.suggestion;
  return {
    id: f.id,
    filename: baseName(f.filename),
    sizeLabel: formatBytes(f.size),
    kind: f.suggestedKind,
    mode: 'new',
    title: s.title,
    year: text(s.year),
    season: text(s.season),
    episode: text(s.episode),
    tmdb: s.tmdb && { tmdbId: s.tmdb.tmdbId, tmdbKind: s.tmdb.tmdbKind, name: s.tmdb.name, year: s.tmdb.year, posterPath: s.tmdb.posterPath },
    useTmdb: s.tmdb !== null,
    titleId: null,
    titleKind: null,
    selected: false,
    status: 'idle',
    message: '',
  };
}

const norm = (v: string) => v.replace(/\([^)]*\)/g, '').normalize('NFD').replace(/\p{M}/gu, '').replace(/\s+/g, ' ').trim().toLowerCase();

/** Se algum título do acervo tem o mesmo nome da sugestão (sem acento, caixa nem observação entre parênteses, como o ano), a linha já vem apontando para ele. */
export function matchExisting(row: Row, titles: { id: number; name: string; kind: TitleKind }[]): Row {
  const hit = titles.find((t) => norm(t.name) === norm(row.title));
  return hit ? { ...row, mode: 'existing', titleId: hit.id, titleKind: hit.kind, title: hit.name } : row;
}

/** Recarga depois de um envio: linhas conhecidas mantêm a edição, novas entram, as que sumiram saem. */
export function mergeRows(prev: Row[], items: IncomingFile[]): Row[] {
  const known = new Map(prev.map((r) => [r.id, r]));
  return items.map((f) => known.get(f.id) ?? toRow(f));
}

/** Tipo que vale para a linha: o do título escolhido ou o do novo. */
export const effectiveKind = (r: Row): TitleKind => (r.mode === 'existing' ? (r.titleKind ?? r.kind) : r.kind);
export const hasEpisode = (r: Row) => effectiveKind(r) === 'series' || effectiveKind(r) === 'anime';

const number = (v: string) => (v.trim() === '' ? null : /^\d+$/.test(v.trim()) ? Number(v.trim()) : NaN);

/** Mensagem do primeiro problema, ou null se a linha pode ser enviada. */
export function validateRow(r: Row): string | null {
  if (r.mode === 'existing' && r.titleId === null) return 'Escolha um título existente ou passe para novo título.';
  if (r.mode === 'new' && r.title.trim() === '') return 'Dê um nome ao título.';
  if (r.mode === 'new' && Number.isNaN(number(r.year))) return 'O ano deve ter só números.';
  if (hasEpisode(r) && Number.isNaN(number(r.season))) return 'A temporada deve ter só números.';
  if (hasEpisode(r) && Number.isNaN(number(r.episode))) return 'O episódio deve ter só números.';
  return null;
}

/** Corpo de classifyIncoming: titleId ou newTitle, nunca os dois. Chame depois de validateRow. */
export function toClassify(r: Row): ClassifyBody {
  const body: ClassifyBody =
    r.mode === 'existing' && r.titleId !== null
      ? { titleId: r.titleId }
      : {
          newTitle: {
            kind: r.kind,
            name: r.title.trim(),
            year: number(r.year),
            ...(r.useTmdb && r.tmdb ? { tmdbId: r.tmdb.tmdbId, tmdbKind: r.tmdb.tmdbKind, posterPath: r.tmdb.posterPath } : {}),
          },
        };
  if (hasEpisode(r)) {
    body.seasonNumber = number(r.season);
    body.episodeNumber = number(r.episode);
  }
  return body;
}

/** Velocidade suavizada (bytes por segundo) a partir da última amostra. */
export const smoothSpeed = (prev: number, bytes: number, ms: number) => (prev > 0 ? prev * 0.7 + ((bytes / ms) * 1000) * 0.3 : (bytes / ms) * 1000);

/** Um envio em andamento ou terminado, como a lista de envios mostra. */
export type UploadItem = {
  id: number;
  name: string;
  size: number;
  sent: number;
  /** bytes por segundo, suavizado; 0 até a primeira amostra */
  speed: number;
  phase: 'sending' | 'paused' | 'done' | 'error';
  message: string;
};
