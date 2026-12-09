import { routes } from '@friend-cine/shared';
import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';

export function diskRoutes(app: FastifyInstance) {
  app.withTypeProvider<ZodTypeProvider>().get(
    routes.getDisk.path,
    { schema: { response: { 200: routes.getDisk.response } }, config: { permission: 'server.read' } },
    () => app.disk.snapshot(),
  );
}
