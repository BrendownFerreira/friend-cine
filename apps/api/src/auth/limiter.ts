/** Erros livres antes da primeira espera. */
const FREE = 5;
const BASE_MS = 1000;
const MAX_MS = 15 * 60_000;
/** Chave sem erro há este tempo é esquecida. */
const FORGET_MS = 24 * 60 * 60_000;

/**
 * Limite de tentativas por chave (o endereço de quem tenta): depois de FREE erros seguidos, cada erro dobra a espera (1 s, 2 s, 4 s…
 * até 15 min). Sem trava fixa: passada a espera, uma tentativa certa zera a chave. Só em memória: reiniciar o servidor zera.
 */
export function createLimiter(now: () => number = Date.now) {
  const keys = new Map<string, { fails: number; until: number; last: number }>();
  // tentativas em andamento por chave: sem isto, uma rajada simultânea passaria toda pela conferência antes do primeiro erro contar
  const inflight = new Map<string, number>();
  const prune = (t: number) => {
    if (keys.size < 10_000) return;
    for (const [k, v] of keys) if (t - v.last > FORGET_MS) keys.delete(k);
  };
  return {
    /** ms de espera que ainda faltam (0 = pode tentar) */
    waitMs(...ks: string[]): number {
      const t = now();
      return Math.max(0, ...ks.map((k) => (keys.get(k)?.until ?? 0) - t));
    },
    fail(...ks: string[]): void {
      const t = now();
      prune(t);
      for (const k of ks) {
        const fails = (keys.get(k)?.fails ?? 0) + 1;
        const until = fails > FREE ? t + Math.min(BASE_MS * 2 ** (fails - FREE - 1), MAX_MS) : 0;
        keys.set(k, { fails, until, last: t });
      }
    },
    /** Reserva a tentativa antes do trabalho assíncrono; falso se a chave já tem FREE tentativas em andamento. Quem reservou chama `release`. */
    reserve(k: string): boolean {
      const n = inflight.get(k) ?? 0;
      if (n >= FREE) return false;
      inflight.set(k, n + 1);
      return true;
    },
    release(k: string): void {
      const n = (inflight.get(k) ?? 1) - 1;
      if (n > 0) inflight.set(k, n);
      else inflight.delete(k);
    },
    success(...ks: string[]): void {
      for (const k of ks) keys.delete(k);
    },
  };
}
export type Limiter = ReturnType<typeof createLimiter>;
