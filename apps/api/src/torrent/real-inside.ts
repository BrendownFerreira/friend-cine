import { realpath } from 'node:fs/promises';
import path from 'node:path';

/**
 * O caminho real de `abs` se, depois de resolver links e junções de TODOS os componentes, ele fica estritamente dentro
 * da pasta real `base`; senão `null` (inclui o que não existe). Defesa contra link no meio do caminho, que o `resolveInside` (lexical) não vê.
 */
export async function realInside(base: string, abs: string): Promise<string | null> {
  try {
    const [b, r] = await Promise.all([realpath(base), realpath(abs)]);
    const rel = path.relative(b, r);
    return rel === '' || rel === '..' || rel.startsWith(`..${path.sep}`) || path.isAbsolute(rel) ? null : r;
  } catch {
    return null;
  }
}
