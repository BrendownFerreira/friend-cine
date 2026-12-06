import type { FastifyBaseLogger } from 'fastify';
import { existsSync } from 'node:fs';
import { access, mkdir, open, readdir, stat } from 'node:fs/promises';
import { constants } from 'node:fs';
import path from 'node:path';
import { isUniqueViolation } from './conflict.js';
import type { CatalogContext } from './plugin.js';
import { insertIncoming, suggestFromFilename } from './incoming-store.js';
import { resolveInside, toRel } from './paths.js';

export const VIDEO_EXT = new Set(['.mkv', '.mp4', '.avi', '.mov', '.webm', '.m4v', '.ts', '.wmv', '.flv', '.mpg', '.mpeg']);
const DIR = 'importar';

// pasta ilegível não pode abortar a passada: a limpeza de linhas sumidas precisa rodar sempre
async function* videoFiles(dir: string, log: FastifyBaseLogger): AsyncGenerator<string> {
  let entries;
  try {
    entries = await readdir(dir, { withFileTypes: true });
  } catch (err) {
    log.warn({ err, dir }, 'Pasta ilegível na varredura de importação; ignorada');
    return;
  }
  for (const e of entries) {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) yield* videoFiles(full, log);
    else if (e.isFile() && VIDEO_EXT.has(path.extname(e.name).toLowerCase())) yield full;
  }
}

/** Arquivo ainda sendo copiado costuma estar aberto por quem copia: `r+` falha (no Windows) e o adia. */
async function unlocked(abs: string, log: FastifyBaseLogger): Promise<boolean> {
  // somente-leitura não é "travado": sem permissão de escrita o teste r+ não se aplica
  try {
    await access(abs, constants.W_OK);
  } catch {
    return true;
  }
  try {
    await (await open(abs, 'r+')).close();
    return true;
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    if (code !== 'EBUSY' && code !== 'EPERM' && code !== 'EACCES') log.warn({ err, path: abs }, 'Falha ao testar se o arquivo está em uso');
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
      for await (const abs of videoFiles(root, log)) {
        const rel = toRel(ctx.dataDir, abs);
        current.add(rel);
        try {
          const { size } = await stat(abs);
          const previous = seen.get(rel);
          seen.set(rel, size);
          if (size === 0 || previous !== size || !(await unlocked(abs, log))) continue;
          const name = path.basename(abs);
          await insertIncoming(ctx.db, { path: rel, originalName: name, size, ...suggestFromFilename(name) });
          log.info({ path: rel }, 'Arquivo novo na entrada');
        } catch (err) {
          if (!isUniqueViolation(err)) log.warn({ err, path: rel }, 'Falha ao ler arquivo da pasta de importação');
        }
      }
      for (const rel of seen.keys()) if (!current.has(rel)) seen.delete(rel);
      // arquivo que sumiu de importar/ não pode ficar na entrada
      // o startsWith do banco ignora a caixa no MariaDB: o filtro exato fica em JS
      const rows = (await ctx.db.incomingFile.findMany({ where: { path: { startsWith: `${DIR}/` } }, select: { id: true, path: true } }))
        .filter((r) => r.path.startsWith(`${DIR}/`));
      const gone = rows.filter((r) => !existsSync(resolveInside(ctx.dataDir, r.path))).map((r) => r.id);
      if (gone.length) await ctx.db.incomingFile.deleteMany({ where: { id: { in: gone } } });
    },
  };
}
