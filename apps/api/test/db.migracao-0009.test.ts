import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';
import { afterAll, expect, it } from 'vitest';

// SQLite em arquivo temporário: 0001 a 0008 com um torrent, depois a 0009; a coluna nova nasce nula.
const MIGRACOES = ['0001_inicial', '0002_tags_colecoes', '0003_legendas_enviadas', '0004_organizacao_catalogo', '0005_dados_tmdb', '0006_torrent', '0007_pessoas_empresas', '0008_trailer_logo'];
const sql = (m: string) => readFileSync(new URL(`../prisma/sqlite/migrations/${m}/migration.sql`, import.meta.url), 'utf8');
const pasta = mkdtempSync(path.join(tmpdir(), 'fcine-0009-'));
afterAll(() => rmSync(pasta, { recursive: true, force: true, maxRetries: 5 }));

it('0009 acrescenta identity, nula, aos torrents que já existem', () => {
  const db = new Database(path.join(pasta, 'a.db'));
  for (const m of MIGRACOES) db.exec(sql(m));
  db.exec("INSERT INTO torrents (id, info_hash, name, origin, added_by, created_at, updated_at) VALUES (1, 'h', 'T', 'file', 'Ana', '2026-12-08 00:00:00', '2026-12-08 00:00:00')");
  db.exec(sql('0009_torrent_identidade'));
  expect(db.prepare('SELECT name, identity FROM torrents WHERE id = 1').get()).toEqual({ name: 'T', identity: null });
  db.exec(`UPDATE torrents SET identity = '{"imdbId":"tt1124373"}' WHERE id = 1`);
  expect(JSON.parse((db.prepare('SELECT identity FROM torrents WHERE id = 1').get() as { identity: string }).identity)).toEqual({ imdbId: 'tt1124373' });
  db.close();
});
