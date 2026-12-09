import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';
import mariadb, { type Connection } from 'mariadb';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';
import { loadConfig } from '../src/config.js';
import { migrar } from '../src/db/migrar.js';
import { configTeste } from './db.helpers.js';

// Monta o banco de antes da 0010 executando os migration.sql de 0001 a 0009 (SQLite em arquivo temporário, ou o banco de
// teste com TEST_DB_DRIVER=mysql, esvaziado), grava uma atividade antiga e aplica a 0010.
const MYSQL = process.env.TEST_DB_DRIVER === 'mysql';
const ANTES = [
  '0001_inicial', '0002_tags_colecoes', '0003_legendas_enviadas', '0004_organizacao_catalogo', '0005_dados_tmdb', '0006_torrent',
  '0007_pessoas_empresas', '0008_trailer_logo', '0009_torrent_identidade',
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
  pasta ??= mkdtempSync(path.join(tmpdir(), 'fcine-0010-'));
  const db = new Database(loadConfig({ DB_DRIVER: 'sqlite', DB_FILE: path.join(pasta, `${++n}.db`) }).DB_FILE);
  return { exec: async (s) => void db.exec(s), all: async <T,>(s: string) => db.prepare(s).all() as T[], fechar: async () => void db.close() };
}

const D = "'2026-12-08 00:00:00'";
let banco: Banco;
const contar = async (tabela: string) => Number((await banco.all<{ n: number }>(`SELECT COUNT(*) AS n FROM ${tabela}`))[0]!.n);
const atividade = (entity: string, action: string, resumo: string, conta = 'NULL') =>
  `INSERT INTO activity (at, actor, entity, entity_id, action, summary, account_id, created_at, updated_at) VALUES (${D}, 'ana', '${entity}', 1, '${action}', '${resumo}', ${conta}, ${D}, ${D})`;

/** Cargo 1 (admin) com uma permissão, conta 1 nele, uma sessão, uma configuração e uma atividade da conta. */
async function gravar(): Promise<void> {
  for (const l of [
    `INSERT INTO roles (id, slug, name, \`system\`, created_at, updated_at) VALUES (1, 'admin', 'Administrador', true, ${D}, ${D})`,
    `INSERT INTO role_permissions (role_id, permission) VALUES (1, 'catalog.write')`,
    `INSERT INTO accounts (id, username, display_name, password_hash, role_id, created_at, updated_at) VALUES (1, 'admin', 'Admin', 'x', 1, ${D}, ${D})`,
    `INSERT INTO sessions (account_id, token_hash, created_at, last_seen_at, expires_at) VALUES (1, '${'a'.repeat(64)}', ${D}, ${D}, ${D})`,
    `INSERT INTO settings (\`key\`, value, updated_by, updated_at) VALUES ('versoes', '{"auto":false}', 1, ${D})`,
    atividade('session', 'login', 'entrou', '1'),
  ])
    await banco.exec(MYSQL ? l : l.replaceAll('`', '"'));
}

describe(`migração 0010 (${MYSQL ? 'MySQL' : 'SQLite'})`, () => {
  beforeEach(async () => {
    banco = await abrir();
    for (const m of ANTES) await banco.exec(sql(m));
    // de antes da 0010: ainda sem account_id
    await banco.exec(`INSERT INTO activity (at, actor, entity, entity_id, action, summary, created_at, updated_at) VALUES (${D}, 'ana', 'tag', 1, 'create', 'antiga', ${D}, ${D})`);
    await banco.exec(sql('0010_contas'));
    if (!MYSQL) await banco.exec('PRAGMA foreign_keys = ON');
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

  it('a atividade antiga sobrevive sem conta, e as tabelas novas gravam e leem com os padrões', async () => {
    expect(await banco.all('SELECT entity, summary, account_id FROM activity')).toEqual([{ entity: 'tag', summary: 'antiga', account_id: null }]);
    await gravar();
    const [c] = await banco.all<Record<string, unknown>>('SELECT must_change_password, disabled_at, last_login_at FROM accounts');
    expect({ ...c, must_change_password: Number(c!.must_change_password) }).toEqual({ must_change_password: 0, disabled_at: null, last_login_at: null });
    expect(await banco.all('SELECT revoked_at, ip, user_agent FROM sessions')).toEqual([{ revoked_at: null, ip: null, user_agent: null }]);
    expect(await contar('activity')).toBe(2);
  });

  it('apagar a conta leva as sessões e solta a configuração e a atividade', async () => {
    await gravar();
    await banco.exec('DELETE FROM accounts WHERE id = 1');
    expect(await contar('sessions')).toBe(0);
    expect(await banco.all('SELECT updated_by FROM settings')).toEqual([{ updated_by: null }]);
    expect(await banco.all("SELECT account_id FROM activity WHERE entity = 'session'")).toEqual([{ account_id: null }]);
  });

  it('cargo em uso não se apaga; sem conta, apagar leva as permissões', async () => {
    await gravar();
    await expect(banco.exec('DELETE FROM roles WHERE id = 1')).rejects.toThrow(/FOREIGN|foreign/);
    await banco.exec('DELETE FROM accounts WHERE id = 1');
    await banco.exec('DELETE FROM roles WHERE id = 1');
    expect(await contar('role_permissions')).toBe(0);
  });

  it('recusa usuário, token, permissão do cargo e chave repetidos', async () => {
    await gravar();
    const q = (s: string) => (MYSQL ? s : s.replaceAll('`', '"'));
    await expect(banco.exec(`INSERT INTO accounts (username, display_name, password_hash, role_id, created_at, updated_at) VALUES ('admin', 'B', 'x', 1, ${D}, ${D})`)).rejects.toThrow(/UNIQUE|Duplicate/);
    await expect(banco.exec(`INSERT INTO sessions (account_id, token_hash, created_at, last_seen_at, expires_at) VALUES (1, '${'a'.repeat(64)}', ${D}, ${D}, ${D})`)).rejects.toThrow(/UNIQUE|Duplicate/);
    await expect(banco.exec(`INSERT INTO role_permissions (role_id, permission) VALUES (1, 'catalog.write')`)).rejects.toThrow(/UNIQUE|Duplicate/);
    await expect(banco.exec(q(`INSERT INTO settings (\`key\`, value, updated_at) VALUES ('versoes', '1', ${D})`))).rejects.toThrow(/UNIQUE|Duplicate/);
  });

  // MariaDB: "CONSTRAINT `x` failed"; SQLite: "CHECK constraint failed"
  it('usuário só minúsculo', async () => {
    await gravar();
    await expect(banco.exec(`UPDATE accounts SET username = 'Admin' WHERE id = 1`)).rejects.toThrow(/CHECK|CONSTRAINT/);
  });

  it('atividade aceita as entidades e ações novas e recusa o resto', async () => {
    await gravar();
    for (const e of ['account', 'role', 'session', 'setting']) await banco.exec(atividade(e, 'update', 'x'));
    await banco.exec(atividade('session', 'logout', 'saiu'));
    await banco.exec(atividade('torrent', 'download', 'antiga ainda vale'));
    await expect(banco.exec(atividade('conta', 'create', 'x'))).rejects.toThrow(/CHECK|CONSTRAINT/);
    await expect(banco.exec(atividade('session', 'entrar', 'x'))).rejects.toThrow(/CHECK|CONSTRAINT/);
  });

  it('cria os índices de busca', async () => {
    const tabelas = "('accounts', 'sessions', 'settings', 'activity')";
    const linhas = MYSQL
      ? await banco.all<{ n: string }>(`SELECT DISTINCT index_name AS n FROM information_schema.statistics WHERE table_schema = DATABASE() AND table_name IN ${tabelas}`)
      : await banco.all<{ n: string }>(`SELECT name AS n FROM sqlite_master WHERE type = 'index' AND tbl_name IN ${tabelas}`);
    const nomes = linhas.map((l) => l.n);
    for (const i of ['accounts_role_id', 'sessions_account_id', 'sessions_expires_at', 'settings_updated_by', 'activity_account_id', 'activity_entity'])
      expect(nomes).toContain(i);
  });
});
