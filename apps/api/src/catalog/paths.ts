import path from 'node:path';
import { AppError } from '../errors.js';

/** Resolve `rel` dentro de `base`; qualquer coisa que escape da pasta (`..`, absoluto) é recusada. */
export function resolveInside(base: string, rel: string): string {
  const root = path.resolve(base);
  const abs = path.resolve(root, rel);
  if (abs !== root && !abs.startsWith(root + path.sep))
    throw new AppError('FORBIDDEN', 'Caminho fora da pasta permitida', 403);
  return abs;
}

/** Caminho relativo a `base`, sempre com `/` (é o formato gravado no banco). */
export const toRel = (base: string, abs: string): string => path.relative(base, abs).split(path.sep).join('/');
