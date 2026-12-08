import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';
import { afterAll, expect, it } from 'vitest';

// SQLite em arquivo temporário: 0001 a 0007; pessoas, créditos, empresas e as ligações com o título.
const MIGRACOES = ['0001_inicial', '0002_tags_colecoes', '0003_legendas_enviadas', '0004_organizacao_catalogo', '0005_dados_tmdb', '0007_pessoas_empresas'];
const sql = (m: string) => readFileSync(new URL(`../prisma/sqlite/migrations/${m}/migration.sql`, import.meta.url), 'utf8');
const pasta = mkdtempSync(path.join(tmpdir(), 'fcine-0007-'));
afterAll(() => rmSync(pasta, { recursive: true, force: true, maxRetries: 5 }));

const AGORA = "'2026-12-08 00:00:00'";
function banco(nome: string) {
  const db = new Database(path.join(pasta, nome));
  db.pragma('foreign_keys = ON');
  for (const m of MIGRACOES) db.exec(sql(m));
  db.exec(`INSERT INTO titles (id, kind, name, name_fold, created_at, updated_at) VALUES (1, 'movie', 'T', 't', ${AGORA}, ${AGORA})`);
  db.exec(`INSERT INTO people (id, tmdb_person_id, name, created_at, updated_at) VALUES (1, 10, 'Ana', ${AGORA}, ${AGORA})`);
  db.exec(`INSERT INTO companies (id, tmdb_company_id, name, created_at, updated_at) VALUES (1, 5, 'Estúdio', ${AGORA}, ${AGORA})`);
  return db;
}
const credit = (role: string, pos = 0) => `INSERT INTO title_credits (title_id, person_id, role, position) VALUES (1, 1, '${role}', ${pos})`;
const link = (kind: string) => `INSERT INTO title_companies (title_id, company_id, kind, position) VALUES (1, 1, '${kind}', 0)`;

it('0007 cria as tabelas; o id do TMDB é único e a foto e o logo são opcionais', () => {
  const db = banco('a.db');
  expect(db.prepare('SELECT photo_path, name FROM people WHERE id = 1').get()).toEqual({ photo_path: null, name: 'Ana' });
  expect(() => db.exec(`INSERT INTO people (tmdb_person_id, name, created_at, updated_at) VALUES (10, 'Outra', ${AGORA}, ${AGORA})`)).toThrow(/UNIQUE/);
  expect(() => db.exec(`INSERT INTO companies (tmdb_company_id, name, created_at, updated_at) VALUES (5, 'Outra', ${AGORA}, ${AGORA})`)).toThrow(/UNIQUE/);
  db.close();
});

it('0007 recusa papel e tipo fora da lista e a repetição (título, pessoa, papel)', () => {
  const db = banco('b.db');
  expect(() => db.exec(credit('actor'))).toThrow(/CHECK/);
  for (const role of ['cast', 'director', 'creator']) expect(() => db.exec(credit(role)), role).not.toThrow();
  expect(() => db.exec(credit('cast', 1))).toThrow(/UNIQUE/);
  expect(() => db.exec(link('estudio'))).toThrow(/CHECK/);
  expect(() => db.exec(link('studio'))).not.toThrow();
  expect(() => db.exec(link('studio'))).toThrow(/UNIQUE/);
  expect(() => db.exec(link('network'))).not.toThrow();
  db.close();
});

it('0007 apaga as ligações junto com o título, a pessoa ou a empresa', () => {
  const db = banco('c.db');
  db.exec(credit('cast'));
  db.exec(link('studio'));
  db.exec('DELETE FROM people WHERE id = 1');
  expect(db.prepare('SELECT COUNT(*) AS n FROM title_credits').get()).toEqual({ n: 0 });
  db.exec('DELETE FROM companies WHERE id = 1');
  expect(db.prepare('SELECT COUNT(*) AS n FROM title_companies').get()).toEqual({ n: 0 });
  db.exec(`INSERT INTO people (id, tmdb_person_id, name, created_at, updated_at) VALUES (2, 11, 'Bia', ${AGORA}, ${AGORA})`);
  db.exec("INSERT INTO title_credits (title_id, person_id, role, position) VALUES (1, 2, 'director', 0)");
  db.exec('DELETE FROM titles WHERE id = 1');
  expect(db.prepare('SELECT COUNT(*) AS n FROM title_credits').get()).toEqual({ n: 0 });
  expect(db.prepare('SELECT COUNT(*) AS n FROM people').get()).toEqual({ n: 1 });
  db.close();
});
