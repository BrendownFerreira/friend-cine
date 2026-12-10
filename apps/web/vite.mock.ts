// Plugin só do modo `mock` (npm run dev:mock): serve a mídia simulada e o service worker do MSW.
// O worker vem de node_modules e nunca vai para static/, para não entrar no build de produção.
import { createReadStream, statSync, type ReadStream } from 'node:fs';
import type { ServerResponse } from 'node:http';
import { dirname, extname, join, normalize, sep } from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import type { Plugin } from 'vite';

export const mockMedia = join(dirname(fileURLToPath(import.meta.url)), 'mock-media');
const types: Record<string, string> = {
  '.m3u8': 'application/vnd.apple.mpegurl', '.m4s': 'video/iso.segment', '.mp4': 'video/mp4', '.vtt': 'text/vtt; charset=utf-8',
  '.jpg': 'image/jpeg', '.js': 'text/javascript; charset=utf-8',
};

// erro de leitura no meio do envio (arquivo sumiu) encerra a resposta em vez de derrubar o servidor
const stream = (src: ReadStream, res: ServerResponse) => {
  src.on('error', () => res.destroy());
  src.pipe(res);
};

/** Arquivo simulado de `/s/<token>/<rel>` (o token não é conferido) ou `/images/<rel>`; null fora disso ou fora da pasta. */
export function mockMediaFile(urlPath: string): string | null {
  const m = /^\/s\/[^/]+\/(.+)$/.exec(urlPath);
  const file = m ? join(mockMedia, 'media', m[1]!) : urlPath.startsWith('/images/') ? join(mockMedia, urlPath) : null;
  const n = file && normalize(file);
  return n && n.startsWith(mockMedia + sep) ? n : null;
}

export function mockPlugin(): Plugin {
  const worker = join(dirname(createRequire(import.meta.url).resolve('msw/package.json')), 'lib', 'mockServiceWorker.js');
  return {
    name: 'friend-cine-mock',
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        let path: string;
        try {
          path = decodeURIComponent((req.url ?? '').split('?')[0] ?? '');
        } catch {
          res.statusCode = 400; // %-escape malformado
          return res.end();
        }
        const file = path === '/mockServiceWorker.js' ? worker : mockMediaFile(path);
        if (!file) return next();
        let size: number;
        try {
          const st = statSync(file);
          if (!st.isFile()) throw new Error('diretório'); // pedir /s/<token>/ não pode derrubar o servidor
          size = st.size;
        } catch {
          res.statusCode = 404;
          return res.end();
        }
        res.setHeader('Content-Type', types[extname(file)] ?? 'application/octet-stream');
        res.setHeader('Accept-Ranges', 'bytes');
        const range = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range ?? '');
        if (!range) {
          res.setHeader('Content-Length', size);
          return stream(createReadStream(file), res);
        }
        const start = range[1] ? Number(range[1]) : Math.max(0, size - Number(range[2]));
        const end = range[1] && range[2] ? Math.min(Number(range[2]), size - 1) : size - 1;
        if (start > end || start >= size) {
          res.statusCode = 416;
          res.setHeader('Content-Range', `bytes */${size}`);
          return res.end();
        }
        res.statusCode = 206;
        res.setHeader('Content-Range', `bytes ${start}-${end}/${size}`);
        res.setHeader('Content-Length', end - start + 1);
        stream(createReadStream(file, { start, end }), res);
      });
    },
  };
}
