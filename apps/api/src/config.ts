import path from 'node:path';
import { z } from 'zod';

const ConfigSchema = z.object({
  PORT: z.coerce.number().int().min(0).max(65535).default(4000),
  DATA_DIR: z.string().min(1).default('./data'),
  TMDB_API_KEY: z.string().min(1).optional(),
  TMDB_API_TOKEN: z.string().min(1).optional(),
  HW_ENCODER: z.enum(['auto', 'nvenc', 'qsv', 'amf', 'videotoolbox', 'vaapi', 'cpu']).default('auto'),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
  /** atrás do túnel da Cloudflare: conta os erros de senha pelo CF-Connecting-IP (só de par loopback/privado) */
  TRUST_CF_CONNECTING_IP: z.enum(['true', '1', 'false', '0']).default('false').transform((v) => v === 'true' || v === '1'),
  DB_DRIVER: z.enum(['mysql', 'sqlite']).default('sqlite'),
  DB_HOST: z.string().optional(),
  DB_PORT: z.coerce.number().int().min(1).max(65535).default(3306),
  DB_USER: z.string().optional(),
  DB_PASSWORD: z.string().optional(),
  DB_NAME: z.string().optional(),
  /** SQLite; padrão DATA_DIR/fcine.db (o antigo friend-cine.db fica intocado para a cópia) */
  DB_FILE: z.string().optional(),
  DB_SHADOW_NAME: z.string().optional(),
  DB_TEST_NAME: z.string().optional(),
});

export type Config = Omit<z.infer<typeof ConfigSchema>, 'DATA_DIR' | 'DB_FILE'> & { DATA_DIR: string; DB_FILE: string };

export function loadConfig(env: Record<string, string | undefined> = process.env): Config {
  // variável vazia (ex.: TMDB_API_KEY=) vale como ausente
  const clean = Object.fromEntries(Object.entries(env).filter(([, v]) => v !== undefined && v !== ''));
  const parsed = ConfigSchema.parse(clean);
  if (parsed.DB_DRIVER === 'mysql') {
    // a mensagem cita só os nomes das chaves, nunca valores (DB_PASSWORD não pode vazar)
    const faltam = (['DB_HOST', 'DB_USER', 'DB_NAME'] as const).filter((k) => !parsed[k]);
    if (faltam.length) throw new Error(`Configuração do banco: DB_DRIVER=mysql exige ${faltam.join(', ')} no .env`);
  }
  const DATA_DIR = path.resolve(parsed.DATA_DIR);
  return { ...parsed, DATA_DIR, DB_FILE: path.resolve(parsed.DB_FILE ?? path.join(DATA_DIR, 'fcine.db')) };
}

/** Credencial do TMDB: o token de leitura (v4) vale sobre a chave (v3). */
export const tmdbCredential = (c: Pick<Config, 'TMDB_API_KEY' | 'TMDB_API_TOKEN'>): string | undefined =>
  c.TMDB_API_TOKEN ?? c.TMDB_API_KEY;
