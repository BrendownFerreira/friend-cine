import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import Database from 'better-sqlite3';
import { afterEach, describe, expect, it } from 'vitest';

// scripts/copiar-banco.mjs: a cópia que o update tira antes de reinstalar e reiniciar
const SCRIPT = fileURLToPath(new URL('../../../scripts/copiar-banco.mjs', import.meta.url));
let pasta: string;
const rodar = (envFile: string, PATH = process.env.PATH ?? '') => {
  writeFileSync(path.join(pasta, '.env'), envFile);
  // ambiente limpo: nada do .env do projeto nem do processo de teste vaza para o script
  return spawnSync(process.execPath, ['--disable-warning=ExperimentalWarning', SCRIPT], {
    cwd: pasta, env: { PATH, SystemRoot: process.env.SystemRoot ?? '' }, encoding: 'utf8',
  });
};
const copias = () => (existsSync(path.join(pasta, 'dados', 'backups')) ? readdirSync(path.join(pasta, 'dados', 'backups')) : []);

afterEach(() => rmSync(pasta, { recursive: true, force: true, maxRetries: 5 }));

describe('copiar-banco', () => {
  it('SQLite: copia o banco aberto em WAL, com o que ainda está no -wal', () => {
    pasta = mkdtempSync(path.join(tmpdir(), 'fcine-copia-'));
    mkdirSync(path.join(pasta, 'dados'));
    const db = new Database(path.join(pasta, 'dados', 'fcine.db'));
    try {
      db.pragma('journal_mode = WAL');
      db.pragma('wal_autocheckpoint = 0'); // a linha fica só no -wal, como com o app rodando
      db.exec('CREATE TABLE t (x INTEGER); INSERT INTO t VALUES (7)');
      const r = rodar('DATA_DIR=./dados\n');
      expect(r.status, r.stderr).toBe(0);
      const [copia] = copias();
      expect(copia).toMatch(/^fcine-\d{8}-\d{6}\.db$/);
      const c = new Database(path.join(pasta, 'dados', 'backups', copia!), { readonly: true });
      expect(c.prepare('SELECT x FROM t').all()).toEqual([{ x: 7 }]);
      c.close();
    } finally {
      db.close();
    }
  });

  it('SQLite sem banco ainda: nada a copiar, sem erro', () => {
    pasta = mkdtempSync(path.join(tmpdir(), 'fcine-copia-'));
    const r = rodar('DATA_DIR=./dados\n');
    expect(r.status, r.stderr).toBe(0);
    expect(copias()).toEqual([]);
  });

  it('MySQL sem mariadb-dump nem mysqldump: para com mensagem clara, sem arquivo e sem mostrar a senha', () => {
    pasta = mkdtempSync(path.join(tmpdir(), 'fcine-copia-'));
    const vazio = path.join(pasta, 'sem-programas');
    mkdirSync(vazio);
    const r = rodar('DATA_DIR=./dados\nDB_DRIVER=mysql\nDB_HOST=127.0.0.1\nDB_PORT=1\nDB_USER=u\nDB_NAME=fcine\nDB_PASSWORD=senha-do-teste\n', vazio);
    expect(r.status).toBe(1);
    expect(r.stderr).toContain('não achei mariadb-dump nem mysqldump');
    expect(r.stdout + r.stderr).not.toContain('senha-do-teste');
    expect(copias()).toEqual([]);
  });

  it('MySQL sem DB_NAME: recusa antes de chamar o dump', () => {
    pasta = mkdtempSync(path.join(tmpdir(), 'fcine-copia-'));
    const r = rodar('DB_DRIVER=mysql\nDB_HOST=127.0.0.1\nDB_USER=u\n');
    expect(r.status).toBe(1);
    expect(r.stderr).toContain('DB_DRIVER=mysql exige DB_NAME');
  });
});
