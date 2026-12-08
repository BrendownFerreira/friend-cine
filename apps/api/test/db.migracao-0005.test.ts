import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';
import { afterAll, expect, it } from 'vitest';

// SQLite em arquivo temporário: 0001 a 0004 com um título, depois a 0005; as colunas novas nascem nulas.
const sql = (m: string) => readFileSync(new URL(`../prisma/sqlite/migrations/${m}/migration.sql`, import.meta.url), 'utf8');
const pasta = mkdtempSync(path.join(tmpdir(), 'fcine-0005-'));
afterAll(() => rmSync(pasta, { recursive: true, force: true, maxRetries: 5 }));

it('0005 acrescenta as colunas do TMDB, nulas, aos títulos que já existem', () => {
  const db = new Database(path.join(pasta, 'a.db'));
  for (const m of ['0001_inicial', '0002_tags_colecoes', '0003_legendas_enviadas', '0004_organizacao_catalogo']) db.exec(sql(m));
  db.exec("INSERT INTO titles (id, kind, name, name_fold, created_at, updated_at) VALUES (1, 'movie', 'T', 't', '2026-12-08 00:00:00', '2026-12-08 00:00:00')");
  db.exec(sql('0005_dados_tmdb'));
  const row = db.prepare('SELECT * FROM titles WHERE id = 1').get() as Record<string, unknown>;
  for (const c of ['age_rating', 'age_rating_source', 'age_rating_manual', 'vote_average', 'vote_count', 'tagline', 'status', 'release_date', 'countries'])
    expect(row, c).toHaveProperty(c, null);
  expect(row).toMatchObject({ name: 'T' });
  db.close();
});
