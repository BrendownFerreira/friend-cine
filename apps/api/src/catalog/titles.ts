import { routes, type EpisodeListItem } from '@friend-cine/shared';
import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import type { z } from 'zod';
import type { Prisma } from '../generated/mysql/client.js';
import { recordActivity } from '../activity.js';
import { actorOf } from '../auth/guard.js';
import { sessionLink } from '../mediaserver/gate.js';
import type { MediaLink } from '../mediaserver/links.js';
import { AppError } from '../errors.js';
import { isForeignKeyViolation, isUniqueViolation, isWriteConflict, orConflict } from './conflict.js';
import {
  collectionPaths, findOrCreateManualCollection, findOrCreateTmdbCollection, selfAndDescendants, setTitleCollections, similarExcludedTitleIds, type CollectionRef,
} from './collections.js';
import { setTitleCategories } from './categories.js';
import { genreWithDescendants, resolveGenres, setTitleGenres, type GenreInput } from './genres.js';
import { clearLinks, linksOfTitle } from './pessoas.js';
import { audioOfTitle, qualityByTitle } from './quality.js';
import { ensureTags, setTitleTags } from './tags.js';
import { refreshTitleTmdb } from './tmdb-refresh.js';
import { syncSeasons } from './tmdb-sync.js';
import type { TmdbClient } from '../tmdb/client.js';
import { playableMediaUrls, toEpisode, toSeason, toTitle, TITLE_INCLUDE, type Tx, type TitleRow } from './mappers.js';
import type { Actor } from '../actor.js';

const TMDB_PATH = /^\/([A-Za-z0-9_-]+\.(?:jpg|jpeg|png|webp))$/;
const OWN_URL = /^\/images\/(tmdb\/(?:w92|w154|w185|w342|w500|w780|w1280|original)\/[A-Za-z0-9_-]+\.(?:jpg|jpeg|png|webp))$/;

/** Minúsculas e sem acento: grava `name_fold`, e a busca e a ordem por nome usam essa coluna (igual no MariaDB e no SQLite). */
export const fold = (s: string): string => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

/** Entrada (caminho do TMDB ou nossa URL) → caminho relativo a DATA_DIR/images; a imagem é baixada sob demanda por /images. */
export function imageRel(input: string | null, size: 'w185' | 'w500' | 'w1280'): string | null {
  if (input === null) return null;
  const tmdb = TMDB_PATH.exec(input);
  if (tmdb) return `tmdb/${size}/${tmdb[1]}`;
  const own = OWN_URL.exec(input);
  if (own) return own[1]!;
  throw new AppError('VALIDATION', 'Caminho de imagem inválido', 400);
}

// só a fonte e a versão `original`: o que a lista e o detalhe mostram de cada vídeo
const ORIGINAL = {
  sources: { where: { role: 'original' }, select: { id: true, posterPath: true, previewPath: true }, take: 1 },
  versions: {
    where: { slot: 'original' },
    select: { state: true, source: { select: { audioTracks: { where: { enabled: 1 }, select: { state: true, renditionDir: true } } } } },
    take: 1,
  },
} satisfies Prisma.PlayableSelect;

type OriginalRow = { state: string; source: { audioTracks: { state: string; renditionDir: string | null }[] } | null };
/**
 * Estado da original para as listas: pronta com o áudio ligado ainda a caminho aparece como em preparo, porque o master só sai
 * com o áudio resolvido (a regra é a do `WATCHABLE_VERSION`, em media/service.ts).
 */
export function originalState(v: OriginalRow | undefined): string | null {
  if (!v) return null;
  const audio = v.source?.audioTracks ?? [];
  const waiting = !audio.some((a) => a.state === 'ready' && a.renditionDir !== null) && audio.some((a) => a.state === 'queued' || a.state === 'processing');
  return v.state === 'ready' && waiting ? 'processing' : v.state;
}
const BY_EPISODE = [{ episode: { season: { number: 'asc' } } }, { episode: { number: 'asc' } }, { id: 'asc' }] satisfies Prisma.PlayableOrderByWithRelationInput[];

/** 404 de categoria ou gênero por id: chame antes de criar tag ou gênero pelo nome, para o pedido que falha não deixar nada criado. */
export async function checkTitleRefs(tx: Tx, b: { categories?: number[]; genres?: GenreInput[] }): Promise<void> {
  const categories = [...new Set(b.categories ?? [])];
  if ((await tx.category.count({ where: { id: { in: categories } } })) !== categories.length) throw new AppError('NOT_FOUND', 'Categoria não encontrada', 404);
  const genres = [...new Set((b.genres ?? []).filter((g) => typeof g === 'number'))];
  if ((await tx.genre.count({ where: { id: { in: genres } } })) !== genres.length) throw new AppError('NOT_FOUND', 'Gênero não encontrado', 404);
}

type CollectionsInput = NonNullable<z.infer<typeof routes.createTitle.body>['collections']>;

/** 404 de coleção por id e imagem inválida da coleção do TMDB, antes de criar qualquer coisa. */
export async function checkCollectionRefs(tx: Tx, collections: CollectionsInput): Promise<void> {
  for (const ref of collections) {
    if ('id' in ref) {
      if (!(await tx.collection.findUnique({ where: { id: ref.id }, select: { id: true } }))) throw new AppError('NOT_FOUND', 'Coleção não encontrada', 404);
    } else if ('tmdbId' in ref) {
      imageRel(ref.posterPath, 'w500');
      imageRel(ref.backdropPath, 'w1280');
    }
  }
}

/**
 * Coleções do corpo → referências por id: as do TMDB e as criadas pelo nome nascem (ou são adotadas) aqui. Fora da transação do
 * título (ver `ensureTags`); `year` é o do título, para desempatar o nome de coleção do TMDB.
 */
export async function resolveCollectionRefs(db: Tx, collections: CollectionsInput, titleId: number, year: number | null | undefined): Promise<CollectionRef[]> {
  const refs: CollectionRef[] = [];
  for (const ref of collections) {
    if ('id' in ref) {
      refs.push(ref);
      continue;
    }
    if (!('tmdbId' in ref)) {
      // pelo nome: a de mesmo nome pt-BR, ou uma nova com a imagem do título
      refs.push({ id: await findOrCreateManualCollection(db, ref.name, ref.kind ?? 'franchise', titleId) });
      continue;
    }
    const { id } = await findOrCreateTmdbCollection(db, ref, year);
    // a sugestão do TMDB respeita a recusa; só a forma { id } (escolha explícita) repõe o título e apaga a recusa
    const refused = await db.collectionRefusal.findUnique({ where: { collectionId_titleId: { collectionId: id, titleId } }, select: { id: true } });
    if (!refused) refs.push({ id });
  }
  return refs;
}

/**
 * Insere um título novo (normaliza as imagens; caminho inválido → 400 e nada gravado); devolve o id. Gênero de nome novo
 * nasce aqui se faltar: chame `checkTitleRefs` e `resolveGenres(db, b.genres)` antes, fora da transação (ver `ensureTags`); o
 * mesmo vale para `ensureTags(db, b.tags)`. shortcut: coleção nova nasce dentro da transação, então dois pedidos que criam a mesma ao
 * mesmo tempo podem esbarrar na unicidade (o classify repete; o POST devolve erro); trocar por criação prévia se acontecer.
 */
export async function insertTitle(tx: Tx, b: z.infer<typeof routes.createTitle.body>): Promise<number> {
  const poster = imageRel(b.posterPath ?? null, 'w500');
  const backdrop = imageRel(b.backdropPath ?? null, 'w1280');
  const genreIds = await resolveGenres(tx, b.genres ?? []);
  const now = new Date();
  const { id } = await tx.title.create({
    data: {
      kind: b.kind, name: b.name, nameFold: fold(b.name), originalName: b.originalName ?? null,
      originalNameFold: b.originalName ? fold(b.originalName) : null, year: b.year ?? null, overview: b.overview ?? null,
      posterPath: poster, backdropPath: backdrop, tmdbId: b.tmdbId ?? null, tmdbKind: b.tmdbKind ?? null,
      runtime: b.runtime ?? null, ageRatingManual: b.ageRating ?? null, createdAt: now, updatedAt: now,
    },
    select: { id: true },
  });
  await setTitleGenres(tx, id, genreIds);
  await setTitleCategories(tx, id, b.categories ?? []);
  if (b.tags?.length) await setTitleTags(tx, id, await ensureTags(tx, b.tags));
  if (b.collections?.length) {
    await checkCollectionRefs(tx, b.collections);
    await setTitleCollections(tx, id, await resolveCollectionRefs(tx, b.collections, id, b.year));
  }
  return id;
}

// primeiro playable do título (filme, ou episódio de menor temporada/número) que tem fonte original
const mediaOfTitle = async (tx: Tx, titleId: number, link: MediaLink | null) => {
  const first = await tx.playable.findFirst({
    where: { titleId, sources: { some: { role: 'original' } } }, orderBy: BY_EPISODE, select: ORIGINAL,
  });
  return playableMediaUrls(first?.sources[0], link);
};

/** O título da atividade e das respostas de escrita: sem link assinado (o token iria para o histórico), o pôster de reserva sai nulo. */
export const titleOut = async (tx: Tx, row: TitleRow) => toTitle(row, (await mediaOfTitle(tx, row.id, null)).posterUrl);

/** Itens de lista (pôster de reserva, prévia do vídeo e melhor qualidade): o mesmo na lista do catálogo e na coleção. A qualidade sai de uma consulta só para todos. */
export const toListItems = async (tx: Tx, rows: TitleRow[], link: MediaLink | null) => {
  const [quality, media] = await Promise.all([qualityByTitle(tx, rows.map((r) => r.id)), Promise.all(rows.map((r) => mediaOfTitle(tx, r.id, link)))]);
  return rows.map((row, i) => ({ ...toTitle(row, media[i]!.posterUrl), previewUrl: media[i]!.previewUrl, quality: quality.get(row.id) ?? null }));
};

const group = (kind: string) => (kind === 'movie' || kind === 'other' ? 'single' : 'episodic');

export function titleRoutes(app: FastifyInstance, tmdb: TmdbClient) {
  const { db } = app;
  const typed = app.withTypeProvider<ZodTypeProvider>();

  const getTitleRow = (tx: Tx, id: number) => tx.title.findUnique({ where: { id }, include: TITLE_INCLUDE });
  const mustTitle = async (tx: Tx, id: number) => {
    const row = await getTitleRow(tx, id);
    if (!row) throw new AppError('NOT_FOUND', 'Título não encontrado', 404);
    return row;
  };

  // título novo ou ligado a outro do TMDB: traz faixa, nota e o resto sem a resposta esperar (o editor já pediu os detalhes, então sai do cache); série também traz temporadas e episódios
  const refreshInBackground = (req: { log: FastifyInstance['log'] }, t: { id: number; kind: string; tmdbKind: string | null }, actor: Actor) => {
    if (!tmdb.available) return;
    const titleId = t.id;
    void refreshTitleTmdb(db, tmdb, titleId, actor, { fresh: false }).catch((err) => req.log.warn({ err, titleId }, 'Atualização com o TMDB falhou depois de salvar o título'));
    if (t.kind === 'series' && t.tmdbKind === 'tv')
      void syncSeasons(db, tmdb, titleId, actor).catch((err) => req.log.warn({ err, titleId }, 'Sincronização com o TMDB falhou depois de salvar o título'));
  };

  typed.get(routes.listTitles.path, {
    schema: { querystring: routes.listTitles.query, response: { 200: routes.listTitles.response } },
  }, async (req) => {
    const { page, pageSize, kind, category, genre, tag, collection, person, q, year, sort } = req.query;
    const where: Prisma.TitleWhereInput = { kind, year };
    if (category) where.categories = { some: { category: { slug: category } } };
    // gênero e tag por id (o nome muda com o idioma); gênero e coleção trazem os descendentes
    if (genre) where.genres = { some: { genreId: { in: await genreWithDescendants(db, genre) } } };
    if (tag) where.tags = { some: { tagId: tag } };
    // qualquer crédito: elenco, direção ou criação
    if (person) where.credits = { some: { personId: person } };
    // a coleção e as descendentes; o `some` não repete o título que está em mais de uma
    if (collection) where.collectionItems = { some: { collectionId: { in: [...await selfAndDescendants(db, collection)] } } };
    if (q) {
      // o `contains` do Prisma não escapa % nem _ ; LIKE cru com ESCAPE '!' (vale nos dois bancos) sobre o texto sem acento nem caixa
      const like = `%${fold(q).replace(/[!%_]/g, '!$&')}%`;
      // shortcut: lista de ids em IN (...); com dezenas de milhares de títulos passa do limite de parâmetros, trocar por subconsulta
      const found = await db.$queryRaw<{ id: number }[]>`
        SELECT id FROM titles WHERE name_fold LIKE ${like} ESCAPE '!' OR original_name_fold LIKE ${like} ESCAPE '!'`;
      where.id = { in: found.map((r) => r.id) };
    }
    const orderBy = {
      name: [{ nameFold: 'asc' }, { id: 'asc' }],
      // DESC põe NULL por último nos dois bancos (NULL é o menor valor)
      year: [{ year: 'desc' }, { id: 'asc' }],
      createdAt: [{ createdAt: 'desc' }, { id: 'desc' }],
    } satisfies Record<typeof sort, Prisma.TitleOrderByWithRelationInput[]>;
    const [total, rows] = await Promise.all([
      db.title.count({ where }),
      db.title.findMany({ where, orderBy: orderBy[sort], take: pageSize, skip: (page - 1) * pageSize, include: TITLE_INCLUDE }),
    ]);
    return {
      items: await toListItems(db, rows, sessionLink(req)),
      total,
    };
  });

  typed.get(routes.getSimilar.path, {
    schema: { params: routes.getSimilar.params, response: { 200: routes.getSimilar.response } },
  }, async (req) => {
    const src = await mustTitle(db, req.params.id);
    const excluded = await similarExcludedTitleIds(db, src.id);
    const srcCats = new Set(src.categories.map((c) => c.category.id));
    const srcTags = new Set(src.tags.map((t) => t.tag.id));
    const srcGenres = new Set(src.genres.map((g) => g.genre.id));
    // shortcut: conta em memória sobre o catálogo inteiro, trocar por SQL agregado se passar de alguns milhares de títulos
    const all = await db.title.findMany({ where: { id: { not: src.id } }, include: TITLE_INCLUDE });
    const scored = all
      .filter((r) => !excluded.has(r.id))
      .map((r) => ({
        r,
        points: 2 * r.tags.filter((t) => srcTags.has(t.tag.id)).length + r.genres.filter((g) => srcGenres.has(g.genre.id)).length
          + r.categories.filter((c) => srcCats.has(c.category.id)).length,
        dist: src.year == null || r.year == null ? Infinity : Math.abs(r.year - src.year),
      }));
    const hits = scored.filter((s) => s.points > 0)
      .sort((a, b) => b.points - a.points || a.dist - b.dist || a.r.nameFold.localeCompare(b.r.nameFold) || a.r.id - b.r.id);
    const picked = hits.length > 0 ? hits
      : scored.filter((s) => s.r.kind === src.kind)
        .sort((a, b) => b.r.createdAt.getTime() - a.r.createdAt.getTime() || b.r.id - a.r.id);
    return { items: await toListItems(db, picked.slice(0, 12).map((s) => s.r), sessionLink(req)) };
  });

  typed.get(routes.getTitle.path, {
    schema: { params: routes.getTitle.params, response: { 200: routes.getTitle.response } },
  }, async (req) => {
    const row = await mustTitle(db, req.params.id);
    const playables = await db.playable.findMany({
      where: { titleId: row.id }, orderBy: BY_EPISODE, select: { id: true, episodeId: true, ...ORIGINAL },
    });
    // o primeiro com fonte original dá o pôster de reserva do título (mesma ordem de mediaOfTitle)
    const first = playables.find((p) => p.sources.length > 0);
    const link = sessionLink(req);
    const title = toTitle(row, playableMediaUrls(first?.sources[0], link).posterUrl);
    const [quality, audio, links] = await Promise.all([qualityByTitle(db, [row.id]), audioOfTitle(db, row.id, row.originalLanguage), linksOfTitle(db, row.id)]);
    return {
      ...title,
      quality: quality.get(row.id) ?? null,
      audio,
      ...links,
      playables: playables.map((p) => ({
        id: p.id, episodeId: p.episodeId, originalSourceId: p.sources[0]?.id ?? null,
        originalState: originalState(p.versions[0]) as never, ...playableMediaUrls(p.sources[0], link),
      })),
      collectionPaths: await collectionPaths(db, row.id),
    };
  });

  typed.post(routes.createTitle.path, {
    config: { permission: 'catalog.write' },
    schema: { body: routes.createTitle.body, response: { 200: routes.createTitle.response } },
  }, async (req) => {
    const actor = actorOf(req);
    const b = req.body;
    // gêneros novos nascem fora da transação (ver ensureTags), depois do 404 dos ids
    await checkTitleRefs(db, b);
    if (b.genres) await resolveGenres(db, b.genres);
    if (b.tags) await ensureTags(db, b.tags);
    const out = await db.$transaction(async (tx) => {
      const id = await insertTitle(tx, b);
      const out = await titleOut(tx, (await getTitleRow(tx, id))!);
      await recordActivity(tx, {
        actor, entity: 'title', entityId: id, action: 'create', before: null, after: out,
        summary: `Título "${out.name}" criado`,
      });
      return out;
    });
    if (out.tmdbId !== null) refreshInBackground(req, out, actor);
    return out;
  });

  typed.patch(routes.updateTitle.path, {
    config: { permission: 'catalog.write' },
    schema: { params: routes.updateTitle.params, body: routes.updateTitle.body, response: { 200: routes.updateTitle.response } },
  }, async (req) => {
    const actor = actorOf(req);
    const b = req.body;
    // fora da transação: imagem inválida → 400 antes de abrir (e undefined = não mexe)
    const posterPath = b.posterPath === undefined ? undefined : imageRel(b.posterPath, 'w500');
    const backdropPath = b.backdropPath === undefined ? undefined : imageRel(b.backdropPath, 'w1280');
    // 404 do título e das coleções antes de criar qualquer coisa: pedido que falha não deixa tag órfã nem cria ou adota coleção
    const row0 = b.tags || b.genres || b.collections ? await mustTitle(db, req.params.id) : undefined;
    await checkTitleRefs(db, b);
    if (b.collections) await checkCollectionRefs(db, b.collections);
    // coleções do TMDB e as criadas pelo nome nascem (ou são adotadas) fora da transação, pelo mesmo motivo das tags
    const collectionRefs = b.collections ? await resolveCollectionRefs(db, b.collections, row0!.id, b.year === undefined ? row0!.year : b.year) : undefined;
    let linked = false;
    const write = async () => {
      // tags e gêneros novos nascem fora da transação (ver ensureTags)
      const tagIds = b.tags ? await ensureTags(db, b.tags) : undefined;
      const genreIds = b.genres ? await resolveGenres(db, b.genres) : undefined;
      return db.$transaction(async (tx) => {
        const row = await mustTitle(tx, req.params.id);
        if (b.kind !== undefined && group(b.kind) !== group(row.kind)) {
          const has = (await tx.playable.findFirst({ where: { titleId: row.id }, select: { id: true } }))
            ?? (await tx.season.findFirst({ where: { titleId: row.id }, select: { id: true } }));
          if (has) throw new AppError('CONFLICT', 'Não é possível trocar entre filme/outro e série com vídeos ou temporadas', 409);
        }
        const before = await titleOut(tx, row);
        linked = b.tmdbId != null && (b.tmdbId !== row.tmdbId || (b.tmdbKind !== undefined && b.tmdbKind !== row.tmdbKind));
        // sem vínculo, ou com outro, os dados automáticos do TMDB anterior não valem (o refresh em segundo plano repõe os novos); a faixa manual fica
        const reset = b.tmdbId === null || linked;
        const unlink = reset ? { ageRating: null, ageRatingSource: null, voteAverage: null, voteCount: null, tagline: null, status: null, releaseDate: null, countries: null, originalLanguage: null, trailerKey: null, logoPath: null } : {};
        if (reset) await clearLinks(tx, row.id);
        await tx.title.update({
          where: { id: row.id },
          data: {
            ...unlink, kind: b.kind, name: b.name, year: b.year, overview: b.overview, tmdbId: b.tmdbId, tmdbKind: b.tmdbKind,
            runtime: b.runtime, originalName: b.originalName, posterPath, backdropPath, ageRatingManual: b.ageRating, updatedAt: new Date(),
            nameFold: b.name === undefined ? undefined : fold(b.name),
            originalNameFold: b.originalName === undefined ? undefined : b.originalName === null ? null : fold(b.originalName),
          },
        });
        if (genreIds) await setTitleGenres(tx, row.id, genreIds);
        if (b.categories) await setTitleCategories(tx, row.id, b.categories);
        if (tagIds) await setTitleTags(tx, row.id, tagIds);
        if (collectionRefs) await setTitleCollections(tx, row.id, collectionRefs);
        const after = await titleOut(tx, (await getTitleRow(tx, row.id))!);
        await recordActivity(tx, {
          actor, entity: 'title', entityId: row.id, action: 'update', before, after,
          summary: `Título "${after.name}" atualizado`,
        });
        return after;
      });
    };
    // corrida no MariaDB (único da tag ou da palavra-chave, tag apagada por outra transação, deadlock): a transação voltou inteira, repete
    for (let attempt = 1; ; attempt++) {
      try {
        const out = await write();
        if (linked) refreshInBackground(req, out, actor);
        return out;
      } catch (err) {
        if (!(isUniqueViolation(err) || isForeignKeyViolation(err) || isWriteConflict(err))) throw err;
        if (attempt >= 3) throw new AppError('CONFLICT', 'Outro pedido mexeu no mesmo item; tente de novo', 409);
      }
    }
  });

  typed.get(routes.listSeasons.path, {
    schema: { params: routes.listSeasons.params, querystring: routes.listSeasons.query, response: { 200: routes.listSeasons.response } },
  }, async (req) => {
    await mustTitle(db, req.params.id);
    const { page, pageSize } = req.query;
    const where = { titleId: req.params.id };
    const [total, rows] = await Promise.all([
      db.season.count({ where }),
      db.season.findMany({ where, orderBy: { number: 'asc' }, take: pageSize, skip: (page - 1) * pageSize }),
    ]);
    // episódios com arquivo (playable com fonte original, a mesma regra do `existing` da Entrada e do 409 do classify): uma consulta agrupada para a página toda
    const withFile = await db.episode.groupBy({
      by: ['seasonId'], where: { seasonId: { in: rows.map((s) => s.id) }, playables: { some: { sources: { some: { role: 'original' } } } } }, _count: { _all: true },
    });
    const counts = new Map(withFile.map((g) => [g.seasonId, g._count._all]));
    return { items: rows.map((s) => ({ ...toSeason(s), episodesWithFile: counts.get(s.id) ?? 0 })), total };
  });

  typed.get(routes.listEpisodes.path, {
    schema: { params: routes.listEpisodes.params, querystring: routes.listEpisodes.query, response: { 200: routes.listEpisodes.response } },
  }, async (req) => {
    const { id } = req.params;
    if (!(await db.season.findUnique({ where: { id }, select: { id: true } }))) throw new AppError('NOT_FOUND', 'Temporada não encontrada', 404);
    const { page, pageSize } = req.query;
    const where = { seasonId: id };
    const [total, rows] = await Promise.all([
      db.episode.count({ where }),
      db.episode.findMany({
        where, orderBy: { number: 'asc' }, take: pageSize, skip: (page - 1) * pageSize,
        include: { playables: { select: { id: true, ...ORIGINAL }, take: 1 } },
      }),
    ]);
    const link = sessionLink(req);
    return {
      items: rows.map(({ playables, ...e }): EpisodeListItem => {
        const p = playables[0];
        return {
          ...toEpisode(e), playableId: p?.id ?? null, state: originalState(p?.versions[0]) as EpisodeListItem['state'],
          ...playableMediaUrls(p?.sources[0], link),
        };
      }),
      total,
    };
  });

  typed.patch(routes.updateEpisode.path, {
    config: { permission: 'catalog.write' },
    schema: { params: routes.updateEpisode.params, body: routes.updateEpisode.body, response: { 200: routes.updateEpisode.response } },
  }, async (req) => {
    const actor = actorOf(req);
    const { name, overview, number } = req.body;
    return orConflict('Já existe um episódio com esse número na temporada', () => db.$transaction(async (tx) => {
      const row = await tx.episode.findUnique({ where: { id: req.params.id } });
      if (!row) throw new AppError('NOT_FOUND', 'Episódio não encontrado', 404);
      const after = toEpisode(await tx.episode.update({ where: { id: row.id }, data: { name, overview, number, updatedAt: new Date() } }));
      await recordActivity(tx, {
        actor, entity: 'episode', entityId: row.id, action: 'update', before: toEpisode(row), after,
        summary: `Episódio ${after.number}${after.name ? ` "${after.name}"` : ''} atualizado`,
      });
      return after;
    }));
  });
}
