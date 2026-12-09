// "Go de mentira": um servidor HTTP no lugar do servidor de mídia (apps/media), para os testes da API rodarem sem o Go.
// Confere o token com o mesmo conferidor da API (token.ts, que bate com os vetores do Go), serve a pasta com Range,
// ETag e 304 como o Go, e tem o canal de controle (saúde e revogar) no mesmo endereço.
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createServer, type IncomingHttpHeaders, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { FastifyInstance } from 'fastify';
import type { MediaConfig } from '../src/mediaserver/config.js';
import { verifyToken } from '../src/mediaserver/token.js';
import { loadConfig } from '../src/config.js';
import type { Db } from '../src/db/index.js';
import { fold } from '../src/catalog/titles.js';
import { createServer as createApiServer } from '../src/server.js';
import { accountSession, type TestSession } from './auth.helpers.js';
import { novoBancoTeste } from './db.helpers.js';

/** segredos de teste fictícios e marcados */
export const CHAVE = 'chave-ficticia-de-teste-da-midia-0001';
export const SEGREDO_CONTROLE = 'segredo-ficticio-do-controle-de-teste-0001';
export const KEY_ID = '1';
export const TTL = 21600;

export interface FakeGo {
  url: string;
  requests: { method: string; path: string; headers: IncomingHttpHeaders }[];
  revoked: Map<string, number>;
  /** um pedido de lento.bin fechou antes do fim */
  aborted: boolean;
  /** o último pedido de lento.bin mandou tudo */
  finished: boolean;
  /** o que a saúde lista como chaves; padrão [keyId] */
  keys: string[];
  /** um Go que não confere nada: prova que a API recusa sozinha */
  acceptAnyToken: boolean;
  /** o id de arranque que a saúde manda (null: um Go sem o campo); forget() e start() trocam */
  arranque: string | null;
  /** todo pedido de revogar responde 500, sem gravar */
  failRevoke: boolean;
  /** prende o próximo pedido de revogar: `chegou` resolve quando ele chega, `soltar(status)` responde, sem gravar */
  holdNextRevoke(): { chegou: Promise<void>; soltar(status: number): void };
  /** como o MEDIA_MAX_CONN_POR_IP do Go: acima disto, a conexão nova é aceita e fechada na hora (todos chegam de 127.0.0.1) */
  maxConn: number;
  /** respostas de lento.bin, grande.bin, gotejando.bin e parado.bin que fecharam antes do fim */
  cutShort: number;
  /** fecha as conexões paradas entre pedidos (as livres do agente da API) */
  closeIdle(): void;
  /** solta o resto do lento.bin */
  release(): void;
  /** como um reinício: zera o tempo no ar, troca o arranque e esquece as revogações */
  forget(): void;
  stop(): Promise<void>;
  /** sobe de novo na mesma porta */
  start(): Promise<void>;
}

const LENTO_PRIMEIRO = 64 * 1024;
const LENTO_RESTO = 64 * 1024;

/** a mesma regra do caminhoValido do Go */
const relValido = (rel: string) => rel !== '' && rel.split('/').every((s) => s !== '' && !s.startsWith('.')) && !/[\\:\0]/.test(rel);

export async function startFakeGo(o: { keyId: string; key: string; dir: string; controlSecret: string }): Promise<FakeGo> {
  let startedAt = Date.now();
  let releasers: (() => void)[] = [];
  const revokeHolds: ((res: ServerResponse) => void)[] = [];
  const fake: FakeGo = {
    url: '',
    requests: [],
    revoked: new Map(),
    aborted: false,
    finished: false,
    keys: [o.keyId],
    acceptAnyToken: false,
    arranque: randomBytes(16).toString('hex'),
    failRevoke: false,
    holdNextRevoke() {
      let chegou!: () => void;
      const chegada = new Promise<void>((r) => (chegou = r));
      let preso: ServerResponse | null = null;
      revokeHolds.push((res) => {
        preso = res;
        chegou();
      });
      return { chegou: chegada, soltar: (status) => void preso?.writeHead(status).end() };
    },
    maxConn: Infinity,
    cutShort: 0,
    closeIdle: () => server.closeIdleConnections(),
    release() {
      for (const r of releasers) r();
      releasers = [];
    },
    forget() {
      startedAt = Date.now() + 1000; // o tempo no ar volta a zero (e o início estimado anda além da folga de 2 s)
      fake.arranque = randomBytes(16).toString('hex');
      fake.revoked.clear();
    },
    stop: async () => {
      server.closeAllConnections();
      await new Promise<void>((r) => server.close(() => r()));
    },
    start: async () => {
      startedAt = Date.now() + 1000;
      fake.arranque = randomBytes(16).toString('hex');
      fake.revoked.clear();
      await new Promise<void>((r) => server.listen(port, '127.0.0.1', () => r()));
    },
  };

  const server: Server = createServer((req, res) => {
    const url = req.url ?? '/';
    fake.requests.push({ method: req.method ?? '', path: url, headers: req.headers });
    if (url.startsWith('/controle/')) {
      if (req.headers.authorization !== `Bearer ${o.controlSecret}`) return void res.writeHead(401).end();
      if (req.method === 'GET' && url === '/controle/saude') {
        const body = { versao: 'mentira', no_ar_segundos: Math.max(0, Math.floor((Date.now() - startedAt) / 1000)), ...(fake.arranque === null ? {} : { arranque: fake.arranque }), disco_livre_bytes: null, midia_acessivel: true, chaves: fake.keys };
        return void res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(body));
      }
      if (req.method === 'POST' && url === '/controle/revogar') {
        let b = '';
        req.on('data', (c: Buffer) => (b += c.toString('utf8')));
        req.on('end', () => {
          if (fake.failRevoke) return void res.writeHead(500).end();
          const hold = revokeHolds.shift();
          if (hold) return hold(res);
          const { sessao, ate } = JSON.parse(b) as { sessao: string; ate: number };
          // como o Go: prazo que já passou ou além de 30 dias é recusado
          const agoraS = Math.floor(Date.now() / 1000);
          if (ate <= agoraS || ate > agoraS + 30 * 86400) return void res.writeHead(400).end();
          fake.revoked.set(sessao, ate);
          res.writeHead(204).end();
        });
        return;
      }
      return void res.writeHead(404).end();
    }
    const m = /^\/s\/([^/]+)\/(.+)$/.exec(url);
    if (!m || (req.method !== 'GET' && req.method !== 'HEAD')) return void res.writeHead(404).end();
    const [, token, rel] = m as unknown as [string, string, string];
    const proibido = () => void res.writeHead(403, { 'content-type': 'text/plain; charset=utf-8' }).end('proibido\n');
    if (!relValido(rel)) return proibido();
    if (!fake.acceptAnyToken && verifyToken(token, rel, [{ id: o.keyId, secret: o.key }], { revoked: fake.revoked }).reason !== 'ok') return proibido();

    // grande.bin: 64 MiB respeitando a contrapressão; gotejando.bin: 1 byte a cada 100 ms, 25 bytes; parado.bin: nunca responde
    if (/(grande|gotejando|parado)\.bin$/.test(rel)) {
      res.on('close', () => {
        if (!res.writableFinished) fake.cutShort++;
      });
      if (rel.endsWith('parado.bin')) return;
      const grande = rel.endsWith('grande.bin');
      const total = grande ? 1024 : 25;
      res.writeHead(200, { 'content-type': 'application/octet-stream', 'content-length': String(grande ? total * 64 * 1024 : total) });
      let sent = 0;
      const next = () => {
        while (!res.destroyed && sent < total) {
          sent++;
          const ok = res.write(grande ? Buffer.alloc(64 * 1024, 3) : Buffer.from('g'));
          if (sent === total) return void res.end();
          if (!grande) return void setTimeout(next, 100);
          if (!ok) return void res.once('drain', next);
        }
      };
      next();
      return;
    }

    if (rel.endsWith('lento.bin')) {
      fake.finished = false;
      res.on('close', () => {
        if (res.writableFinished) return;
        fake.aborted = true;
        fake.cutShort++;
      });
      res.writeHead(200, { 'content-type': 'application/octet-stream', 'content-length': String(LENTO_PRIMEIRO + LENTO_RESTO) });
      res.write(Buffer.alloc(LENTO_PRIMEIRO, 1));
      releasers.push(() => {
        if (res.destroyed) return;
        res.end(Buffer.alloc(LENTO_RESTO, 2), () => (fake.finished = true));
      });
      return;
    }

    const file = path.join(o.dir, ...rel.split('/'));
    if (!existsSync(file) || !statSync(file).isFile()) return void res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' }).end('não encontrado\n');
    const size = statSync(file).size;
    const headers: Record<string, string> = {
      'accept-ranges': 'bytes',
      etag: '"mentira"',
      'cache-control': /\.(m3u8|vtt)$/.test(rel) ? 'no-cache' : 'public, max-age=86400',
      'access-control-allow-origin': '*',
      'x-interno-de-mentira': 'nao-deve-sair',
    };
    if (req.headers['if-none-match'] === '"mentira"') return void res.writeHead(304, headers).end();
    const bytes = readFileSync(file);
    const range = /^bytes=(\d+)-(\d+)$/.exec(String(req.headers.range ?? ''));
    if (range) {
      const a = Number(range[1]);
      const b = Math.min(Number(range[2]), size - 1);
      res.writeHead(206, { ...headers, 'content-range': `bytes ${a}-${b}/${size}`, 'content-length': String(b - a + 1) });
      return void (req.method === 'HEAD' ? res.end() : res.end(bytes.subarray(a, b + 1)));
    }
    res.writeHead(200, { ...headers, 'content-length': String(size) });
    res.end(req.method === 'HEAD' ? undefined : bytes);
  });

  let open = 0;
  server.on('connection', (socket) => {
    if (open >= fake.maxConn) return void socket.destroy();
    open++;
    socket.once('close', () => open--);
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
  const { port } = server.address() as AddressInfo;
  fake.url = `http://127.0.0.1:${port}`;
  return fake;
}

/** configuração da API apontando para o Go de mentira (dados e controle no mesmo endereço) */
export const mediaConfigFor = (go: FakeGo, over: Partial<MediaConfig> = {}): MediaConfig => ({
  url: go.url, controlUrl: go.url, controlToken: SEGREDO_CONTROLE, signingKey: { id: KEY_ID, secret: CHAVE }, linkTtlS: TTL, publicUrl: null, ...over,
});

export interface MediaWorld {
  app: FastifyInstance;
  db: Db;
  go: FakeGo;
  dataDir: string;
  mediaDir: string;
  /** endereço do app escutando em 127.0.0.1 */
  base: string;
  playableId: number;
  sourceId: number;
  titleId: number;
  /** bytes do pedaço `<p>/<s>/video/seg-00000.m4s` */
  segment: Buffer;
  session: TestSession & { sessionId: number };
  close(): Promise<void>;
}

/**
 * Servidor inteiro (createServer) com a mídia apontando para o Go de mentira, que serve a mesma pasta da API.
 * Um filme com uma versão pronta, áudio, legenda, miniaturas, prévia e pôster de quadro, com os arquivos no disco.
 */
export async function openMediaWorld(o: { media?: (go: FakeGo) => MediaConfig | null; logStream?: { write(msg: string): void } } = {}): Promise<MediaWorld> {
  const dataDir = mkdtempSync(path.join(tmpdir(), 'fc-midia-go-'));
  const mediaDir = path.join(dataDir, 'media');
  mkdirSync(mediaDir, { recursive: true });
  const go = await startFakeGo({ keyId: KEY_ID, key: CHAVE, dir: mediaDir, controlSecret: SEGREDO_CONTROLE });
  const { db, config: dbConfig } = await novoBancoTeste();
  const { DB_DRIVER, DB_HOST, DB_PORT, DB_USER, DB_PASSWORD, DB_NAME, DB_FILE } = dbConfig;
  const config = { ...loadConfig({ DATA_DIR: dataDir, LOG_LEVEL: o.logStream ? 'info' : 'silent' }), DB_DRIVER, DB_HOST, DB_PORT, DB_USER, DB_PASSWORD, DB_NAME, DB_FILE };

  const t = new Date();
  const title = await db.title.create({ data: { kind: 'movie', name: 'Filme do Go', nameFold: fold('Filme do Go'), createdAt: t, updatedAt: t } });
  const { id: playableId } = await db.playable.create({ data: { titleId: title.id, createdAt: t, updatedAt: t } });
  const { id: sourceId } = await db.source.create({ data: { playableId, role: 'original', path: 'x.mkv', size: 1n, createdAt: t, updatedAt: t } });
  const dir = `${playableId}/${sourceId}`;
  await db.source.update({
    where: { id: sourceId },
    data: { thumbsVttPath: `${dir}/thumbs/thumbs.vtt`, previewPath: `${dir}/preview.mp4`, posterPath: `${dir}/poster.jpg` },
  });
  await db.version.create({
    data: { playableId, slot: 'original', state: 'ready', sourceId, codec: 'avc1.640028', width: 854, height: 480, bitrate: 1_000_000, peakBitrate: 1_500_000, hlsDir: `${dir}/video`, createdAt: t, updatedAt: t },
  });
  await db.audioTrack.create({ data: { sourceId, streamIndex: 1, language: 'por', label: 'Português', isOriginal: 1, isDefault: 1, renditionDir: `${dir}/audio/1`, state: 'ready', createdAt: t, updatedAt: t } });
  await db.subtitleTrack.create({ data: { sourceId, streamIndex: 2, language: 'por', label: 'Português', format: 'subrip', vttPath: `${dir}/subs/2.vtt`, state: 'ready', createdAt: t, updatedAt: t } });
  const segment = randomBytes(4096);
  const write = (rel: string, body: string | Buffer) => {
    const f = path.join(mediaDir, ...rel.split('/'));
    mkdirSync(path.dirname(f), { recursive: true });
    writeFileSync(f, body);
  };
  write(`${dir}/video/index.m3u8`, '#EXTM3U\n#EXTINF:4,\nseg-00000.m4s\n#EXT-X-ENDLIST\n');
  write(`${dir}/video/seg-00000.m4s`, segment);
  write(`${dir}/thumbs/thumbs.vtt`, 'WEBVTT\n');
  write(`${dir}/subs/2.vtt`, 'WEBVTT\n');
  write(`${dir}/preview.mp4`, randomBytes(512));
  write(`${dir}/poster.jpg`, randomBytes(256));

  const { app } = await createApiServer({ config, db, encoder: 'cpu', scanIntervalMs: 0, media: o.media ? o.media(go) : mediaConfigFor(go), logStream: o.logStream });
  await app.listen({ port: 0, host: '127.0.0.1' });
  const base = `http://127.0.0.1:${(app.server.address() as AddressInfo).port}`;
  const s = await accountSession(app, db, { username: 'ana', displayName: 'Ana' });
  const row = await db.session.findFirstOrThrow({ where: { accountId: s.accountId }, select: { id: true } });
  return {
    app, db, go, dataDir, mediaDir, base, playableId, sourceId, titleId: title.id, segment, session: { ...s, sessionId: row.id },
    async close() {
      const closing = app.close();
      // o fetch do teste deixa conexão aberta sem pedido (depois de um pedido abortado): o fechamento esperaria o prazo do Node
      app.server.closeAllConnections();
      await closing;
      await db.$disconnect();
      await go.stop().catch(() => undefined);
      rmSync(dataDir, { recursive: true, force: true, maxRetries: 5 });
    },
  };
}
