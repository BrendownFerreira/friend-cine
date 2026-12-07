import { afterEach, describe, expect, it } from 'vitest';
import { clonarMysql } from '../src/db/clonar.js';
import { trazerParaSqlite } from '../src/db/clonar.js';
import type { Db } from '../src/db/index.js';
import { novoBancoTeste } from './db.helpers.js';

const abertos: Db[] = [];
afterEach(async () => {
  for (const db of abertos.splice(0)) await db.$disconnect();
});
const par = async () => {
  const [a, b] = [await novoBancoTeste(), await novoBancoTeste()];
  abertos.push(a.db, b.db);
  return [a.db, b.db] as const;
};

describe('trazerParaSqlite', () => {
  it('trazer copia as linhas e mantém os ids', async () => {
    const [a, b] = await par();
    const t = await a.title.create({ data: { kind: 'movie', name: 'Filme', nameFold: 'filme', createdAt: new Date(), updatedAt: new Date() } });
    await a.titleGenre.create({ data: { titleId: t.id, position: 0, name: 'Drama' } });
    const c = await trazerParaSqlite(a, b);
    expect(c.titles).toBe(1);
    expect(c.title_genres).toBe(1);
    expect((await b.title.findUniqueOrThrow({ where: { id: t.id } })).name).toBe('Filme');
  });

  it('trazer recusa versões diferentes', async () => {
    const [a, b] = await par();
    await a.$executeRawUnsafe("INSERT INTO _prisma_migrations (id, checksum, migration_name, started_at, applied_steps_count) VALUES ('x', 'x', '9999_extra', CURRENT_TIMESTAMP, 1)");
    await expect(trazerParaSqlite(a, b)).rejects.toThrow(/migra/);
  });
});

describe('clonarMysql', () => {
  it('clonar recusa o mesmo banco', async () => {
    const conn = new Proxy({}, { get: () => { throw new Error('não devia abrir conexão'); } });
    await expect(clonarMysql(conn as never, 'fcine_test', 'FCINE_TEST')).rejects.toThrow(/origem/);
  });
});
