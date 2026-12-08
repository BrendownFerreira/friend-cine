import { SUBTITLE_MAX_BYTES } from '@friend-cine/shared';
import { lstat, readFile } from 'node:fs/promises';
import { resolveInside } from '../catalog/paths.js';
import { AppError } from '../errors.js';
import { decodeSubtitleBytes, isForcedName } from '../media/subtitle-file.js';
import { safeTorrentPath } from './files.js';
import { realInside } from './real-inside.js';
import { languageFromName } from './subtitles.js';

export type SubtitleInput = { name: string; ext: 'srt' | 'vtt' | 'ass' | 'ssa'; language: string; label: null; content: string; forced: boolean };

const EXT = new Set(['srt', 'vtt', 'ass', 'ssa']);

/**
 * Lê uma legenda que o torrent baixou: `rel` é o caminho dentro de `base` (a pasta `torrents/<id>` do torrent).
 * Recusa nome travado, caminho que escapa, o que não é arquivo comum (link simbólico incluso), extensão fora das quatro
 * e tamanho acima de 2 MB. Falha com AppError de texto fixo (nunca com o caminho).
 */
export async function readTorrentSubtitle(base: string, rel: string): Promise<SubtitleInput> {
  if (!safeTorrentPath(rel)) throw new AppError('CONFLICT', 'Nome de arquivo inválido', 409);
  const abs = resolveInside(base, rel);
  const name = rel.slice(rel.lastIndexOf('/') + 1);
  const ext = name.slice(name.lastIndexOf('.') + 1).toLowerCase();
  if (!EXT.has(ext)) throw new AppError('VALIDATION', 'Formato de legenda não suportado', 400);
  const st = await lstat(abs).catch(() => null);
  if (!st?.isFile()) throw new AppError('CONFLICT', 'O arquivo da legenda não está mais no servidor', 409);
  // link ou junção num componente do meio (o lstat só vê a folha): o caminho real tem de ficar dentro de `base`
  if (!(await realInside(base, abs))) throw new AppError('CONFLICT', 'O arquivo da legenda não está mais no servidor', 409);
  if (st.size > SUBTITLE_MAX_BYTES) throw new AppError('VALIDATION', 'A legenda passa de 2 MB', 400);
  return { name, ext: ext as SubtitleInput['ext'], language: languageFromName(name), label: null, content: decodeSubtitleBytes(await readFile(abs)), forced: isForcedName(name) };
}
