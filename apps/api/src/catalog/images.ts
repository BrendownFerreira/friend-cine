import { IMAGES_PREFIX } from '@friend-cine/shared';
import type { FastifyInstance } from 'fastify';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { AppError } from '../errors.js';

const TYPES: Record<string, string> = { '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp' };
const TMDB_PATH = /^tmdb\/(w92|w154|w185|w342|w500|w780|w1280|original)\/([A-Za-z0-9_-]+\.(?:jpg|jpeg|png|webp))$/;
const notFound = () => new AppError('NOT_FOUND', 'Imagem não encontrada', 404);

export function imageRoutes(app: FastifyInstance, opts: { dataDir: string; fetch?: typeof fetch }): void {
  const base = path.join(opts.dataDir, 'images');
  const doFetch = opts.fetch ?? fetch;

  // pedidos simultâneos da mesma imagem esperam o mesmo download (no Windows o 2º rename falharia)
  const inFlight = new Map<string, Promise<boolean>>();
  function download(rel: string, dest: string): Promise<boolean> {
    let p = inFlight.get(dest);
    if (!p) {
      p = fetchToDisk(rel, dest).finally(() => inFlight.delete(dest));
      inFlight.set(dest, p);
    }
    return p;
  }

  async function fetchToDisk(rel: string, dest: string): Promise<boolean> {
    const m = TMDB_PATH.exec(rel);
    if (!m) return false;
    const tmp = `${dest}.${randomUUID()}.tmp`;
    try {
      const res = await doFetch(`https://image.tmdb.org/t/p/${m[1]}/${m[2]}`, { signal: AbortSignal.timeout(15_000) });
      if (!res.ok) throw new Error(`status ${res.status}`);
      const body = Buffer.from(await res.arrayBuffer());
      // seria servido para sempre com `immutable`
      if (body.length === 0) throw new Error('imagem vazia');
      await fs.promises.mkdir(path.dirname(dest), { recursive: true });
      await fs.promises.writeFile(tmp, body);
      await fs.promises.rename(tmp, dest);
      return true;
    } catch (err) {
      app.log.warn({ err, rel }, 'falha ao baixar imagem do TMDB');
      await fs.promises.rm(tmp, { force: true }).catch(() => {});
      return false;
    }
  }

  app.get(`${IMAGES_PREFIX}/*`, async (req, reply) => {
    const rel = (req.params as { '*': string })['*'];
    const file = path.resolve(base, rel);
    if (!file.startsWith(base + path.sep)) throw new AppError('FORBIDDEN', 'Caminho fora da pasta de imagens', 403);
    const type = TYPES[path.extname(file).toLowerCase()];
    if (!type) throw notFound();
    const exists = await fs.promises.stat(file).then((s) => s.isFile(), () => false);
    if (!exists && !(await download(rel, file))) throw notFound();
    return reply
      .type(type)
      // atrás do login: só o navegador de quem tem sessão guarda, nenhum cache no caminho
      .header('Cache-Control', 'private, max-age=31536000, immutable')
      .send(fs.createReadStream(file));
  });
}
