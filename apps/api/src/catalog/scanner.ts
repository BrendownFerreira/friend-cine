import type { FastifyBaseLogger } from 'fastify';
import { existsSync } from 'node:fs';
import { mkdir, open, readdir, stat } from 'node:fs/promises';
import path from 'node:path';
import { isUniqueViolation } from './conflict.js';
import type { CatalogContext } from './plugin.js';
import { insertIncoming, suggestFromFilename } from './incoming-store.js';
import { resolveInside, toRel } from './paths.js';

const VIDEO_EXT = new Set(['.mkv', '.mp4', '.avi', '.mov', '.webm', '.m4v', '.ts', '.wmv', '.flv', '.mpg', '.mpeg']);
const DIR = 'importar';

async function* videoFiles(dir: string): AsyncGenerator<string> {
  for (const e of await readdir(dir, { withFileTypes: true })) {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) yield* videoFiles(full);
    else if (e.isFile() && VIDEO_EXT.has(path.extname(e.name).toLowerCase())) yield full;
  }
}

/** Arquivo ainda sendo copiado costuma estar aberto por quem copia: `r+` falha (no Windows) e o adia. */
async function unlocked(abs: string): Promise<boolean> {
  try {
    await (await open(abs, 'r+')).close();
    return true;
  } catch {
    return false;
  }
}

/** Uma passada por vez; `seen` guarda o tamanho da passada anterior (arquivo só entra quando se repete). */
export function createImportScanner(ctx: CatalogContext, log: FastifyBaseLogger) {
  const seen = new Map<string, number>();
  const root = resolveInside(ctx.dataDir, DIR);

  return {
    async scan(): Promise<void> {
      await mkdir(root, { recursive: true });
      const current = new Set<string>();
      for await (const abs of videoFiles(root)) {
        const rel = toRel(ctx.dataDir, abs);
        current.add(rel);
        try {
          const { size } = await stat(abs);
          const previous = seen.get(rel);
          seen.set(rel, size);
          if (size === 0 || previous !== size || !(await unlocked(abs))) continue;
          const name = path.basename(abs);
          insertIncoming(ctx.db, { path: rel, originalName: name, size, ...suggestFromFilename(name) });
          log.info({ path: rel }, 'Arquivo novo na entrada');
        } catch (err) {
          if (!isUniqueViolation(err)) log.warn({ err, path: rel }, 'Falha ao ler arquivo da pasta de importação');
        }
      }
      for (const rel of seen.keys()) if (!current.has(rel)) seen.delete(rel);
      // arquivo que sumiu de importar/ não pode ficar na entrada
      const rows = ctx.db.prepare(`SELECT id, path FROM incoming_files WHERE substr(path, 1, ?) = ?`)
        .all(DIR.length + 1, `${DIR}/`) as { id: number; path: string }[];
      for (const r of rows)
        if (!existsSync(resolveInside(ctx.dataDir, r.path))) ctx.db.prepare('DELETE FROM incoming_files WHERE id = ?').run(r.id);
    },
  };
}
