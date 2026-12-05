import { z } from 'zod';

export const ErrorCode = z.enum([
  'VALIDATION', 'NOT_FOUND', 'CONFLICT', 'UNSUPPORTED_MEDIA', 'TMDB_UNAVAILABLE', 'INTERNAL',
]);
export type ErrorCode = z.infer<typeof ErrorCode>;

export const ApiErrorSchema = z.object({
  error: z.object({ code: ErrorCode, message: z.string(), details: z.unknown().optional() }),
});
export type ApiError = z.infer<typeof ApiErrorSchema>;
