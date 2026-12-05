import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createImportScanner } from '../../src/catalog/scanner.js';
import { createTmdbClient } from '../../src/tmdb/client.js';
import { closeApps, makeApp } from './helpers.js';

afterEach(closeApps);

async function setup() {
  const t = await makeApp({ scanIntervalMs: 0 });
  const scanner = createImportScanner({ db: t.db, dataDir: t.dataDir, hooks: {}, tmdb: createTmdbClient({}) }, t.app.log);
  const put = (rel: string, content = 'video') => {
    const abs = path.join(t.dataDir, rel);
    mkdirSync(path.dirname(abs), { recursive: true });
    writeFileSync(abs, content);
    return abs;
  };
  const rows = () => t.db.prepare('SELECT path, original_name, size, suggested_kind, suggestion FROM incoming_files ORDER BY id').all() as
    { path: string; original_name: string; size: number; suggested_kind: string; suggestion: string }[];
  return { ...t, scanner, put, rows };
}

describe('varredura de importar/', () => {
  it('cria a pasta; arquivo só entra na 2ª passada com o mesmo tamanho, com sugestão do nome', async () => {
    const { scanner, put, rows, dataDir } = await setup();
    await scanner.scan();
    put('importar/Dark.S01E02.mkv');
    await scanner.scan();
    expect(rows()).toEqual([]);
    await scanner.scan();
    const [r] = rows();
    expect(r).toMatchObject({ path: 'importar/Dark.S01E02.mkv', original_name: 'Dark.S01E02.mkv', size: 5, suggested_kind: 'series' });
    expect(JSON.parse(r!.suggestion)).toMatchObject({ season: 1, episode: 2, tmdb: null });
    expect(dataDir).toBeTruthy();
  });
  it('tamanho mudando adia; extensão não-vídeo é ignorada; subpasta entra', async () => {
    const { scanner, put, rows } = await setup();
    const growing = put('importar/a.mkv', '1');
    put('importar/notas.txt');
    put('importar/sub/b.MP4');
    await scanner.scan();
    writeFileSync(growing, '12');
    await scanner.scan();
    expect(rows().map((r) => r.path)).toEqual(['importar/sub/b.MP4']);
    await scanner.scan();
    expect(rows().map((r) => r.path).sort()).toEqual(['importar/a.mkv', 'importar/sub/b.MP4']);
  });
  it('arquivo vazio não entra', async () => {
    const { scanner, put, rows } = await setup();
    put('importar/vazio.mkv', '');
    await scanner.scan();
    await scanner.scan();
    expect(rows()).toEqual([]);
  });
  it('arquivo já registrado não duplica e linha de arquivo sumido é removida (só em importar/)', async () => {
    const { scanner, put, rows, db } = await setup();
    const abs = put('importar/a.mkv');
    for (let i = 0; i < 4; i++) await scanner.scan();
    expect(rows()).toHaveLength(1);
    db.prepare(`INSERT INTO incoming_files (path, original_name, size, suggestion, created_at, updated_at) VALUES ('incoming/xyz', 'x.mkv', 1, '{}', 'n', 'n')`).run();
    rmSync(abs);
    await scanner.scan();
    expect(rows().map((r) => r.path)).toEqual(['incoming/xyz']);
  });
});
