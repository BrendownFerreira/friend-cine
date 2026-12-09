import { routes } from '@friend-cine/shared';
import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { readFileSync } from 'node:fs';
import { tmdbCredential, type Config } from '../config.js';

// src/routes e dist/routes ficam dois níveis abaixo de apps/api
export const { version } = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8')) as {
  version: string;
};

export function healthRoutes(app: FastifyInstance, config: Config, hwEncoder: () => string | null = () => null) {
  app.withTypeProvider<ZodTypeProvider>().get(
    routes.health.path,
    { config: { public: true }, schema: { response: { 200: routes.health.response } } },
    async () => ({
      status: 'ok' as const,
      uptime: process.uptime(),
      version,
      tmdbAvailable: Boolean(tmdbCredential(config)),
      hwEncoder: hwEncoder(),
      dbDriver: config.DB_DRIVER,
      mediaServer: app.mediaGate.state,
    }),
  );
}
