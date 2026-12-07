import { copyFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { loadConfig } from '../src/config.js';
import { clonarMysql, trazerParaSqlite } from '../src/db/clonar.js';
import { createDb, type Db } from '../src/db/index.js';
import { migrar } from '../src/db/migrar.js';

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
