import type { ErrorCode } from '@friend-cine/shared';
import type { FastifyError, FastifyReply, FastifyRequest } from 'fastify';
import { hasZodFastifySchemaValidationErrors, isResponseSerializationError } from 'fastify-type-provider-zod';

export class AppError extends Error {
  constructor(
    readonly code: ErrorCode,
    message: string,
    readonly status: number,
    readonly details?: unknown,
  ) {
    super(message);
    this.name = 'AppError';
  }
}

const body = (code: ErrorCode, message: string, details?: unknown) => ({
  error: { code, message, ...(details === undefined ? {} : { details }) },
});

export function errorHandler(err: FastifyError, req: FastifyRequest, reply: FastifyReply) {
  if (err instanceof AppError) return reply.status(err.status).send(body(err.code, err.message, err.details));
  if (hasZodFastifySchemaValidationErrors(err))
    return reply.status(400).send(body('VALIDATION', 'Dados inválidos', err.validation));
  if (isResponseSerializationError(err)) {
    req.log.error({ err }, 'resposta fora do contrato');
    return reply.status(500).send(body('INTERNAL', 'Erro interno'));
  }
  // erros 4xx do próprio Fastify (JSON malformado, corpo grande demais…)
  if (err.statusCode && err.statusCode >= 400 && err.statusCode < 500)
    return reply.status(err.statusCode).send(body(err.statusCode === 404 ? 'NOT_FOUND' : 'VALIDATION', err.message));
  req.log.error({ err }, 'erro não tratado');
  return reply.status(500).send(body('INTERNAL', 'Erro interno'));
}
