import { AppError } from '../errors.js';

/** Violação de UNIQUE: P2002 do Prisma, igual no MariaDB e no SQLite. */
export const isUniqueViolation = (err: unknown): boolean =>
  typeof err === 'object' && err !== null && (err as { code?: unknown }).code === 'P2002';

/**
 * Escrita concorrente ou deadlock; a transação já voltou, quem chamou pode repetir. P2034, ou o erro 1020 do MariaDB 11.6+
 * (`innodb_snapshot_isolation`: a linha mudou depois do retrato da transação), que o Prisma entrega como erro bruto do banco.
 */
export const isWriteConflict = (err: unknown): boolean => {
  const e = err as { code?: unknown; meta?: { driverAdapterError?: { cause?: { code?: unknown } } } } | null;
  return e?.code === 'P2034' || e?.meta?.driverAdapterError?.cause?.code === 1020;
};

/** P2003: violação de chave estrangeira (ex.: a tag foi apagada por outra transação); numa corrida, repetir já enxerga o novo estado. */
export const isForeignKeyViolation = (err: unknown): boolean => (err as { code?: unknown } | null)?.code === 'P2003';

/**
 * Repete a escrita que perdeu a corrida (P2002 ou P2034; a transação já voltou inteira): até 3 tentativas, com espera de
 * 50 ms × número da tentativa antes de cada repetição, o tempo de o vencedor commitar (no MariaDB a nova transação, se
 * começar já, ainda tira o retrato antes do commit dele e cai no mesmo erro). Esgotadas, repassa o último erro; outro erro
 * passa direto. Combine com `orConflict` para virar 409.
 */
export async function retryOnConflict<T>(fn: () => Promise<T>): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await fn();
    } catch (err) {
      if (attempt >= 3 || !(isUniqueViolation(err) || isWriteConflict(err))) throw err;
      await new Promise((resolve) => setTimeout(resolve, 50 * attempt));
    }
  }
}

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
