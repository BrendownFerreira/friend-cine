import type { FastifyInstance } from 'fastify';
import { buildApp, type BuildAppOptions } from './app.js';
import { catalogPlugin, type CatalogOptions } from './catalog/plugin.js';
import { tmdbCredential, type Config } from './config.js';
import type { Db } from './db/index.js';
import { mediaPlugin } from './media/plugin.js';
import { createMedia, type MediaOptions, type MediaService } from './media/service.js';
import { bindRoomSocket, roomsPlugin } from './rooms/index.js';
import { attachSocket } from './socket.js';
import { unavailableEngine, type TorrentEngine } from './torrent/engine.js';
import { torrentPlugin } from './torrent/plugin.js';
import { createTransmissionEngine } from './torrent/transmission.js';
import { createTmdbClient } from './tmdb/client.js';
import type { MediaConfig } from './mediaserver/config.js';
import type { Slot } from '@friend-cine/shared';

export interface ServerOptions {
  config: Config;
  db: Db;
  webDir?: string;
  /** para testes: pula a detecção do codificador */
  encoder?: MediaOptions['encoder'];
  scanIntervalMs?: CatalogOptions['scanIntervalMs'];
  fetch?: CatalogOptions['fetch'];
  /** motor do torrent; sem ele (sem TRANSMISSION_URL) a API sobe sem torrent */
  torrentEngine?: TorrentEngine;
  /** intervalo da leitura do motor (padrão 2 s) */
  torrentPollMs?: number;
  /** servidor de mídia (loadMediaConfig); omitido = null */
  media?: MediaConfig | null;
  /** só para testes: para onde vão as linhas do log */
  logStream?: BuildAppOptions['logStream'];
}

export interface Server {
  app: FastifyInstance;
  media: MediaService;
}

/**
 * Monta o servidor inteiro: API base, catálogo, mídia e salas, com os ganchos do catálogo ligados à fila e às salas.
 * O Socket.io é anexado depois do `ready()` (pede o servidor HTTP já criado).
 */
export async function createServer(opts: ServerOptions): Promise<Server> {
  // a mídia precisa do logger do app, e o health do app lê o codificador dela
  const ref: { media?: MediaService } = {};
  const app = await buildApp({
    config: opts.config,
    db: opts.db,
    webDir: opts.webDir,
    media: opts.media ?? null,
    logStream: opts.logStream,
    hwEncoder: () => {
      const e = ref.media?.encoder;
      return e && e !== 'cpu' ? e : null;
    },
  });
  const m = (ref.media = createMedia({ db: opts.db, config: opts.config, log: app.log, encoder: opts.encoder, lowDisk: () => app.disk.isLow() }));

  roomsPlugin(app); // na raiz: decora app.rooms
  await app.register(mediaPlugin, { media: m });
  const tmdb = createTmdbClient({ apiKey: tmdbCredential(opts.config), fetch: opts.fetch });
  await app.register(catalogPlugin, {
    scanIntervalMs: opts.scanIntervalMs,
    fetch: opts.fetch,
    tmdb,
    hooks: {
      beforeDeleteMedia: (target) => m.cancelFor(target),
      onSourceCreated: async (s) => {
        await m.sourceAdded(s.id, { reactivate: s.reactivate as Slot[] | undefined });
      },
      addSubtitleText: (id, input, actor) => m.addSubtitleText(id, input, actor),
      onPlayablesDeleted: (ids) => {
        for (const id of ids) app.rooms.closeByPlayable(id);
      },
    },
  });

  const { TRANSMISSION_URL: url, TRANSMISSION_USER: user, TRANSMISSION_PASSWORD: password } = opts.config;
  const engine = opts.torrentEngine ?? (url ? createTransmissionEngine({ url, user, password }) : unavailableEngine);
  await app.register(torrentPlugin, { engine, pollMs: opts.torrentPollMs, tmdb, addSubtitleText: (id, input, actor) => m.addSubtitleText(id, input, actor) });

  await app.ready();
  attachSocket(app.server, app);
  bindRoomSocket(app);
  return { app, media: m };
}
