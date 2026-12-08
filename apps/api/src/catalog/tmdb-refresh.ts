import { routes } from '@friend-cine/shared';
import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { recordActivity } from '../activity.js';
import { requireActor } from '../actor.js';
import type { Db } from '../db/index.js';
import { AppError } from '../errors.js';
import type { TmdbClient } from '../tmdb/client.js';
import { orConflict, retryOnConflict } from './conflict.js';
import { TITLE_INCLUDE } from './mappers.js';
import { ensureLinked, linksMatch, planLinks, replaceLinks } from './pessoas.js';
import { imageRel, titleOut } from './titles.js';

// o logo guarda o caminho relativo como o pôster; fora do padrão vira "sem logo" em vez de derrubar o refresh
const logoRel = (path: string | null): string | null => {
  try {
    return imageRel(path, 'w500');
  } catch {
    return null;
  }
};

/**
 * Relê o título no TMDB e grava só o que é de lá: faixa automática, nota, frase, situação, estreia, países e idioma original, mais
 * elenco, direção, criação e empresas, trailer e logo. Nome, sinopse, imagens, gêneros e a faixa manual não são tocados. Sem mudança, não grava; a
 * atividade só é registrada quando mudou algum campo do título (créditos e empresas não entram no antes e depois).
 */
export async function refreshTitleTmdb(db: Db, tmdb: TmdbClient, titleId: number, actor: string, o: { fresh: boolean }) {
  const row = await db.title.findUnique({ where: { id: titleId }, include: TITLE_INCLUDE });
  if (!row) throw new AppError('NOT_FOUND', 'Título não encontrado', 404);
  if (row.tmdbId === null || (row.tmdbKind !== 'movie' && row.tmdbKind !== 'tv')) throw new AppError('CONFLICT', 'Este título não tem vínculo com o TMDB', 409);
  const det = await tmdb.details(row.tmdbKind, row.tmdbId, { fresh: o.fresh });
  const data = {
    ageRating: det.ageRating?.value ?? null, ageRatingSource: det.ageRating?.source ?? null,
    voteAverage: det.voteAverage, voteCount: det.voteCount, tagline: det.tagline, status: det.status, releaseDate: det.releaseDate,
    countries: det.countries.join(',') || null, originalLanguage: det.originalLanguage,
    trailerKey: det.trailerKey, logoPath: logoRel(det.logoPath),
  };
  const dataSame = (Object.keys(data) as (keyof typeof data)[]).every((k) => row[k] === data[k]);
  const plan = planLinks(det);
  const linked = await linksMatch(db, titleId, plan);
  if (dataSame && linked) return titleOut(db, row);
  // pessoas e empresas novas nascem fora da transação (ver `ensureTags`); a corrida de dois refresh repete ou vira 409
  const ids = linked ? null : await ensureLinked(db, plan);
  return orConflict('Outro pedido mexeu no mesmo item; tente de novo', () => retryOnConflict(() => db.$transaction(async (tx) => {
    // o vínculo pode ter mudado durante a leitura do TMDB: relê dentro da transação e só grava se ainda for o mesmo
    const current = await tx.title.findUnique({ where: { id: titleId }, include: TITLE_INCLUDE });
    if (!current) throw new AppError('NOT_FOUND', 'Título não encontrado', 404);
    const before = await titleOut(tx, current);
    const where = { id: titleId, tmdbId: row.tmdbId, tmdbKind: row.tmdbKind };
    // updateMany (não count) trava a linha e enxerga um desvincular que fez commit no meio, também no REPEATABLE READ do MariaDB
    const { count } = await tx.title.updateMany({ where, data: dataSame ? { updatedAt: new Date() } : { ...data, updatedAt: new Date() } });
    if (count === 0) return before;
    if (ids) await replaceLinks(tx, titleId, plan, ids);
    if (dataSame) return before;
    const after = await titleOut(tx, await tx.title.findUniqueOrThrow({ where: { id: titleId }, include: TITLE_INCLUDE }));
    await recordActivity(tx, { actor, entity: 'title', entityId: titleId, action: 'update', before, after, summary: `Título "${after.name}" atualizado pelo TMDB` });
    return after;
  })));
}

export function tmdbRefreshRoutes(app: FastifyInstance, tmdb: TmdbClient): void {
  const typed = app.withTypeProvider<ZodTypeProvider>();
  const r = routes.refreshTitleTmdb;
  typed.post(r.path, { schema: { params: r.params, response: { 200: r.response } } }, async (req) =>
    refreshTitleTmdb(app.db, tmdb, req.params.id, requireActor(req), { fresh: true }));
}
