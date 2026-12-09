import { parseImdbId, routes, suggestFromTmdb } from '@friend-cine/shared';
import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { pickName } from '../catalog/labels.js';
import { NAMES } from '../catalog/mappers.js';
import type { TmdbClient } from './client.js';

export function tmdbRoutes(app: FastifyInstance, tmdb: TmdbClient): void {
  const typed = app.withTypeProvider<ZodTypeProvider>();
  const s = routes.tmdbSearch;
  typed.get(s.path, { config: { permission: 'catalog.write' }, schema: { querystring: s.query, response: { 200: s.response } } }, async (req) => ({
    items: await tmdb.search(req.query.q, { kind: req.query.kind, year: req.query.year }),
  }));
  const f = routes.tmdbFind;
  // o parâmetro já passou pelo ImdbRef: o código existe dentro do texto
  typed.get(f.path, { config: { permission: 'catalog.write' }, schema: { params: f.params, response: { 200: f.response } } }, async (req) => tmdb.find(parseImdbId(req.params.imdbId)!));
  const d = routes.tmdbDetails;
  typed.get(d.path, { config: { permission: 'catalog.write' }, schema: { params: d.params, response: { 200: d.response } } }, async (req) => {
    const det = await tmdb.details(req.params.kind, req.params.id);
    const { genreSlugs, categorySlugs } = suggestFromTmdb(det.genres.map((g) => g.tmdbId), det.originalLanguage);
    // gênero do catálogo por id do TMDB ou por slug da semente; sem par no catálogo, não sugere (e não cria)
    const [genres, categories] = await Promise.all([
      app.db.genre.findMany({
        where: { OR: [{ tmdbGenreId: { in: det.genres.map((g) => g.tmdbId) } }, { slug: { in: genreSlugs } }] },
        select: { id: true },
      }),
      app.db.category.findMany({ where: { slug: { in: categorySlugs } }, select: { id: true } }),
    ]);
    const suggested = { categoryIds: categories.map((c) => c.id), genreIds: genres.map((g) => g.id) };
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
