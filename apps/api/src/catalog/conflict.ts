import { AppError } from '../errors.js';

/** Violação de UNIQUE: P2002 do Prisma, igual no MariaDB e no SQLite. */
export const isUniqueViolation = (err: unknown): boolean =>
  typeof err === 'object' && err !== null && (err as { code?: unknown }).code === 'P2002';

/** P2034: escrita concorrente ou deadlock; a transação já voltou, quem chamou pode repetir. */
export const isWriteConflict = (err: unknown): boolean => (err as { code?: unknown } | null)?.code === 'P2034';

/** Roda a escrita e converte violação de UNIQUE em 409 CONFLICT. */
export async function orConflict<T>(message: string, fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (err) {
    if (isUniqueViolation(err)) throw new AppError('CONFLICT', message, 409);
    if (isWriteConflict(err)) throw new AppError('CONFLICT', 'Outro pedido mexeu no mesmo item; tente de novo', 409);
    throw err;
  }
}
