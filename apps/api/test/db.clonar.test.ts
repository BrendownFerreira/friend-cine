import { copyFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import mariadb, { type Connection } from 'mariadb';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { loadConfig } from '../src/config.js';
import { clonarMysql, trazerParaSqlite } from '../src/db/clonar.js';
import { createDb, type Db } from '../src/db/index.js';
import { migrar } from '../src/db/migrar.js';
import { configTeste, novoBancoTeste } from './db.helpers.js';

// sempre SQLite, mesmo com TEST_DB_DRIVER=mysql (o novoBancoTeste devolveria o mesmo fcine_test para os dois lados)
let pasta: string;
const abertos: Db[] = [];
const config = (arquivo: string) => loadConfig({ DB_DRIVER: 'sqlite', DB_FILE: arquivo });

beforeAll(async () => {
  pasta = mkdtempSync(path.join(tmpdir(), 'fcine-clonar-'));
  await migrar(config(path.join(pasta, 'modelo.db')));
});
afterAll(() => rmSync(pasta, { recursive: true, force: true, maxRetries: 5 }));
afterEach(async () => {
  for (const db of abertos.splice(0)) await db.$disconnect();
});

let n = 0;
const novo = async (): Promise<Db> => {
  const arquivo = path.join(pasta, `${++n}.db`);
  copyFileSync(path.join(pasta, 'modelo.db'), arquivo);
  const db = await createDb(config(arquivo));
  abertos.push(db);
  return db;
};
const agora = () => ({ createdAt: new Date(), updatedAt: new Date() });

describe('trazerParaSqlite', () => {
  it('trazer copia as linhas e mantém os ids', async () => {
    const [a, b] = [await novo(), await novo()];
    const t1 = await a.title.create({ data: { kind: 'movie', name: 'Um', nameFold: 'um', ...agora() } });
    const t2 = await a.title.create({ data: { kind: 'movie', name: 'Dois', nameFold: 'dois', ...agora() } });
    await a.title.delete({ where: { id: t1.id } }); // o id 2 só sobrevive se o id for copiado, não regerado
    const drama = await a.genre.findUniqueOrThrow({ where: { slug: 'drama' } });
    await a.titleGenre.create({ data: { titleId: t2.id, position: 0, genreId: drama.id } });
    const c = await trazerParaSqlite(a, b);
    expect(c.titles).toBe(1);
    expect(c.title_genres).toBe(1);
    expect(t2.id).toBe(2);
    expect((await b.title.findUniqueOrThrow({ where: { id: 2 } })).name).toBe('Dois');
  });

  it('trazer recusa versões diferentes', async () => {
    const [a, b] = [await novo(), await novo()];
    await a.$executeRawUnsafe("INSERT INTO _prisma_migrations (id, checksum, migration_name, started_at, applied_steps_count) VALUES ('x', 'x', '9999_extra', CURRENT_TIMESTAMP, 1)");
    await expect(trazerParaSqlite(a, b)).rejects.toThrow(/migra/);
  });

  it('trazer recusa origem e destino iguais, sem apagar nada', async () => {
    const a = await novo();
    const igual = await createDb(config(path.join(pasta, `${n}.db`)));
    abertos.push(igual);
    await a.title.create({ data: { kind: 'movie', name: 'Um', nameFold: 'um', ...agora() } });
    await expect(trazerParaSqlite(a, igual)).rejects.toThrow(/mesmo banco/);
    expect(await a.title.count()).toBe(1);
  });

  it('trazer recusa destino que não é SQLite', async () => {
    const a = await novo();
    const mysqlFalso = { $queryRawUnsafe: async () => { throw new Error('syntax error'); } } as unknown as Db;
    await expect(trazerParaSqlite(a, mysqlFalso)).rejects.toThrow(/SQLite/);
  });
});

describe('clonarMysql', () => {
  it('clonar recusa o mesmo banco', async () => {
    const conn = new Proxy({}, { get: () => { throw new Error('não devia abrir conexão'); } });
    await expect(clonarMysql(conn as never, 'fcine_test', 'FCINE_TEST')).rejects.toThrow(/origem/);
  });
});

// duas conexões ao servidor de teste: as linhas passam pelo código, como passariam da produção para o servidor local.
// Só com TEST_DB_DRIVER=mysql, DB_TEST_HOST (nunca escreve no servidor da produção) e DB_SHADOW_NAME (o destino, que o teste esvazia).
const mysql = process.env.TEST_DB_DRIVER === 'mysql' ? configTeste() : undefined;
const roda = !!mysql?.DB_TEST_HOST && !!mysql.DB_SHADOW_NAME && mysql.DB_SHADOW_NAME.toLowerCase() !== mysql.DB_NAME?.toLowerCase();

describe.runIf(roda)('clonarMysql com duas conexões', () => {
  const origem = mysql?.DB_NAME ?? '';
  const destino = mysql?.DB_SHADOW_NAME ?? '';
  const abrir = () =>
    mariadb.createConnection({
      host: mysql!.DB_HOST, port: mysql!.DB_PORT, user: mysql!.DB_USER, password: mysql!.DB_PASSWORD,
      multipleStatements: true, bigIntAsNumber: true,
    });
  const ler = (c: Connection, sql: string) => c.query({ sql, dateStrings: true, autoJsonMap: false }) as Promise<Record<string, unknown>[]>;
  let leitura: Connection;
  let escrita: Connection;
  beforeAll(async () => {
    [leitura, escrita] = await Promise.all([abrir(), abrir()]);
  });
  afterAll(async () => {
    const tabelas = (await escrita.query('SELECT table_name AS t FROM information_schema.tables WHERE table_schema = ?', [destino])) as { t: string }[];
    if (tabelas.length) await escrita.query(`SET FOREIGN_KEY_CHECKS = 0; DROP TABLE ${tabelas.map((r) => `\`${destino}\`.\`${r.t}\``).join(', ')}; SET FOREIGN_KEY_CHECKS = 1`);
    await Promise.all([leitura.end(), escrita.end()]);
  });

  it('copia estrutura, linhas (data e JSON iguais), gatilhos e migrações para o outro banco', async () => {
    const { db } = await novoBancoTeste();
    try {
      await db.title.create({ data: { kind: 'movie', name: 'Ação e Emoção', nameFold: 'acao e emocao', ...agora() } });
      await db.activity.create({
        data: { at: new Date('2026-12-07T10:20:30.123Z'), actor: 'Ana', entity: 'title', entityId: 1, action: 'create', before: { a: 1, nome: 'ç' }, summary: 'x', ...agora() },
      });
    } finally {
      await db.$disconnect();
    }
    const copiadas = await clonarMysql(leitura, origem, destino, escrita);
    expect(copiadas.titles).toBe(1);
    expect(copiadas.activity).toBe(1);
    expect(copiadas.genres).toBeGreaterThan(0); // a semente passa junto
    for (const consulta of [
      (b: string) => `SELECT * FROM \`${b}\`.titles ORDER BY id`,
      (b: string) => `SELECT * FROM \`${b}\`.activity ORDER BY id`,
      (b: string) => `SELECT * FROM \`${b}\`.genres ORDER BY id`,
      (b: string) => `SELECT migration_name FROM \`${b}\`._prisma_migrations ORDER BY migration_name`,
      (b: string) => `SELECT trigger_name, event_manipulation, action_statement FROM information_schema.triggers WHERE trigger_schema = '${b}' ORDER BY trigger_name`,
    ]) {
      const [a, b] = await Promise.all([ler(leitura, consulta(origem)), ler(leitura, consulta(destino))]);
      expect(b, consulta(destino)).toEqual(a);
      expect(a.length).toBeGreaterThan(0);
    }
    expect(JSON.parse(String((await ler(leitura, `SELECT \`before\` FROM \`${destino}\`.activity`))[0]!.before))).toEqual({ a: 1, nome: 'ç' });
  });
});
