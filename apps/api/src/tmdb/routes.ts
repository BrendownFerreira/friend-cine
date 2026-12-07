import { routes } from '@friend-cine/shared';
import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { pickName } from '../catalog/labels.js';
import { NAMES } from '../catalog/mappers.js';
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
    // shortcut: sem sugestão de categorias e gêneros por enquanto; chega com a tradução dos gêneros do TMDB
    const suggested = { categoryIds: [], genreIds: [] };
    if (!det.keywords.length) return { ...det, suggested };
    const known = await app.db.tagTmdbKeyword.findMany({
      where: { tmdbKeywordId: { in: det.keywords.map((k) => k.tmdbId) } }, select: { tmdbKeywordId: true, tag: { select: { id: true, names: NAMES } } },
    });
    const tags = new Map(known.map((k) => [k.tmdbKeywordId, k.tag]));
    return {
      ...det, suggested,
      keywords: det.keywords.map((k) => {
        const tag = tags.get(k.tmdbId);
        return { ...k, tagId: tag?.id ?? null, tagName: tag ? pickName(tag.names) : null };
      }),
    };
  });
}
