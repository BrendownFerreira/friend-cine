import path from 'node:path';
import { z } from 'zod';

const ConfigSchema = z.object({
  PORT: z.coerce.number().int().min(0).max(65535).default(4000),
  DATA_DIR: z.string().min(1).default('./data'),
  TMDB_API_KEY: z.string().min(1).optional(),
  TMDB_API_TOKEN: z.string().min(1).optional(),
  HW_ENCODER: z.enum(['auto', 'nvenc', 'qsv', 'amf', 'videotoolbox', 'vaapi', 'cpu']).default('auto'),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
});

export type Config = Omit<z.infer<typeof ConfigSchema>, 'DATA_DIR'> & { DATA_DIR: string };

export function loadConfig(env: Record<string, string | undefined> = process.env): Config {
  // variável vazia (ex.: TMDB_API_KEY=) vale como ausente
  const clean = Object.fromEntries(Object.entries(env).filter(([, v]) => v !== undefined && v !== ''));
  const parsed = ConfigSchema.parse(clean);
  return { ...parsed, DATA_DIR: path.resolve(parsed.DATA_DIR) };
}

/** Credencial do TMDB: o token de leitura (v4) vale sobre a chave (v3). */
export const tmdbCredential = (c: Pick<Config, 'TMDB_API_KEY' | 'TMDB_API_TOKEN'>): string | undefined =>
  c.TMDB_API_TOKEN ?? c.TMDB_API_KEY;
