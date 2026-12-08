import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';
import { afterAll, expect, it } from 'vitest';

// SQLite em arquivo temporário: 0001 a 0007 com um título, depois a 0008; as colunas novas nascem nulas.
const MIGRACOES = ['0001_inicial', '0002_tags_colecoes', '0003_legendas_enviadas', '0004_organizacao_catalogo', '0005_dados_tmdb', '0007_pessoas_empresas'];
const sql = (m: string) => readFileSync(new URL(`../prisma/sqlite/migrations/${m}/migration.sql`, import.meta.url), 'utf8');
const pasta = mkdtempSync(path.join(tmpdir(), 'fcine-0008-'));
afterAll(() => rmSync(pasta, { recursive: true, force: true, maxRetries: 5 }));

it('0008 acrescenta trailer_key e logo_path, nulos, aos títulos que já existem', () => {
  const db = new Database(path.join(pasta, 'a.db'));
  for (const m of MIGRACOES) db.exec(sql(m));
  db.exec("INSERT INTO titles (id, kind, name, name_fold, created_at, updated_at) VALUES (1, 'movie', 'T', 't', '2026-12-08 00:00:00', '2026-12-08 00:00:00')");
  db.exec(sql('0008_trailer_logo'));
  expect(db.prepare('SELECT name, trailer_key, logo_path FROM titles WHERE id = 1').get()).toEqual({ name: 'T', trailer_key: null, logo_path: null });
  db.exec("UPDATE titles SET trailer_key = 'abc123', logo_path = 'tmdb/w500/x.png' WHERE id = 1");
  expect(db.prepare('SELECT trailer_key, logo_path FROM titles WHERE id = 1').get()).toEqual({ trailer_key: 'abc123', logo_path: 'tmdb/w500/x.png' });
  db.close();
});
