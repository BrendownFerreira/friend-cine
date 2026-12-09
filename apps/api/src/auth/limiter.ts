import type { FastifyReply } from 'fastify';
import { AppError } from '../errors.js';

/** Erros livres antes da primeira espera. */
const FREE = 5;
const BASE_MS = 1000;
// curto de propósito: atrás do túnel sem TRUST_CF_CONNECTING_IP todos os visitantes dividem um endereço, e uma espera longa
// por endereço deixaria qualquer um trancar o dono fora
const MAX_MS = 60_000;
/** Chave sem erro há este tempo é esquecida. */
const FORGET_MS = 24 * 60 * 60_000;

/**
 * Limite de tentativas por chave: depois de FREE erros, cada erro dobra a espera (1 s, 2 s, 4 s… até o teto da chave). Sem trava
 * fixa. Quem decide o que um acerto zera é quem chama (`success`). Só em memória: reiniciar o servidor zera.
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
    /** Conta um erro; `maxMs` é o teto da espera desta chave. Só FORGET_MS de silêncio recomeça a conta. */
    fail(k: string, maxMs: number = MAX_MS): void {
      const t = now();
      prune(t);
      const prev = keys.get(k);
      const fails = (prev && t - prev.last <= FORGET_MS ? prev.fails : 0) + 1;
      const until = fails > FREE ? t + Math.min(BASE_MS * 2 ** (fails - FREE - 1), maxMs) : 0;
      keys.set(k, { fails, until, last: t });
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

/** 429 com o Retry-After e o tempo de espera na mensagem. */
export function tooMany(reply: FastifyReply, waitMs: number): never {
  const s = Math.ceil(waitMs / 1000);
  reply.header('retry-after', String(s));
  throw new AppError('TOO_MANY_REQUESTS', `Muitas tentativas. Tente de novo em ${s < 60 ? `${s} s` : `${Math.ceil(s / 60)} min`}.`, 429);
}
