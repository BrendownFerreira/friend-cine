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
  typed.get(d.path, { schema: { params: d.params, response: { 200: d.response } } }, async (req) => {
    const det = await tmdb.details(req.params.kind, req.params.id);
    if (!det.keywords.length) return det;
    const known = await app.db.tmdbKeywordName.findMany({ where: { tmdbKeywordId: { in: det.keywords.map((k) => k.tmdbId) } } });
    const names = new Map(known.map((k) => [k.tmdbKeywordId, k.name]));
    return { ...det, keywords: det.keywords.map((k) => ({ ...k, tagName: names.get(k.tmdbId) ?? null })) };
  });
}
