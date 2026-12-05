import { AppError } from '../errors.js';

export const isUniqueViolation = (err: unknown): boolean =>
  typeof err === 'object' && err !== null && (err as { code?: unknown }).code === 'SQLITE_CONSTRAINT_UNIQUE';

/** Roda a escrita e converte violação de UNIQUE em 409 CONFLICT. */
export function orConflict<T>(message: string, fn: () => T): T {
  try {
    return fn();
  } catch (err) {
    if (isUniqueViolation(err)) throw new AppError('CONFLICT', message, 409);
    throw err;
  }
}
