import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';
import mariadb, { type Connection } from 'mariadb';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';
import { loadConfig } from '../src/config.js';
import { migrar } from '../src/db/migrar.js';
import { configTeste } from './db.helpers.js';

// Monta o banco de antes da 0011 executando os migration.sql de 0001 a 0010 (SQLite em arquivo temporário, ou o banco de
// teste com TEST_DB_DRIVER=mysql, esvaziado), grava a conta admin de hoje com sessão, configuração e atividade e aplica a 0011.
const MYSQL = process.env.TEST_DB_DRIVER === 'mysql';
const ANTES = [
  '0001_inicial', '0002_tags_colecoes', '0003_legendas_enviadas', '0004_organizacao_catalogo', '0005_dados_tmdb', '0006_torrent',
  '0007_pessoas_empresas', '0008_trailer_logo', '0009_torrent_identidade', '0010_contas',
];
const sql = (m: string) => readFileSync(new URL(`../prisma/${MYSQL ? 'mysql' : 'sqlite'}/migrations/${m}/migration.sql`, import.meta.url), 'utf8');

type Banco = { exec(sql: string): Promise<void>; all<T = Record<string, unknown>>(sql: string): Promise<T[]>; fechar(): Promise<void> };

let pasta: string | undefined;
let n = 0;

async function esvaziarMysql(conn: Connection): Promise<void> {
  const tabelas = (await conn.query('SELECT table_name AS t FROM information_schema.tables WHERE table_schema = DATABASE()')) as { t: string }[];
  if (tabelas.length) await conn.query(`SET FOREIGN_KEY_CHECKS = 0; DROP TABLE ${tabelas.map((r) => '`' + r.t + '`').join(', ')}; SET FOREIGN_KEY_CHECKS = 1`);
}

async function abrir(): Promise<Banco> {
  if (MYSQL) {
    const config = configTeste();
    const conn = await mariadb.createConnection({
      host: config.DB_HOST, port: config.DB_PORT, user: config.DB_USER, password: config.DB_PASSWORD, database: config.DB_NAME,
      multipleStatements: true, bigIntAsNumber: true, logParam: false,
    });
    await esvaziarMysql(conn);
    return { exec: async (s) => void (await conn.query(s)), all: async <T,>(s: string) => (await conn.query(s)) as T[], fechar: () => conn.end() };
  }
  pasta ??= mkdtempSync(path.join(tmpdir(), 'fcine-0011-'));
  const db = new Database(loadConfig({ DB_DRIVER: 'sqlite', DB_FILE: path.join(pasta, `${++n}.db`) }).DB_FILE);
  return { exec: async (s) => void db.exec(s), all: async <T,>(s: string) => db.prepare(s).all() as T[], fechar: async () => void db.close() };
}

const D = "'2026-12-09 00:00:00'";
let banco: Banco;
const q = (s: string) => (MYSQL ? s : s.replaceAll('`', '"'));
const contar = async (tabela: string) => Number((await banco.all<{ n: number }>(`SELECT COUNT(*) AS n FROM ${tabela}`))[0]!.n);
const atividade = (entity: string, action: string, resumo: string, conta = 'NULL') =>
  `INSERT INTO activity (at, actor, entity, entity_id, action, summary, account_id, created_at, updated_at) VALUES (${D}, 'ana', '${entity}', 1, '${action}', '${resumo}', ${conta}, ${D}, ${D})`;
/** `valores`: "username, email" já em SQL (ex.: "NULL, 'ana@x.com'"); cargo 1. */
const conta = (valores: string, id = 'NULL') =>
  `INSERT INTO accounts (id, username, email, display_name, password_hash, role_id, created_at, updated_at) VALUES (${id}, ${valores}, 'X', 'x', 1, ${D}, ${D})`;
const token = (o: { kind: string; hash: string; email?: string; conta?: number; cargo?: number; criador?: number }) =>
  `INSERT INTO account_tokens (kind, email, account_id, role_id, token_hash, created_by, created_at, expires_at) VALUES ('${o.kind}', ${o.email ? `'${o.email}'` : 'NULL'}, ${o.conta ?? 'NULL'}, ${o.cargo ?? 'NULL'}, '${o.hash}', ${o.criador ?? 'NULL'}, ${D}, ${D})`;

describe(`migração 0011 (${MYSQL ? 'MySQL' : 'SQLite'})`, () => {
  beforeEach(async () => {
    banco = await abrir();
    for (const m of ANTES) await banco.exec(sql(m));
    // o estado de hoje: cargo admin, conta admin só com usuário, uma sessão, uma configuração e uma atividade dela
    for (const l of [
      `INSERT INTO roles (id, slug, name, \`system\`, created_at, updated_at) VALUES (1, 'admin', 'Administrador', true, ${D}, ${D})`,
      `INSERT INTO role_permissions (role_id, permission) VALUES (1, 'catalog.write')`,
      `INSERT INTO accounts (id, username, display_name, password_hash, role_id, created_at, updated_at) VALUES (1, 'admin', 'Admin', 'hash-antigo', 1, ${D}, ${D})`,
      `INSERT INTO sessions (account_id, token_hash, created_at, last_seen_at, expires_at) VALUES (1, '${'a'.repeat(64)}', ${D}, ${D}, ${D})`,
      `INSERT INTO settings (\`key\`, value, updated_by, updated_at) VALUES ('versoes', '{"auto":false}', 1, ${D})`,
      atividade('session', 'login', 'entrou', '1'),
    ])
      await banco.exec(q(l));
    // com as chaves ligadas, recriar accounts sem o cuidado da migração levaria as sessões pelo CASCADE
    if (!MYSQL) await banco.exec('PRAGMA foreign_keys = ON');
    await banco.exec(sql('0011_convites'));
  }, MYSQL ? 120_000 : 60_000);
  afterEach(() => banco.fechar());
  afterAll(async () => {
    if (pasta) rmSync(pasta, { recursive: true, force: true, maxRetries: 5 });
    if (!MYSQL) return;
    // devolve o banco de teste migrado pelo Prisma para os outros testes
    const config = configTeste();
    const conn = await mariadb.createConnection({ host: config.DB_HOST, port: config.DB_PORT, user: config.DB_USER, password: config.DB_PASSWORD, database: config.DB_NAME, multipleStatements: true, logParam: false });
    try {
      await esvaziarMysql(conn);
    } finally {
      await conn.end();
    }
    await migrar(config);
  });

  it('a conta admin de antes (só usuário), a sessão, a configuração e a atividade dela sobrevivem', async () => {
    expect(await banco.all('SELECT id, username, email, password_hash FROM accounts')).toEqual([{ id: 1, username: 'admin', email: null, password_hash: 'hash-antigo' }]);
    expect(await contar('sessions')).toBe(1);
    expect(await banco.all('SELECT updated_by FROM settings')).toEqual([{ updated_by: 1 }]);
    expect(await banco.all("SELECT account_id FROM activity WHERE entity = 'session'")).toEqual([{ account_id: 1 }]);
    if (!MYSQL) expect(await banco.all('PRAGMA foreign_key_check')).toEqual([]);
  });

  // MariaDB: "CONSTRAINT `x` failed"; SQLite: "CHECK constraint failed"
  it('conta só com e-mail grava; sem usuário nem e-mail, com e-mail maiúsculo ou repetido, é recusada', async () => {
    await banco.exec(conta("NULL, 'ana@x.com'"));
    await expect(banco.exec(conta('NULL, NULL'))).rejects.toThrow(/CHECK|CONSTRAINT/);
    await expect(banco.exec(conta("NULL, 'Bia@x.com'"))).rejects.toThrow(/CHECK|CONSTRAINT/);
    await expect(banco.exec(conta("NULL, 'ana@x.com'"))).rejects.toThrow(/UNIQUE|Duplicate/);
    expect(await contar('accounts')).toBe(2);
  });

  it('account_tokens: convite e redefinição gravam; tipo fora da lista e hash repetido são recusados', async () => {
    await banco.exec(token({ kind: 'invite', hash: 'b'.repeat(64), email: 'ana@x.com', cargo: 1, criador: 1 }));
    await banco.exec(token({ kind: 'reset', hash: 'c'.repeat(64), conta: 1, criador: 1 }));
    await expect(banco.exec(token({ kind: 'convite', hash: 'd'.repeat(64), email: 'bia@x.com' }))).rejects.toThrow(/CHECK|CONSTRAINT/);
    await expect(banco.exec(token({ kind: 'invite', hash: 'e'.repeat(64), email: 'Bia@x.com' }))).rejects.toThrow(/CHECK|CONSTRAINT/);
    await expect(banco.exec(token({ kind: 'invite', hash: 'b'.repeat(64), email: 'caio@x.com' }))).rejects.toThrow(/UNIQUE|Duplicate/);
    const [t] = await banco.all<Record<string, unknown>>("SELECT used_at, revoked_at FROM account_tokens WHERE kind = 'invite'");
    expect(t).toEqual({ used_at: null, revoked_at: null });
    expect(await contar('account_tokens')).toBe(2);
  });

  it('apagar a conta leva as redefinições dela e solta o "quem criou"; apagar o cargo solta o cargo do convite', async () => {
    await banco.exec(q(`INSERT INTO roles (id, slug, name, \`system\`, created_at, updated_at) VALUES (2, 'user', 'Usuário', true, ${D}, ${D})`));
    await banco.exec(conta("'bia', NULL", '2'));
    await banco.exec(token({ kind: 'reset', hash: 'b'.repeat(64), conta: 2, criador: 1 }));
    await banco.exec(token({ kind: 'invite', hash: 'c'.repeat(64), email: 'ana@x.com', cargo: 2, criador: 1 }));
    await banco.exec('DELETE FROM accounts WHERE id = 2');
    expect(await contar("account_tokens WHERE kind = 'reset'")).toBe(0);
    await banco.exec('DELETE FROM accounts WHERE id = 1');
    await banco.exec('DELETE FROM roles WHERE id = 2');
    expect(await banco.all('SELECT kind, created_by, role_id FROM account_tokens')).toEqual([{ kind: 'invite', created_by: null, role_id: null }]);
  });

  it('atividade aceita a entidade invite e recusa o resto', async () => {
    await banco.exec(atividade('invite', 'create', 'x'));
    await banco.exec(atividade('invite', 'cancel', 'x'));
    await banco.exec(atividade('setting', 'update', 'antiga ainda vale'));
    await expect(banco.exec(atividade('convite', 'create', 'x'))).rejects.toThrow(/CHECK|CONSTRAINT/);
  });

  it('cria os índices', async () => {
    const tabelas = "('accounts', 'account_tokens', 'activity')";
    const linhas = MYSQL
      ? await banco.all<{ n: string }>(`SELECT DISTINCT index_name AS n FROM information_schema.statistics WHERE table_schema = DATABASE() AND table_name IN ${tabelas}`)
      : await banco.all<{ n: string }>(`SELECT name AS n FROM sqlite_master WHERE type = 'index' AND tbl_name IN ${tabelas}`);
    const nomes = linhas.map((l) => l.n);
    for (const i of [
      'accounts_username_key', 'accounts_email_key', 'accounts_role_id', 'account_tokens_email', 'account_tokens_account_id', 'account_tokens_role_id',
      'account_tokens_created_by', 'account_tokens_token_hash_key', 'activity_entity', 'activity_account_id',
    ])
      expect(nomes).toContain(i);
  });
});
