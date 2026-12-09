import path from 'node:path';
import { z } from 'zod';

/** http(s) sem usuário nem senha embutidos; quem chama nunca repete o valor na mensagem */
function urlSemCredencial(v: string): boolean {
  try {
    const u = new URL(v);
    return (u.protocol === 'http:' || u.protocol === 'https:') && !u.username && !u.password;
  } catch {
    return false;
  }
}

const ConfigSchema = z.object({
  PORT: z.coerce.number().int().min(0).max(65535).default(4000),
  DATA_DIR: z.string().min(1).default('./data'),
  /** espaço livre que o servidor guarda: envio que não cabe com ele é recusado e a conversão pausa abaixo dele */
  DISK_RESERVE_GB: z.preprocess(
    // " " seria coagido a 0 e desligaria a reserva em silêncio: só espaço vale como ausente (padrão 10); "0" explícito desliga
    (v) => (typeof v === 'string' ? v.trim() || undefined : v),
    z.coerce.number().min(0).default(10),
  ),
  TMDB_API_KEY: z.string().min(1).optional(),
  TMDB_API_TOKEN: z.string().min(1).optional(),
  /** Transmission (RPC) do torrent; sem a URL a API sobe sem torrent. Usuário e senha nunca vão para log, URL nem resposta */
  TRANSMISSION_URL: z
    .string()
    .min(1)
    .refine(urlSemCredencial, { message: 'TRANSMISSION_URL deve ser uma URL http ou https sem usuário nem senha (eles vão em TRANSMISSION_USER e TRANSMISSION_PASSWORD)' })
    .optional(),
  TRANSMISSION_USER: z.string().min(1).optional(),
  TRANSMISSION_PASSWORD: z.string().min(1).optional(),
  HW_ENCODER: z.enum(['auto', 'nvenc', 'qsv', 'amf', 'videotoolbox', 'vaapi', 'cpu']).default('auto'),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
  /** atrás do túnel da Cloudflare: conta os erros de senha pelo CF-Connecting-IP (só de par loopback/privado) */
  TRUST_CF_CONNECTING_IP: z.enum(['true', '1', 'false', '0']).default('false').transform((v) => v === 'true' || v === '1'),
  /** endereço pelo qual as pessoas de fora abrem o site; vai nos links de convite, redefinição e sala. Só a origem: sem caminho, barra final nem credencial */
  PUBLIC_URL: z
    .string()
    .min(1)
    // origin devolve só esquema, host e porta ("null" em javascript:, sem a credencial): igual ao valor, não sobrou nada além disso
    .refine((v) => /^https?:\/\//.test(v) && URL.canParse(v) && new URL(v).origin === v, {
      message: 'PUBLIC_URL deve ser só o endereço do site, como https://cine.exemplo.com ou http://192.168.2.14:4000 (http ou https, sem caminho, sem barra no fim, sem usuário nem senha)',
    })
    .optional(),
  /** conta de admin criada na primeira subida (sem conta nenhuma) e reposta por `npm run admin:repor`; a senha nunca vai para log */
  ADMIN_USERNAME: z
    .string()
    .trim()
    .toLowerCase()
    .regex(/^[a-z0-9._-]{1,32}$/, { message: 'ADMIN_USERNAME aceita só letras, números, ponto, hífen e sublinhado (até 32)' })
    .default('admin'),
  ADMIN_PASSWORD: z.string().min(1).max(256).default('admin'),
  /** envio de e-mail (src/mail); vazio: não envia e-mail. Nenhum driver existe ainda: outro valor recusa a subida */
  MAIL_DRIVER: z.string().optional(),
  DB_DRIVER: z.enum(['mysql', 'sqlite']).default('sqlite'),
  DB_HOST: z.string().optional(),
  DB_PORT: z.coerce.number().int().min(1).max(65535).default(3306),
  DB_USER: z.string().optional(),
  DB_PASSWORD: z.string().optional(),
  DB_NAME: z.string().optional(),
  /** SQLite; padrão DATA_DIR/fcine.db (o antigo friend-cine.db fica intocado para a cópia) */
  DB_FILE: z.string().optional(),
  DB_TEST_SHADOW_NAME: z.string().optional(),
  DB_TEST_NAME: z.string().optional(),
  /** servidor do banco de teste (um MariaDB local): host e usuário são obrigatórios, a porta é 3306 e a senha pode faltar; nada vem da produção */
  DB_TEST_HOST: z.string().optional(),
  DB_TEST_PORT: z.coerce.number().int().min(1).max(65535).optional(),
  DB_TEST_USER: z.string().optional(),
  DB_TEST_PASSWORD: z.string().optional(),
  /** perigoso: deixa o servidor de teste ser o da produção (outro banco, mas o mesmo servidor); os testes esvaziam o banco de teste */
  DB_TEST_PERMITE_SERVIDOR_DA_PRODUCAO: z.enum(['true', '1', 'false', '0']).default('false').transform((v) => v === 'true' || v === '1'),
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

/**
 * Servidor dos bancos de teste (DB_TEST_NAME): só as chaves DB_TEST_*, nunca as credenciais da produção. Exige DB_TEST_HOST e
 * DB_TEST_USER (porta padrão 3306; senha pode faltar) e recusa o host:porta da produção, salvo DB_TEST_PERMITE_SERVIDOR_DA_PRODUCAO=1.
 * As mensagens citam só nomes de chave, nunca valores.
 */
export function servidorDeTeste(c: Config): { DB_HOST: string; DB_PORT: number; DB_USER: string; DB_PASSWORD: string | undefined } {
  if (!c.DB_TEST_HOST) throw new Error('Banco de teste: falta DB_TEST_HOST no .env (o MariaDB local dos testes; nunca o servidor da produção)');
  if (!c.DB_TEST_USER) throw new Error('Banco de teste: DB_TEST_HOST exige DB_TEST_USER no .env (as credenciais da produção não valem no servidor de teste)');
  const DB_PORT = c.DB_TEST_PORT ?? 3306;
  if (!c.DB_TEST_PERMITE_SERVIDOR_DA_PRODUCAO && c.DB_TEST_HOST.toLowerCase() === c.DB_HOST?.toLowerCase() && DB_PORT === c.DB_PORT)
    throw new Error(
      'Banco de teste: DB_TEST_HOST e DB_TEST_PORT apontam para o servidor da produção (DB_HOST e DB_PORT); use um MariaDB local ' +
        '(ou, por sua conta e risco, DB_TEST_PERMITE_SERVIDOR_DA_PRODUCAO=1)',
    );
  return { DB_HOST: c.DB_TEST_HOST, DB_PORT, DB_USER: c.DB_TEST_USER, DB_PASSWORD: c.DB_TEST_PASSWORD };
}

/** Credencial do TMDB: o token de leitura (v4) vale sobre a chave (v3). */
export const tmdbCredential = (c: Pick<Config, 'TMDB_API_KEY' | 'TMDB_API_TOKEN'>): string | undefined =>
  c.TMDB_API_TOKEN ?? c.TMDB_API_KEY;
