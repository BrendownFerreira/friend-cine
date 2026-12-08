import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';
import mariadb, { type Connection } from 'mariadb';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';
import { loadConfig, type Config } from '../src/config.js';
import { migrar } from '../src/db/migrar.js';
import { configTeste } from './db.helpers.js';

// Monta o banco de antes da 0006 executando os migration.sql de 0001 a 0004 (SQLite em arquivo temporário, ou o
// fcine_test com TEST_DB_DRIVER=mysql, esvaziado), grava o estado de hoje e aplica a 0006.
const MYSQL = process.env.TEST_DB_DRIVER === 'mysql';
const ANTES = ['0001_inicial', '0002_tags_colecoes', '0003_legendas_enviadas', '0004_organizacao_catalogo'];
const sql = (m: string) => readFileSync(new URL(`../prisma/${MYSQL ? 'mysql' : 'sqlite'}/migrations/${m}/migration.sql`, import.meta.url), 'utf8');

type Banco = {
  exec(sql: string): Promise<void>;
  all<T = Record<string, unknown>>(sql: string, ...p: unknown[]): Promise<T[]>;
  config: Config;
  fechar(): Promise<void>;
};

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
    await esvaziarMysql(conn); // os gatilhos caem com as tabelas
    return {
      exec: async (s) => void (await conn.query(s)),
      all: async <T,>(s: string, ...p: unknown[]) => (await conn.query(s, p)) as T[],
      config,
      fechar: () => conn.end(),
    };
  }
  pasta ??= mkdtempSync(path.join(tmpdir(), 'fcine-0006-'));
  const config = loadConfig({ DB_DRIVER: 'sqlite', DB_FILE: path.join(pasta, `${++n}.db`) });
  const db = new Database(config.DB_FILE);
  return {
    exec: async (s) => void db.exec(s),
    all: async <T,>(s: string, ...p: unknown[]) => db.prepare(s).all(...p) as T[],
    config,
    fechar: async () => void db.close(),
  };
}

const D = "'2026-12-07 00:00:00'";
let banco: Banco;

const contar = async (tabela: string) => Number((await banco.all<{ n: number }>(`SELECT COUNT(*) AS n FROM ${tabela}`))[0]!.n);

/** Uma linha de cada: a da Entrada (id 1), o torrent (id 1), um arquivo ligado à Entrada e uma legenda solta do torrent. */
async function gravar(): Promise<void> {
  const linhas = [
    `INSERT INTO incoming_files (id, path, original_name, suggested_kind, suggestion, created_at, updated_at) VALUES (1, 'torrents/1/a.mkv', 'a.mkv', 'movie', '{}', ${D}, ${D})`,
    `INSERT INTO torrents (id, info_hash, name, origin, added_by, created_at, updated_at) VALUES (1, '${'a'.repeat(40)}', 'Filme', 'magnet', 'ana', ${D}, ${D})`,
    `INSERT INTO torrent_files (id, torrent_id, file_index, path, size, kind, incoming_id, used_in, created_at) VALUES (1, 1, 0, 'Filme/a.mkv', 1000, 'video', 1, 'Filme', ${D})`,
    `INSERT INTO loose_subtitles (id, torrent_id, path, original_name, language, size, created_at) VALUES (1, 1, 'torrents/1/a.srt', 'a.srt', 'pt-BR', 10, ${D})`,
  ];
  for (const l of linhas) await banco.exec(l);
}

describe(`migração 0006 (${MYSQL ? 'MySQL' : 'SQLite'})`, () => {
  beforeEach(async () => {
    banco = await abrir();
    for (const m of ANTES) await banco.exec(sql(m));
    await banco.exec(sql('0006_torrent'));
    if (!MYSQL) await banco.exec('PRAGMA foreign_keys = ON');
    // refazer as migrações a cada teste passa dos 15 s padrão com a suíte inteira disputando o disco
  }, MYSQL ? 120_000 : 60_000);
  afterEach(() => banco.fechar());
  afterAll(async () => {
    if (pasta) rmSync(pasta, { recursive: true, force: true, maxRetries: 5 });
    if (!MYSQL) return;
    // devolve o fcine_test migrado pelo Prisma (com _prisma_migrations) para os outros testes e a próxima execução
    const config = configTeste();
    const conn = await mariadb.createConnection({ host: config.DB_HOST, port: config.DB_PORT, user: config.DB_USER, password: config.DB_PASSWORD, database: config.DB_NAME, multipleStatements: true, logParam: false });
    try {
      await esvaziarMysql(conn);
    } finally {
      await conn.end();
    }
    await migrar(config);
  });

  it('as três tabelas gravam e leem, com os padrões do torrent', async () => {
    await gravar();
    const [t] = await banco.all<Record<string, unknown>>('SELECT state, total_size, chosen_size, downloaded, error, dismissed_at FROM torrents WHERE id = 1');
    expect({ ...t, total_size: Number(t!.total_size), chosen_size: Number(t!.chosen_size), downloaded: Number(t!.downloaded) }).toEqual({
      state: 'metadata', total_size: 0, chosen_size: 0, downloaded: 0, error: null, dismissed_at: null,
    });
    const [f] = await banco.all<Record<string, unknown>>('SELECT chosen, locked_reason, incoming_id, used_in FROM torrent_files WHERE id = 1');
    expect(f).toEqual({ chosen: 0, locked_reason: null, incoming_id: 1, used_in: 'Filme' });
    expect(await banco.all('SELECT language, torrent_id FROM loose_subtitles')).toEqual([{ language: 'pt-BR', torrent_id: 1 }]);
  });

  it('apagar o torrent apaga os arquivos e deixa a legenda solta sem torrent', async () => {
    await gravar();
    await banco.exec('DELETE FROM torrents WHERE id = 1');
    expect(await contar('torrent_files')).toBe(0);
    expect(await banco.all('SELECT torrent_id FROM loose_subtitles')).toEqual([{ torrent_id: null }]);
  });

  it('apagar a linha da Entrada deixa o arquivo do torrent sem ligação', async () => {
    await gravar();
    await banco.exec('DELETE FROM incoming_files WHERE id = 1');
    expect(await banco.all('SELECT incoming_id FROM torrent_files')).toEqual([{ incoming_id: null }]);
    expect(await contar('torrent_files')).toBe(1);
  });

  it('recusa (torrent, índice) e caminho de legenda repetidos', async () => {
    await gravar();
    await expect(
      banco.exec(`INSERT INTO torrent_files (torrent_id, file_index, path, size, kind, created_at) VALUES (1, 0, 'x', 1, 'other', ${D})`),
    ).rejects.toThrow(/UNIQUE|Duplicate/);
    await expect(
      banco.exec(`INSERT INTO loose_subtitles (path, original_name, language, size, created_at) VALUES ('torrents/1/a.srt', 'b.srt', 'en', 1, ${D})`),
    ).rejects.toThrow(/UNIQUE|Duplicate/);
  });

  it('cria os índices de busca', async () => {
    const tabelas = "('torrents', 'torrent_files', 'loose_subtitles')";
    const linhas = MYSQL
      ? await banco.all<{ n: string }>(`SELECT DISTINCT index_name AS n FROM information_schema.statistics WHERE table_schema = DATABASE() AND table_name IN ${tabelas}`)
      : await banco.all<{ n: string }>(`SELECT name AS n FROM sqlite_master WHERE type = 'index' AND tbl_name IN ${tabelas}`);
    const nomes = linhas.map((l) => l.n);
    for (const i of ['torrents_info_hash', 'torrents_state', 'torrent_files_incoming_id', 'loose_subtitles_torrent_id']) expect(nomes).toContain(i);
  });

  // MariaDB: "CONSTRAINT `x` failed"; SQLite: "CHECK constraint failed"
  it('recusa valor fora da lista em state, origin e kind', async () => {
    await gravar();
    await expect(banco.exec("UPDATE torrents SET state = 'x' WHERE id = 1")).rejects.toThrow(/CHECK|CONSTRAINT/);
    await expect(banco.exec("UPDATE torrents SET origin = 'x' WHERE id = 1")).rejects.toThrow(/CHECK|CONSTRAINT/);
    await expect(banco.exec("UPDATE torrent_files SET kind = 'x' WHERE id = 1")).rejects.toThrow(/CHECK|CONSTRAINT/);
    await banco.exec("UPDATE torrents SET state = 'delivering', origin = 'file' WHERE id = 1");
  });

  it('atividade aceita torrent e download e guarda a que já existia', async () => {
    await banco.fechar();
    banco = await abrir(); // sem a 0006: a linha antiga tem de sobreviver à recriação de activity
    for (const m of ANTES) await banco.exec(sql(m));
    const ins = (entity: string, action: string, resumo: string) =>
      `INSERT INTO activity (at, actor, entity, entity_id, action, summary, created_at, updated_at) VALUES (${D}, 'ana', '${entity}', 1, '${action}', '${resumo}', ${D}, ${D})`;
    await banco.exec(ins('tag', 'create', 'antiga'));
    await banco.exec(sql('0006_torrent'));
    expect(await banco.all('SELECT entity, summary FROM activity')).toEqual([{ entity: 'tag', summary: 'antiga' }]);
    await banco.exec(ins('torrent', 'create', 'novo'));
    await banco.exec(ins('torrent', 'download', 'baixa'));
    await banco.exec(ins('incoming', 'download', 'baixa'));
    expect(await contar('activity')).toBe(4);
    await expect(banco.exec(ins('filme', 'create', 'x'))).rejects.toThrow(/CHECK|CONSTRAINT/);
    await expect(banco.exec(ins('torrent', 'explodir', 'x'))).rejects.toThrow(/CHECK|CONSTRAINT/);
  });
});
