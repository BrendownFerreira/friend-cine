import { ACTOR_HEADER, decodeActor } from '@friend-cine/shared';
import type { FastifyRequest } from 'fastify';
import { AppError } from './errors.js';

/** Quem fez, como vai para a atividade: o nome mostrado e a conta (nula para quem só tem apelido). */
export interface Actor {
  name: string;
  accountId: number | null;
}

/** Apelido de quem faz a mudança (cabeçalho x-actor, codificado pelo cliente); ausente ou inválido → 400. */
export function requireActor(req: FastifyRequest): string {
  const header = req.headers[ACTOR_HEADER];
  const actor = decodeActor(Array.isArray(header) ? header[0] : header);
  if (actor === null) throw new AppError('VALIDATION', 'Informe seu apelido', 400);
  return actor;
}
