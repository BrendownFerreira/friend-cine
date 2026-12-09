import type { FastifyPluginAsync } from 'fastify';
import { tmdbCredential } from '../config.js';
import type { Db } from '../db/index.js';
import type { MediaService } from '../media/service.js';
import { createTmdbClient, type TmdbClient } from '../tmdb/client.js';
import { tmdbRoutes } from '../tmdb/routes.js';
import { uploadRoutes } from '../uploads/tus.js';
import { activityRoutes } from './activity.js';
import { categoryRoutes } from './categories.js';
import { collectionRoutes } from './collections.js';
import { deleteRoutes } from './delete.js';
import { genreRoutes } from './genres.js';
import { imageRoutes } from './images.js';
import { incomingRoutes } from './incoming.js';
import { peopleRoutes } from './pessoas.js';
import { createImportScanner } from './scanner.js';
import { tagRoutes } from './tags.js';
import { titleRoutes } from './titles.js';
import { tmdbRefreshRoutes } from './tmdb-refresh.js';
import { tmdbSyncRoutes } from './tmdb-sync.js';
import type { Actor } from '../actor.js';

export interface CatalogHooks {
  /**
   * a fila (sessão mídia) cancela os jobs e espera os processos terminarem. NÃO apaga arquivos: o catálogo ainda pode
   * desistir (409) depois do gancho, e quem remove a mídia derivada é ele, depois do commit.
   */
  beforeDeleteMedia?(target: { playableIds: number[]; sourceIds: number[] }): Promise<void>;
  /** a sala encerra as salas desses playables */
  onPlayablesDeleted?(playableIds: number[]): void;
  /**
   * a mídia enfileira o probe da fonte nova; `reactivate`: posições que a troca de original deixou em `queued`.
   * A resposta espera a promessa: quem recebe o 201/204 já encontra o job na fila.
   */
  onSourceCreated?(source: {
    id: number; playableId: number; role: 'original' | 'custom'; slot: string | null; reactivate?: string[];
  }): void | Promise<void>;
  /** a mídia grava uma legenda (.srt/.vtt/.ass/.ssa) lida de um arquivo, ligada a uma fonte já criada */
  addSubtitleText?(sourceId: number, input: Parameters<MediaService['addSubtitleText']>[1], actor: Actor): Promise<unknown>;
}

export interface CatalogOptions {
  hooks?: CatalogHooks;
  fetch?: typeof fetch;
  /** intervalo da varredura de DATA_DIR/importar; 0 desliga (padrão 10 s) */
  scanIntervalMs?: number;
  /** pausa entre pedidos do preenchimento de coleções ao TMDB (padrão 300 ms) */
  tmdbIntervalMs?: number;
  /** cliente do TMDB já criado (o servidor divide um só, e o cache, com o torrent); sem ele o plugin cria o seu */
  tmdb?: TmdbClient;
}

/** O que os registradores de rota do catálogo recebem. */
export interface CatalogContext {
  db: Db;
  dataDir: string;
  hooks: CatalogHooks;
  tmdb: TmdbClient;
}

export const catalogPlugin: FastifyPluginAsync<CatalogOptions> = async (app, opts) => {
  const ctx: CatalogContext = {
    db: app.db,
    dataDir: app.config.DATA_DIR,
    hooks: opts.hooks ?? {},
    tmdb: opts.tmdb ?? createTmdbClient({ apiKey: tmdbCredential(app.config), fetch: opts.fetch }),
  };
  titleRoutes(app, ctx.tmdb);
  peopleRoutes(app);
  tagRoutes(app);
  genreRoutes(app);
  categoryRoutes(app);
  collectionRoutes(app, { tmdb: ctx.tmdb, intervalMs: opts.tmdbIntervalMs });
  deleteRoutes(app, ctx);
  activityRoutes(app);
  tmdbRoutes(app, ctx.tmdb);
  tmdbSyncRoutes(app, ctx.tmdb);
  tmdbRefreshRoutes(app, ctx.tmdb);
  imageRoutes(app, { dataDir: ctx.dataDir, fetch: opts.fetch });
  incomingRoutes(app, ctx);
  uploadRoutes(app, ctx);

  const scanner = createImportScanner(ctx, app.log);
  let scanning = false;
  const scan = async () => {
    if (scanning) return; // sem sobrepor passadas
    scanning = true;
    try {
      await scanner.scan();
    } catch (err) {
      app.log.warn({ err }, 'Falha na varredura da pasta de importação');
    } finally {
      scanning = false;
    }
  };
  app.addHook('onReady', scan);
  const interval = opts.scanIntervalMs ?? 10_000;
  if (interval > 0) {
    const timer = setInterval(scan, interval).unref();
    app.addHook('onClose', async () => clearInterval(timer));
  }
};
