import type { FastifyPluginAsync } from 'fastify';
import type { TorrentEngine } from './engine.js';
import type { CatalogHooks } from '../catalog/plugin.js';
import type { TmdbClient } from '../tmdb/client.js';
import { looseSubtitleRoutes } from './loose.js';
import { backfillTorrentRefs } from './refs-backfill.js';
import { torrentRefRoutes } from './refs-routes.js';
import { torrentRoutes } from './routes.js';
import { createTorrentService } from './service.js';

export interface TorrentOptions {
  engine: TorrentEngine;
  /** intervalo da leitura do motor; 0 desliga (padrão 2 s) */
  pollMs?: number;
  /** para a Tarefa 7: entrega dos arquivos concluídos */
  deliver?: (id: number) => Promise<void>;
  /** a mídia grava a legenda solta ligada a uma fonte; sem ela a rota de ligar responde 503 */
  addSubtitleText?: CatalogHooks['addSubtitleText'];
  /** resolve o id do IMDb do início do torrent; sem ele, start com id responde 503 */
  tmdb?: Pick<TmdbClient, 'find'>;
}

export const torrentPlugin: FastifyPluginAsync<TorrentOptions> = async (app, opts) => {
  const service = createTorrentService({
    db: app.db,
    dataDir: app.config.DATA_DIR,
    engine: opts.engine,
    disk: app.disk,
    emit: (event, payload) => void app.io?.of('/jobs').emit(event, payload),
    log: app.log,
    deliver: opts.deliver,
    tmdb: opts.tmdb,
  });
  app.disk.addCommitment(service.committed);
  torrentRoutes(app, service);
  torrentRefRoutes(app, { available: service.available, lookup: (m) => service.lookup(m), lookupCached: (h) => service.lookupCached(h) });
  looseSubtitleRoutes(app, opts.addSubtitleText);

  app.addHook('onReady', async () => {
    await service.reconcile().catch(() => app.log.warn('Falha ao retomar o acompanhamento dos torrents'));
    await backfillTorrentRefs(app.db, app.config.DATA_DIR, app.log); // nunca lança
  });
  const every = opts.pollMs ?? 2000;
  if (every > 0) {
    let ticking = false; // sem sobrepor passadas
    const timer = setInterval(async () => {
      if (ticking) return;
      ticking = true;
      try {
        await service.tick();
      } catch {
        app.log.warn('Falha no acompanhamento dos torrents');
      } finally {
        ticking = false;
      }
    }, every).unref();
    app.addHook('onClose', async () => clearInterval(timer));
  }
};
