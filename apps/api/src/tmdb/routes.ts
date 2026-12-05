import { routes } from '@friend-cine/shared';
import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import type { TmdbClient } from './client.js';

export function tmdbRoutes(app: FastifyInstance, tmdb: TmdbClient): void {
  const typed = app.withTypeProvider<ZodTypeProvider>();
  const s = routes.tmdbSearch;
  typed.get(s.path, { schema: { querystring: s.query, response: { 200: s.response } } }, async (req) => ({
    items: await tmdb.search(req.query.q, { kind: req.query.kind, year: req.query.year }),
  }));
  const d = routes.tmdbDetails;
  typed.get(d.path, { schema: { params: d.params, response: { 200: d.response } } }, (req) =>
    tmdb.details(req.params.kind, req.params.id),
  );
}
