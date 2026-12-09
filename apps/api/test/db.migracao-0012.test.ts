import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';
import mariadb, { type Connection } from 'mariadb';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';
import { loadConfig } from '../src/config.js';
import { migrar } from '../src/db/migrar.js';
import { configTeste } from './db.helpers.js';

// Monta o banco de antes da 0012 executando os migration.sql de 0001 a 0011 (SQLite em arquivo temporário, ou o banco de
// teste com TEST_DB_DRIVER=mysql, esvaziado), grava duas contas, dois títulos e três vídeos e aplica a 0012.
const MYSQL = process.env.TEST_DB_DRIVER === 'mysql';
const ANTES = [
  '0001_inicial', '0002_tags_colecoes', '0003_legendas_enviadas', '0004_organizacao_catalogo', '0005_dados_tmdb', '0006_torrent',
  '0007_pessoas_empresas', '0008_trailer_logo', '0009_torrent_identidade', '0010_contas', '0011_convites',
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
  pasta ??= mkdtempSync(path.join(tmpdir(), 'fcine-0012-'));
  const db = new Database(loadConfig({ DB_DRIVER: 'sqlite', DB_FILE: path.join(pasta, `${++n}.db`) }).DB_FILE);
  return { exec: async (s) => void db.exec(s), all: async <T,>(s: string) => db.prepare(s).all() as T[], fechar: async () => void db.close() };
}

const D = "'2026-12-09 00:00:00'";
let banco: Banco;
const q = (s: string) => (MYSQL ? s : s.replaceAll('`', '"'));
const contar = async (tabela: string) => Number((await banco.all<{ n: number }>(`SELECT COUNT(*) AS n FROM ${tabela}`))[0]!.n);
const progresso = (conta: number, video: number, titulo: number, posicao: number | string = 10, duracao: string = '7200') =>
  `INSERT INTO watch_progress (account_id, playable_id, title_id, position, duration, finished, watched_at, changed_at) VALUES (${conta}, ${video}, ${titulo}, ${posicao}, ${duracao}, false, ${D}, ${D})`;
const oculto = (conta: number, titulo: number) =>
  `INSERT INTO watch_hidden (account_id, title_id, hidden_at, changed_at) VALUES (${conta}, ${titulo}, ${D}, ${D})`;

describe(`migração 0012 (${MYSQL ? 'MySQL' : 'SQLite'})`, () => {
  beforeEach(async () => {
    banco = await abrir();
    for (const m of ANTES) await banco.exec(sql(m));
    for (const l of [
      `INSERT INTO roles (id, slug, name, \`system\`, created_at, updated_at) VALUES (1, 'user', 'Usuário', true, ${D}, ${D})`,
      `INSERT INTO accounts (id, username, display_name, password_hash, role_id, created_at, updated_at) VALUES (1, 'ana', 'Ana', 'x', 1, ${D}, ${D})`,
      `INSERT INTO accounts (id, username, display_name, password_hash, role_id, created_at, updated_at) VALUES (2, 'bia', 'Bia', 'x', 1, ${D}, ${D})`,
      `INSERT INTO titles (id, kind, name, name_fold, created_at, updated_at) VALUES (1, 'series', 'Serie', 'serie', ${D}, ${D})`,
      `INSERT INTO titles (id, kind, name, name_fold, created_at, updated_at) VALUES (2, 'movie', 'Filme', 'filme', ${D}, ${D})`,
      `INSERT INTO seasons (id, title_id, number, created_at, updated_at) VALUES (1, 1, 1, ${D}, ${D})`,
      `INSERT INTO episodes (id, season_id, number, created_at, updated_at) VALUES (1, 1, 1, ${D}, ${D})`,
      `INSERT INTO episodes (id, season_id, number, created_at, updated_at) VALUES (2, 1, 2, ${D}, ${D})`,
      `INSERT INTO playables (id, title_id, episode_id, created_at, updated_at) VALUES (1, 1, 1, ${D}, ${D})`,
      `INSERT INTO playables (id, title_id, episode_id, created_at, updated_at) VALUES (2, 1, 2, ${D}, ${D})`,
      `INSERT INTO playables (id, title_id, episode_id, created_at, updated_at) VALUES (3, 2, NULL, ${D}, ${D})`,
    ])
      await banco.exec(q(l));
    // com as chaves ligadas, a 0012 não pode depender de PRAGMA nem recriar tabela
    if (!MYSQL) await banco.exec('PRAGMA foreign_keys = ON');
    await banco.exec(sql('0012_progresso'));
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

  it('progresso e tirados da lista gravam; a mesma conta com o mesmo vídeo, ou com o mesmo título, é recusada', async () => {
    await banco.exec(progresso(1, 1, 1));
    await banco.exec(progresso(2, 1, 1));
    await banco.exec(oculto(1, 1));
    await expect(banco.exec(progresso(1, 1, 1))).rejects.toThrow(/UNIQUE|Duplicate/);
    await expect(banco.exec(oculto(1, 1))).rejects.toThrow(/UNIQUE|Duplicate/);
    expect([await contar('watch_progress'), await contar('watch_hidden')]).toEqual([2, 1]);
  });

  it('posição negativa e duração zero são recusadas; duração nula vale', async () => {
    await expect(banco.exec(progresso(1, 1, 1, -1))).rejects.toThrow(/CHECK|CONSTRAINT/);
    await expect(banco.exec(progresso(1, 1, 1, 10, '0'))).rejects.toThrow(/CHECK|CONSTRAINT/);
    await banco.exec(progresso(1, 1, 1, 10, 'NULL'));
  });

  it('apagar o vídeo leva o progresso dele; apagar o título leva o resto; apagar a conta leva os dois', async () => {
    // ana: vídeos 1, 2 e 3, oculto o título 1; bia: vídeo 1, oculto o título 2
    await banco.exec(progresso(1, 1, 1));
    await banco.exec(progresso(1, 2, 1));
    await banco.exec(progresso(1, 3, 2));
    await banco.exec(progresso(2, 1, 1));
    await banco.exec(oculto(1, 1));
    await banco.exec(oculto(2, 2));
    await banco.exec('DELETE FROM playables WHERE id = 1');
    expect(await banco.all('SELECT account_id, playable_id FROM watch_progress ORDER BY account_id, playable_id')).toEqual([{ account_id: 1, playable_id: 2 }, { account_id: 1, playable_id: 3 }]);
    await banco.exec('DELETE FROM titles WHERE id = 1');
    expect(await banco.all('SELECT playable_id FROM watch_progress')).toEqual([{ playable_id: 3 }]);
    expect(await banco.all('SELECT account_id, title_id FROM watch_hidden')).toEqual([{ account_id: 2, title_id: 2 }]);
    await banco.exec('DELETE FROM accounts WHERE id = 1');
    await banco.exec('DELETE FROM accounts WHERE id = 2');
    expect([await contar('watch_progress'), await contar('watch_hidden')]).toEqual([0, 0]);
  });

  it('o que existia antes da 0012 continua lá', async () => {
    expect([await contar('accounts'), await contar('titles'), await contar('playables')]).toEqual([2, 2, 3]);
    if (!MYSQL) expect(await banco.all('PRAGMA foreign_key_check')).toEqual([]);
  });

  it('cria os índices', async () => {
    const tabelas = "('watch_progress', 'watch_hidden')";
    const linhas = MYSQL
      ? await banco.all<{ n: string }>(`SELECT DISTINCT index_name AS n FROM information_schema.statistics WHERE table_schema = DATABASE() AND table_name IN ${tabelas}`)
      : await banco.all<{ n: string }>(`SELECT name AS n FROM sqlite_master WHERE type = 'index' AND tbl_name IN ${tabelas}`);
    const nomes = linhas.map((l) => l.n);
    for (const i of [
      'watch_progress_account_id_playable_id_key', 'watch_progress_playable_id', 'watch_progress_title_id',
      'watch_hidden_account_id_title_id_key', 'watch_hidden_title_id',
    ])
      expect(nomes).toContain(i);
  });
});
