import { readFileSync } from 'node:fs';
import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';

const sql = (m: string) => readFileSync(new URL(`../prisma/sqlite/migrations/${m}/migration.sql`, import.meta.url), 'utf8');

describe('migração 0003 (SQLite)', () => {
  it('RedefineTables não faz a sequência de ids das legendas voltar atrás (id apagado não é reaproveitado)', () => {
    const db = new Database(':memory:');
    for (const m of ['0001_inicial', '0002_tags_colecoes']) db.exec(sql(m));
    db.pragma('foreign_keys = OFF');
    const nova = (n: number) => db.prepare(`INSERT INTO subtitle_tracks (source_id,stream_index,language,created_at,updated_at) VALUES (1,?,'por',0,0)`).run(n).lastInsertRowid;
    nova(1);
    const apagada = Number(nova(2));
    db.prepare('DELETE FROM subtitle_tracks WHERE id = ?').run(apagada);
    db.exec(sql('0003_legendas_enviadas'));
    db.pragma('foreign_keys = OFF');
    expect(Number(nova(3))).toBeGreaterThan(apagada);
    db.close();
  });
});
