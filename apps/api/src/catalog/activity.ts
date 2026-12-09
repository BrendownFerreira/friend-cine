import { routes } from '@friend-cine/shared';
import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { toActivity } from './mappers.js';

export function activityRoutes(app: FastifyInstance) {
  const r = routes.listActivity;
  app.withTypeProvider<ZodTypeProvider>().get(
    r.path,
    { schema: { querystring: r.query, response: { 200: r.response } }, config: { permission: 'activity.read' } },
    async (req) => {
      const { page, pageSize, entity, entityId, actor } = req.query;
      const where = { entity, entityId, actor: actor || undefined }; // ator vazio não filtra
      const [total, rows] = await Promise.all([
        app.db.activity.count({ where }),
        app.db.activity.findMany({ where, orderBy: { id: 'desc' }, take: pageSize, skip: (page - 1) * pageSize }),
      ]);
      return { items: rows.map(toActivity), total };
    },
  );
}
