import { mkdirSync } from 'node:fs';
import path from 'node:path';
import type { Config } from '../config.js';
import { PrismaClient } from '../generated/mysql/client.js';

/** Os dois clientes gerados têm os mesmos modelos; a API usa os tipos do MySQL. */
export type Db = PrismaClient;

/** Tira a senha (crua e codificada para URL) de um texto que vai para log ou erro. */
export const semSenha = (texto: string, senha: string | undefined): string =>
  senha ? texto.split(senha).join('***').split(encodeURIComponent(senha)).join('***') : texto;

/** O mesmo para várias senhas (a de produção e a do servidor de teste). */
export const semSenhas = (texto: string, ...senhas: (string | undefined)[]): string => senhas.reduce<string>((t, senha) => semSenha(t, senha), texto);

/** Abre o banco do `DB_DRIVER` e confere a conexão. */
export async function createDb(config: Config): Promise<Db> {
  if (config.DB_DRIVER === 'mysql') {
    const { PrismaMariaDb } = await import('@prisma/adapter-mariadb');
    // campos separados: a senha nunca entra numa URL
    const adapter = new PrismaMariaDb({
      host: config.DB_HOST,
      port: config.DB_PORT,
      user: config.DB_USER,
      password: config.DB_PASSWORD,
      database: config.DB_NAME,
      connectTimeout: 3000,
      acquireTimeout: 5000,
      logParam: false, // o conector poria os valores da consulta na mensagem de erro
    });
    // commit assíncrono e arquivos movidos dentro da transação: mais folga que os 5 s padrão
    const db = new PrismaClient({ adapter, transactionOptions: { timeout: 15_000, maxWait: 5_000 } });
    try {
      await db.$queryRaw`SELECT 1`;
    } catch (err) {
      await db.$disconnect().catch(() => {});
      // o pool só diz "failed to retrieve a connection"; o motivo de verdade (recusada, senha errada) vem em cause.cause
      const e = err as { message?: string; meta?: { driverAdapterError?: { cause?: { cause?: unknown; originalMessage?: string } } } };
      const causa = e.meta?.driverAdapterError?.cause;
      const bruto = typeof causa?.cause === 'string' ? causa.cause : (causa?.originalMessage ?? e.message ?? String(err));
      const motivo = semSenha(bruto.trim(), config.DB_PASSWORD);
      // eslint-disable-next-line preserve-caught-error -- sem cause: o erro do driver pode carregar a configuração da conexão
      throw new Error(
        `Não foi possível conectar ao MySQL em ${config.DB_HOST}:${config.DB_PORT}/${config.DB_NAME} como ${config.DB_USER}: ${motivo}`,
      );
    }
    return db;
  }
  const { PrismaClient: SqliteClient } = await import('../generated/sqlite/client.js');
  const { PrismaBetterSqlite3 } = await import('@prisma/adapter-better-sqlite3');
  mkdirSync(path.dirname(config.DB_FILE), { recursive: true });
  const db = new SqliteClient({
    adapter: new PrismaBetterSqlite3({ url: config.DB_FILE }, { timestampFormat: 'iso8601' }),
    transactionOptions: { timeout: 15_000, maxWait: 5_000 },
  }) as unknown as Db;
  await db.$queryRawUnsafe('PRAGMA journal_mode = WAL');
  await db.$executeRawUnsafe('PRAGMA foreign_keys = ON');
  return db;
}
