import { z } from 'zod';

export const ErrorCode = z.enum([
  'VALIDATION', 'NOT_FOUND', 'FORBIDDEN', 'CONFLICT', 'PAYLOAD_TOO_LARGE', 'UNSUPPORTED_MEDIA', 'TMDB_UNAVAILABLE', 'INSUFFICIENT_STORAGE', 'TORRENT_UNAVAILABLE', 'UNAUTHORIZED', 'TOO_MANY_REQUESTS', 'ACCOUNT_MISMATCH', 'INTERNAL', 'MEDIA_UNAVAILABLE',
]);
export type ErrorCode = z.infer<typeof ErrorCode>;

export const ApiErrorSchema = z.object({
  error: z.object({ code: ErrorCode, message: z.string(), details: z.unknown().optional() }),
});
export type ApiError = z.infer<typeof ApiErrorSchema>;
