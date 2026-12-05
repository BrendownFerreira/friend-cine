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

const CODE_BY_STATUS: Record<number, ErrorCode> = {
  403: 'FORBIDDEN', 404: 'NOT_FOUND', 413: 'PAYLOAD_TOO_LARGE', 415: 'UNSUPPORTED_MEDIA',
};
const codeFor4xx = (status: number): ErrorCode => CODE_BY_STATUS[status] ?? 'VALIDATION';

export function errorHandler(err: FastifyError, req: FastifyRequest, reply: FastifyReply) {
  if (err instanceof AppError) return reply.status(err.status).send(body(err.code, err.message, err.details));
  if (hasZodFastifySchemaValidationErrors(err))
    return reply.status(400).send(body('VALIDATION', 'Dados inválidos', err.validation));
  if (isResponseSerializationError(err)) {
    req.log.error({ err }, 'resposta fora do contrato');
    return reply.status(500).send(body('INTERNAL', 'Erro interno'));
  }
  // erros 4xx do próprio Fastify e do static (JSON malformado, corpo grande demais, caminho proibido…)
  if (err.statusCode && err.statusCode >= 400 && err.statusCode < 500)
    return reply.status(err.statusCode).send(body(codeFor4xx(err.statusCode), err.message));
  req.log.error({ err }, 'erro não tratado');
  return reply.status(500).send(body('INTERNAL', 'Erro interno'));
}
