import { randomUUID } from 'node:crypto';
import { copyFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { SEMENTE_CATEGORIAS, SEMENTE_GENEROS } from '@friend-cine/shared';
import { inject } from 'vitest';
import { fold } from '../src/catalog/titles.js';
import { loadConfig, servidorDeTeste, type Config } from '../src/config.js';
import { TABELAS_EM_ORDEM } from '../src/db/clonar.js';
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
 * Config do banco de teste. Com TEST_DB_DRIVER=mysql: o banco DB_TEST_NAME (nunca o DB_NAME) no servidor DB_TEST_HOST/PORT/USER/
 * PASSWORD do .env da raiz, sem herdar nada da produção (ver servidorDeTeste, que recusa a falta de DB_TEST_HOST/USER e o servidor
 * da produção). Sem TEST_DB_DRIVER: SQLite.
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
  const base = loadConfig({ ...env, DB_NAME: env.DB_TEST_NAME });
  return { ...base, ...servidorDeTeste(base) };
}

// filhos antes dos pais; sources antes de versions não importa, o gatilho só desliga versões
const TABELAS = TABELAS_EM_ORDEM;

/** Categorias e gêneros da semente com os mesmos ids (ordem das listas), slugs e nomes que a migração 0004 grava. */
export async function gravarSemente(db: Db): Promise<void> {
  const agora = new Date();
  const idDe = (lista: readonly { slug: string }[], slug: string | null) => (slug === null ? null : lista.findIndex((x) => x.slug === slug) + 1);
  const nomes = (x: { ptBR: string; en: string }) => [{ lang: 'pt-BR', name: x.ptBR, nameFold: fold(x.ptBR) }, { lang: 'en', name: x.en, nameFold: fold(x.en) }];
  await db.category.createMany({ data: SEMENTE_CATEGORIAS.map((c, i) => ({ id: i + 1, slug: c.slug, position: i, createdAt: agora, updatedAt: agora })) });
  await db.categoryName.createMany({ data: SEMENTE_CATEGORIAS.flatMap((c, i) => nomes(c).map((n) => ({ ...n, categoryId: i + 1 }))) });
  // pais antes dos filhos (a lista já vem assim)
  await db.genre.createMany({
    data: SEMENTE_GENEROS.map((g, i) => ({
      id: i + 1, slug: g.slug, parentId: idDe(SEMENTE_GENEROS, g.parent), categoryId: idDe(SEMENTE_CATEGORIAS, g.category), tmdbGenreId: g.tmdbGenreId,
      createdAt: agora, updatedAt: agora,
    })),
  });
  await db.genreName.createMany({ data: SEMENTE_GENEROS.flatMap((g, i) => nomes(g).map((n) => ({ ...n, genreId: i + 1 }))) });
}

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
    // a limpeza levou a semente que a 0004 grava; o SQLite modelo a tem, então o MySQL a recebe de volta
    await gravarSemente(db);
    return { db, config };
  }
  const pasta = inject('pastaBancosTeste');
  const config = configTeste(path.join(pasta, `${randomUUID()}.db`));
  copyFileSync(path.join(pasta, 'modelo.db'), config.DB_FILE);
  return { db: await createDb(config), config };
}

/** Banco novo e migrado para um teste (cópia do SQLite modelo, ou o MySQL de teste esvaziado). */
export const testDb = async (): Promise<Db> => (await novoBancoTeste()).db;
