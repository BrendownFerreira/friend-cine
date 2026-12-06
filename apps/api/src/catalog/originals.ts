import { existsSync } from 'node:fs';
import path from 'node:path';

/**
 * Destino da fonte em `originals/<playable>/<source>.<ext>` (relativo a DATA_DIR, com `/`).
 * O arquivo devolvido à entrada fica no mesmo caminho, e o banco antigo reaproveitava ids (os de hoje não se
 * repetem, mas os arquivos daquela época seguem no disco): se o nome já existe, acrescenta `-2`, `-3`… para nunca
 * sobrescrever o original de alguém.
 */
export function originalDestination(dataDir: string, playableId: number, sourceId: number, ext: string): string {
  for (let n = 1; ; n++) {
    const rel = `originals/${playableId}/${sourceId}${n === 1 ? '' : `-${n}`}${ext}`;
    if (!existsSync(path.join(dataDir, rel))) return rel;
  }
}
