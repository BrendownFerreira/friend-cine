import path from 'node:path';
import { AppError } from '../errors.js';

/**
 * Resolve `rel` estritamente dentro de `base`; a própria base também é recusada (um `rm` dela apagaria tudo).
 * `path.relative` ignora caixa no Windows e funciona com a base na raiz do disco.
 */
export function resolveInside(base: string, rel: string): string {
  const root = path.resolve(base);
  const abs = path.resolve(root, rel);
  const r = path.relative(root, abs);
  if (r === '' || r === '..' || r.startsWith(`..${path.sep}`) || path.isAbsolute(r))
    throw new AppError('FORBIDDEN', 'Caminho fora da pasta permitida', 403);
  return abs;
}

/** Caminho relativo a `base`, sempre com `/` (é o formato gravado no banco). */
export const toRel = (base: string, abs: string): string => path.relative(base, abs).split(path.sep).join('/');
