import { AppError } from '../errors.js';

/** Violação de UNIQUE: P2002 do Prisma, igual no MariaDB e no SQLite. */
export const isUniqueViolation = (err: unknown): boolean =>
  typeof err === 'object' && err !== null && (err as { code?: unknown }).code === 'P2002';

/** Roda a escrita e converte violação de UNIQUE em 409 CONFLICT. */
export async function orConflict<T>(message: string, fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (err) {
    if (isUniqueViolation(err)) throw new AppError('CONFLICT', message, 409);
    throw err;
  }
}
