import type { FastifyPluginAsync } from 'fastify';
import { activityRoutes } from './activity.js';
import { titleRoutes } from './titles.js';

export interface CatalogHooks {
  /** a fila (sessão mídia) cancela os jobs dos playables e espera os processos terminarem */
  beforeDeleteMedia?(target: { playableIds: number[]; sourceIds: number[] }): Promise<void>;
  /** a sala encerra as salas desses playables */
  onPlayablesDeleted?(playableIds: number[]): void;
  /** a mídia enfileira o probe da fonte nova */
  onSourceCreated?(source: { id: number; playableId: number; role: 'original' | 'custom'; slot: string | null }): void;
}

export interface CatalogOptions {
  hooks?: CatalogHooks;
  fetch?: typeof fetch;
  scanIntervalMs?: number;
}

export const catalogPlugin: FastifyPluginAsync<CatalogOptions> = async (app) => {
  titleRoutes(app);
  activityRoutes(app);
};
