import { randomUUID } from 'node:crypto';
import { copyFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { inject } from 'vitest';
import { loadConfig, type Config } from '../src/config.js';
import { createDb, type Db } from '../src/db/index.js';

declare module 'vitest' {
  export interface ProvidedContext {
    /** pasta temporária do setup global com o SQLite modelo já migrado (`modelo.db`) */
    pastaBancosTeste: string;
  }
}

/** Pastas de migração do SQLite (as do MySQL andam juntas, uma por uma). */
export const MIGRACOES = readdirSync(fileURLToPath(new URL('../prisma/sqlite/migrations/', import.meta.url)), {
  withFileTypes: true,
}).filter((d) => d.isDirectory());

/**
 * Config do banco de teste. Com TEST_DB_DRIVER=mysql: o MySQL das chaves DB_* do .env da raiz, mas no banco
 * DB_TEST_NAME (nunca no DB_NAME). Sem TEST_DB_DRIVER: SQLite.
 */
export function configTeste(dbFile?: string): Config {
  if (process.env.TEST_DB_DRIVER !== 'mysql') return loadConfig({ DB_DRIVER: 'sqlite', DB_FILE: dbFile });
  try {
    process.loadEnvFile(fileURLToPath(new URL('../../../.env', import.meta.url)));
  } catch {
    /* sem .env: vale o ambiente */
  }
  const env: Record<string, string | undefined> = { ...process.env, DB_DRIVER: 'mysql' };
  if (!env.DB_TEST_NAME)
    throw new Error('TEST_DB_DRIVER=mysql exige DB_TEST_NAME no .env: um banco de teste criado à mão, que os testes esvaziam');
  // sem caixa: com lower_case_table_names=1 (padrão no Windows) FCINE e fcine são o mesmo banco
  if (env.DB_TEST_NAME.toLowerCase() === env.DB_NAME?.toLowerCase()) throw new Error('DB_TEST_NAME não pode ser o banco de DB_NAME: os testes o esvaziam');
  return loadConfig({ ...env, DB_NAME: env.DB_TEST_NAME });
}

// filhos antes dos pais; sources antes de versions não importa, o gatilho só desliga versões
const TABELAS = ['title_tags', 'collection_items', 'collection_refusals', 'title_genres', 'audio_tracks', 'subtitle_tracks', 'versions', 'jobs', 'sources', 'playables', 'episodes', 'seasons', 'tags', 'collections', 'tmdb_keyword_names', 'titles', 'activity', 'incoming_files'];

/** Banco novo e migrado para um teste, com a config que o abre. */
export async function novoBancoTeste(): Promise<{ db: Db; config: Config }> {
  if (process.env.TEST_DB_DRIVER === 'mysql') {
    const config = configTeste();
    const db = await createDb(config);
    // só as tabelas que o teste anterior sujou: zerar as 18 custa ~4 s por teste com o banco na rede
    const sujas = await db.$transaction(async (tx) => {
      // mesma conexão: o MySQL 8 guarda AUTO_INCREMENT em cache por sessão; o MariaDB não tem a variável
      await tx.$executeRawUnsafe('SET SESSION information_schema_stats_expiry = 0').catch(() => {});
      return tx.$queryRawUnsafe<{ t: string; linhas: bigint | number; ai: bigint | number | null }[]>(
      TABELAS.map((t) => `SELECT '${t}' t, EXISTS(SELECT 1 FROM \`${t}\`) linhas, (SELECT auto_increment FROM information_schema.tables WHERE table_schema = DATABASE() AND table_name = '${t}') ai`).join(' UNION ALL '),
      );
    });
    const porNome = new Map(sujas.map((s) => [s.t, s]));
    for (const t of TABELAS) {
      const s = porNome.get(t);
      if (Number(s?.linhas)) await db.$executeRawUnsafe(`DELETE FROM \`${t}\``);
      if (Number(s?.linhas) || Number(s?.ai ?? 1) > 1) await db.$executeRawUnsafe(`ALTER TABLE \`${t}\` AUTO_INCREMENT = 1`);
    }
    return { db, config };
  }
  const pasta = inject('pastaBancosTeste');
  const config = configTeste(path.join(pasta, `${randomUUID()}.db`));
  copyFileSync(path.join(pasta, 'modelo.db'), config.DB_FILE);
  return { db: await createDb(config), config };
}

/** Banco novo e migrado para um teste (cópia do SQLite modelo, ou o MySQL de teste esvaziado). */
export const testDb = async (): Promise<Db> => (await novoBancoTeste()).db;
