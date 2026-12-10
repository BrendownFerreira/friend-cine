import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';
import mariadb, { type Connection } from 'mariadb';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';
import { loadConfig } from '../src/config.js';
import { migrar } from '../src/db/migrar.js';
import { configTeste } from './db.helpers.js';

// Monta o banco de antes da 0013 executando os migration.sql de 0001 a 0012 (SQLite em arquivo temporário, ou o banco de
// teste com TEST_DB_DRIVER=mysql, esvaziado), grava um título, um item tocável, duas origens e um torrent e aplica a 0013.
const MYSQL = process.env.TEST_DB_DRIVER === 'mysql';
const ANTES = [
  '0001_inicial', '0002_tags_colecoes', '0003_legendas_enviadas', '0004_organizacao_catalogo', '0005_dados_tmdb', '0006_torrent',
  '0007_pessoas_empresas', '0008_trailer_logo', '0009_torrent_identidade', '0010_contas', '0011_convites', '0012_progresso',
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
  pasta ??= mkdtempSync(path.join(tmpdir(), 'fcine-0013-'));
  const db = new Database(loadConfig({ DB_DRIVER: 'sqlite', DB_FILE: path.join(pasta, `${++n}.db`) }).DB_FILE);
  return { exec: async (s) => void db.exec(s), all: async <T,>(s: string) => db.prepare(s).all() as T[], fechar: async () => void db.close() };
}

const D = "'2026-12-10 00:00:00'";
const HASH_A = 'a'.repeat(40);
const HASH_B = 'b'.repeat(40);
let banco: Banco;
const q = (s: string) => (MYSQL ? s : s.replaceAll('`', '"'));
const contar = async (tabela: string) => Number((await banco.all<{ n: number }>(`SELECT COUNT(*) AS n FROM ${tabela}`))[0]!.n);
const referencia = (id: number, hash: string, origin = 'magnet') =>
  `INSERT INTO torrent_refs (id, info_hash, name, magnet, origin, created_by, created_at, updated_at) VALUES (${id}, '${hash}', 'Filme', 'magnet:?xt=urn:btih:${hash}', '${origin}', 'ana', ${D}, ${D})`;
const ligacao = (id: number, origem: number, ref: number, verified: number = 0, tamanho: number = 1000) =>
  `INSERT INTO source_torrents (id, source_id, ref_id, file_index, file_path, file_size, verified, created_by, created_at, updated_at) VALUES (${id}, ${origem}, ${ref}, 0, 'Filme/filme.mkv', ${tamanho}, ${verified}, 'ana', ${D}, ${D})`;

describe(`migração 0013 (${MYSQL ? 'MySQL' : 'SQLite'})`, () => {
  beforeEach(async () => {
    banco = await abrir();
    for (const m of ANTES) await banco.exec(sql(m));
    for (const l of [
      `INSERT INTO titles (id, kind, name, name_fold, created_at, updated_at) VALUES (1, 'movie', 'Filme', 'filme', ${D}, ${D})`,
      `INSERT INTO playables (id, title_id, episode_id, created_at, updated_at) VALUES (1, 1, NULL, ${D}, ${D})`,
      `INSERT INTO sources (id, playable_id, role, slot, path, created_at, updated_at) VALUES (1, 1, 'original', NULL, 'a.mkv', ${D}, ${D})`,
      `INSERT INTO sources (id, playable_id, role, slot, path, created_at, updated_at) VALUES (2, 1, 'custom', '720p', 'b.mp4', ${D}, ${D})`,
      `INSERT INTO torrents (id, info_hash, name, origin, added_by, created_at, updated_at) VALUES (1, '${HASH_A}', 'Filme', 'magnet', 'ana', ${D}, ${D})`,
    ])
      await banco.exec(q(l));
    // com as chaves ligadas, a 0013 não pode depender de PRAGMA nem recriar tabela
    if (!MYSQL) await banco.exec('PRAGMA foreign_keys = ON');
    await banco.exec(sql('0013_referencia_torrent'));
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

  it('o torrent antigo continua lá com o link nulo e aceita gravar um link', async () => {
    expect(await banco.all('SELECT id, info_hash, magnet FROM torrents')).toEqual([{ id: 1, info_hash: HASH_A, magnet: null }]);
    await banco.exec(`UPDATE torrents SET magnet = 'magnet:?xt=urn:btih:${HASH_A}' WHERE id = 1`);
    expect(await banco.all('SELECT magnet FROM torrents WHERE id = 1')).toEqual([{ magnet: `magnet:?xt=urn:btih:${HASH_A}` }]);
  });

  it('referência e ligação gravam; as quatro origens da referência valem e outra é recusada', async () => {
    await banco.exec(referencia(1, HASH_A));
    await banco.exec(ligacao(1, 1, 1, 1));
    expect([await contar('torrent_refs'), await contar('source_torrents')]).toEqual([1, 1]);
    for (const [i, o] of ['file', 'manual', 'recovered'].entries()) await banco.exec(referencia(i + 2, `${i}`.repeat(40), o));
    expect(await contar('torrent_refs')).toBe(4);
    await expect(banco.exec(referencia(9, HASH_B, 'torrent'))).rejects.toThrow(/CHECK|CONSTRAINT/);
  });

  it('verified = 2 e file_size negativo são recusados', async () => {
    await banco.exec(referencia(1, HASH_A));
    await expect(banco.exec(ligacao(1, 1, 1, 2))).rejects.toThrow(/CHECK|CONSTRAINT/);
    await expect(banco.exec(ligacao(1, 1, 1, 0, -1))).rejects.toThrow(/CHECK|CONSTRAINT/);
    expect(await contar('source_torrents')).toBe(0);
  });

  it('o mesmo info_hash e a mesma origem ligada duas vezes são recusados; duas origens na mesma referência valem', async () => {
    await banco.exec(referencia(1, HASH_A));
    await expect(banco.exec(referencia(2, HASH_A))).rejects.toThrow(/UNIQUE|Duplicate/);
    await banco.exec(ligacao(1, 1, 1));
    await expect(banco.exec(ligacao(2, 1, 1))).rejects.toThrow(/UNIQUE|Duplicate/);
    await banco.exec(ligacao(2, 2, 1));
    expect(await contar('source_torrents')).toBe(2);
  });

  it('apagar a origem leva a ligação e mantém a referência; apagar a referência leva as ligações dela', async () => {
    await banco.exec(referencia(1, HASH_A));
    await banco.exec(ligacao(1, 1, 1));
    await banco.exec(ligacao(2, 2, 1));
    await banco.exec('DELETE FROM sources WHERE id = 1');
    expect(await banco.all('SELECT id, source_id FROM source_torrents')).toEqual([{ id: 2, source_id: 2 }]);
    expect(await contar('torrent_refs')).toBe(1);
    await banco.exec('DELETE FROM torrent_refs WHERE id = 1');
    expect(await contar('source_torrents')).toBe(0);
    expect(await contar('sources')).toBe(1);
  });

  it('o que existia antes da 0013 continua lá', async () => {
    expect([await contar('titles'), await contar('playables'), await contar('sources'), await contar('torrents')]).toEqual([1, 1, 2, 1]);
    if (!MYSQL) expect(await banco.all('PRAGMA foreign_key_check')).toEqual([]);
  });

  it('cria os índices', async () => {
    const tabelas = "('torrent_refs', 'source_torrents')";
    const linhas = MYSQL
      ? await banco.all<{ n: string }>(`SELECT DISTINCT index_name AS n FROM information_schema.statistics WHERE table_schema = DATABASE() AND table_name IN ${tabelas}`)
      : await banco.all<{ n: string }>(`SELECT name AS n FROM sqlite_master WHERE type = 'index' AND tbl_name IN ${tabelas}`);
    const nomes = linhas.map((l) => l.n);
    for (const i of ['torrent_refs_info_hash_key', 'source_torrents_source_id_key', 'source_torrents_ref_id']) expect(nomes).toContain(i);
  });
});
