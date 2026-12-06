import { routes } from '@friend-cine/shared';
import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { toActivity, type ActivityRow } from './mappers.js';

export function activityRoutes(app: FastifyInstance) {
  const r = routes.listActivity;
  app.withTypeProvider<ZodTypeProvider>().get(
    r.path,
    { schema: { querystring: r.query, response: { 200: r.response } } },
    async (req) => {
      const { page, pageSize, entity, entityId, actor } = req.query;
      const where: string[] = [];
      const args: (string | number)[] = [];
      if (entity) { where.push('entity = ?'); args.push(entity); }
      if (entityId !== undefined) { where.push('entity_id = ?'); args.push(entityId); }
      if (actor) { where.push('actor = ?'); args.push(actor); }
      const w = where.length ? `WHERE ${where.join(' AND ')}` : '';
      const { n } = app.db.prepare(`SELECT COUNT(*) n FROM activity ${w}`).get(...args) as { n: number };
      const rows = app.db
        .prepare(`SELECT * FROM activity ${w} ORDER BY id DESC LIMIT ? OFFSET ?`)
        .all(...args, pageSize, (page - 1) * pageSize) as ActivityRow[];
      return { items: rows.map(toActivity), total: n };
    },
  );
}
