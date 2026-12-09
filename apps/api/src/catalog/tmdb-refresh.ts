import { GENRE_MAX, routes } from '@friend-cine/shared';
import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { recordActivity } from '../activity.js';
import { actorOf } from '../auth/guard.js';
import type { Db } from '../db/index.js';
import { AppError } from '../errors.js';
import type { TmdbClient } from '../tmdb/client.js';
import { setTitleCollections } from './collections.js';
import { orConflict, retryOnConflict } from './conflict.js';
import { TITLE_INCLUDE } from './mappers.js';
import { ensureLinked, linksMatch, planLinks, replaceLinks } from './pessoas.js';
import { ensureTags, setTitleTags } from './tags.js';
import { fold, imageRel, resolveCollectionRefs, titleOut } from './titles.js';
import type { Actor } from '../actor.js';

// o caminho do TMDB vira relativo como o pôster; fora do padrão vira "sem imagem" em vez de derrubar o refresh
const relOrNull = (path: string | null, size: 'w500' | 'w1280'): string | null => {
  try {
    return imageRel(path, size);
  } catch {
    return null;
  }
};
const logoRel = (path: string | null) => relOrNull(path, 'w500');

/**
 * Preenche o que está vazio no título com o que o editor traria do TMDB: sinopse, nome original, fundo, duração, tags (as
 * palavras-chave) e a coleção do filme. Nunca sobrescreve o que já tem valor (vale o que a pessoa escreveu), e uma coleção
 * que o título recusou não volta. Título sem vínculo com o TMDB não é tocado; sem nada vazio, nem consulta o TMDB.
 */
export async function completeTitleFromTmdb(db: Db, tmdb: TmdbClient, titleId: number, actor: Actor): Promise<void> {
  type Row = NonNullable<Awaited<ReturnType<typeof read>>>;
  const read = () => db.title.findUnique({ where: { id: titleId }, include: TITLE_INCLUDE });
  const empties = (r: Row) => ({
    overview: !r.overview, originalName: !r.originalName, backdrop: !r.backdropPath, runtime: r.runtime === null,
    tags: r.tags.length === 0, collection: r.collectionItems.length === 0,
  });
  const row = await read();
  if (!row || row.tmdbId === null || (row.tmdbKind !== 'movie' && row.tmdbKind !== 'tv')) return;
  if (!Object.values(empties(row)).some(Boolean)) return;
  const det = await tmdb.details(row.tmdbKind, row.tmdbId, { fresh: false });
  // tags e coleção nascem fora da transação (ver `ensureTags`)
  const tagIds = empties(row).tags && det.keywords.length
    ? await ensureTags(db, det.keywords.filter((k) => k.name.length <= GENRE_MAX).map((k) => ({ tmdbKeywordId: k.tmdbId, name: k.name })))
    : [];
  const collectionRefs = empties(row).collection && det.collection ? await resolveCollectionRefs(db, [det.collection], titleId, row.year) : [];
  await orConflict('Outro pedido mexeu no mesmo item; tente de novo', () => retryOnConflict(() => db.$transaction(async (tx) => {
    // a pessoa pode ter editado durante a leitura do TMDB: relê e só preenche o que continua vazio
    const current = await tx.title.findUnique({ where: { id: titleId }, include: TITLE_INCLUDE });
    if (!current || current.tmdbId !== row.tmdbId || current.tmdbKind !== row.tmdbKind) return;
    const e = empties(current);
    const data = {
      ...(e.overview && det.overview ? { overview: det.overview } : {}),
      ...(e.originalName && det.originalName ? { originalName: det.originalName, originalNameFold: fold(det.originalName) } : {}),
      ...(e.backdrop && relOrNull(det.backdropPath, 'w1280') ? { backdropPath: relOrNull(det.backdropPath, 'w1280') } : {}),
      ...(e.runtime && det.runtime !== null ? { runtime: det.runtime } : {}),
    };
    const setTags = e.tags && tagIds.length > 0;
    const setCollections = e.collection && collectionRefs.length > 0;
    if (!Object.keys(data).length && !setTags && !setCollections) return;
    const before = await titleOut(tx, current);
    await tx.title.update({ where: { id: titleId }, data: { ...data, updatedAt: new Date() } });
    if (setTags) await setTitleTags(tx, titleId, tagIds);
    if (setCollections) await setTitleCollections(tx, titleId, collectionRefs);
    const after = await titleOut(tx, await tx.title.findUniqueOrThrow({ where: { id: titleId }, include: TITLE_INCLUDE }));
    await recordActivity(tx, { actor, entity: 'title', entityId: titleId, action: 'update', before, after, summary: `Título "${after.name}" completado pelo TMDB` });
  })));
}

/**
 * Relê o título no TMDB e grava só o que é de lá: faixa automática, nota, frase, situação, estreia, países e idioma original, mais
 * elenco, direção, criação e empresas, trailer e logo. Nome, sinopse, imagens, gêneros e a faixa manual não são tocados. Sem mudança, não grava; a
 * atividade só é registrada quando mudou algum campo do título (créditos e empresas não entram no antes e depois).
 */
export async function refreshTitleTmdb(db: Db, tmdb: TmdbClient, titleId: number, actor: Actor, o: { fresh: boolean }) {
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
  typed.post(r.path, { config: { permission: 'catalog.write' }, schema: { params: r.params, response: { 200: r.response } } }, async (req) =>
    refreshTitleTmdb(app.db, tmdb, req.params.id, actorOf(req), { fresh: true }));
}
