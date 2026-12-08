import path from 'node:path';
import { SUBTITLE_MAX_BYTES } from '@friend-cine/shared';
import { VIDEO_EXT } from '../catalog/scanner.js';

const SUBTITLE_EXT = new Set(['.srt', '.ass', '.ssa', '.vtt']);
const SAMPLE = /(^|[^a-z0-9])sample([^a-z0-9]|$)/i;
// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u001f\u007f\\]/;

/** Caminho relativo ao torrent, com `/`: sem componente vazio, `.`, `..`, contra-barra, NUL ou controle. */
export function safeTorrentPath(p: string): boolean {
  return p.split('/').every((c) => c !== '' && c !== '.' && c !== '..' && !CONTROL.test(c));
}

/**
 * `incoming_files.path` e `loose_subtitles.path` são VARCHAR(768) e guardam `torrents/<id>/` + o caminho: o MariaDB estrito recusa o que passa
 * (o SQLite deixa), e a entrega inteira falharia. 740 deixa folga para o prefixo.
 */
const MAX_PATH = 740;

export type FileClass = { kind: 'video' | 'subtitle' | 'other'; chosen: boolean; lockedReason: string | null };

export function classifyFile(p: string, size: number): FileClass {
  if (!safeTorrentPath(p)) return { kind: 'other', chosen: false, lockedReason: 'Nome de arquivo inválido' };
  if (p.length > MAX_PATH) return { kind: 'other', chosen: false, lockedReason: 'Caminho longo demais' };
  const base = p.slice(p.lastIndexOf('/') + 1);
  const ext = path.extname(base).toLowerCase();
  if (VIDEO_EXT.has(ext)) return { kind: 'video', chosen: !SAMPLE.test(base), lockedReason: null };
  if (SUBTITLE_EXT.has(ext))
    return size > SUBTITLE_MAX_BYTES
      ? { kind: 'subtitle', chosen: false, lockedReason: 'Maior que 2 MB' }
      : { kind: 'subtitle', chosen: true, lockedReason: null };
  return { kind: 'other', chosen: false, lockedReason: 'Não usado pelo Friend Cine' };
}

/** Teto de arquivos de um torrent, no .torrent e na lista que o motor devolve. */
export const MAX_FILES = 20000;

/** Caminho repetido: o primeiro fica como está; os demais ganham um sufixo com `\`, que o `safeTorrentPath` trava. */
export function uniquePath(seen: Set<string>, p: string, index: number): string {
  if (seen.has(p)) return `${p}\\(repetido ${index})`;
  seen.add(p);
  return p;
}
