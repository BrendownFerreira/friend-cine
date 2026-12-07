import { routes } from '@friend-cine/shared';
import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { recordActivity } from '../activity.js';
import { requireActor } from '../actor.js';
import { AppError } from '../errors.js';
import { TITLE_NAME_MAX } from '@friend-cine/shared';
import { isUniqueViolation, orConflict } from './conflict.js';
import type { TmdbClient } from '../tmdb/client.js';
import { toCollection, TITLE_INCLUDE, type Tx } from './mappers.js';
import { fold, imageRel, toListItem } from './titles.js';

export interface TmdbCollectionRef { tmdbId: number; name: string; posterPath: string | null; backdropPath: string | null }

const DUPLICATE = 'Já existe uma coleção com esse nome';
/** Nome com sufixo que cabe no limite: encurta o nome, não o sufixo. */
const withSuffix = (name: string, suffix: string) => `${name.slice(0, TITLE_NAME_MAX - suffix.length).trimEnd()}${suffix}`;

/** Nome da coleção do TMDB sem o sufixo "Coleção"/"Collection". */
export const collectionName = (tmdbName: string): string => tmdbName.replace(/(?::| -)? (?:Coleção|Collection)\s*$/i, '').trim();

/** Renumera de 0 a n-1 pela ordem atual (posição, depois id). */
async function renumber(tx: Tx, collectionId: number): Promise<void> {
  const items = await tx.collectionItem.findMany({ where: { collectionId }, orderBy: [{ position: 'asc' }, { id: 'asc' }], select: { id: true, position: true } });
  for (const [i, it] of items.entries()) if (it.position !== i) await tx.collectionItem.update({ where: { id: it.id }, data: { position: i } });
}

/**
 * Cria a coleção do TMDB, ou acha a que já existe: pelo id do TMDB; senão uma manual de mesmo nome (que ganha o id);
 * senão cria, e se o nome já é de outra coleção do TMDB o nome leva o ano do título que a trouxe.
 * Com o cliente fora de transação (ver ensureTags): o perdedor de uma corrida pelo único enxerga a linha do vencedor.
 */
export async function findOrCreateTmdbCollection(tx: Tx, ref: TmdbCollectionRef, firstYear?: number | null): Promise<{ id: number; created: boolean }> {
  const byTmdb = () => tx.collection.findUnique({ where: { tmdbCollectionId: ref.tmdbId }, select: { id: true } });
  const known = await byTmdb();
  if (known) return { id: known.id, created: false };
  const posterPath = imageRel(ref.posterPath, 'w500');
  const backdropPath = imageRel(ref.backdropPath, 'w1280');
  let name = collectionName(ref.name);
  const base = name;
  const same = await tx.collection.findUnique({ where: { nameFold: fold(name) } });
  if (same && same.tmdbCollectionId === null) {
    try {
      await tx.collection.update({
        where: { id: same.id },
        data: { tmdbCollectionId: ref.tmdbId, posterPath: same.posterPath ?? posterPath, backdropPath: same.backdropPath ?? backdropPath, updatedAt: new Date() },
      });
      return { id: same.id, created: false };
    } catch (err) {
      if (!isUniqueViolation(err)) throw err;
      const again = await byTmdb();
      if (!again) throw err;
      return { id: again.id, created: false };
    }
  }
  if (same) {
    // nome tomado por outra coleção do TMDB: tenta com o ano e depois com o id; esgotado, 409
    const candidates = [...(firstYear ? [withSuffix(base, ` (${firstYear})`)] : []), withSuffix(base, ` (TMDB ${ref.tmdbId})`)];
    let free: string | undefined;
    for (const c of candidates) {
      if (!(await tx.collection.findUnique({ where: { nameFold: fold(c) }, select: { id: true } }))) { free = c; break; }
    }
    if (!free) throw new AppError('CONFLICT', DUPLICATE, 409);
    name = free;
  }
  const now = new Date();
  try {
    const { id } = await tx.collection.create({
      data: { name, nameFold: fold(name), tmdbCollectionId: ref.tmdbId, posterPath, backdropPath, createdAt: now, updatedAt: now }, select: { id: true },
    });
    return { id, created: true };
  } catch (err) {
    if (!isUniqueViolation(err)) throw err;
    const again = await byTmdb();
    if (!again) throw new AppError('CONFLICT', DUPLICATE, 409); // o nome foi tomado no meio do caminho
    return { id: again.id, created: false };
  }
}

/** Põe o título na coleção pela ordem do ano (sem ano, no fim); `false` se já estava. Apaga a recusa do par. */
export async function addToCollection(tx: Tx, collectionId: number, titleId: number): Promise<boolean> {
  if (await tx.collectionItem.findUnique({ where: { collectionId_titleId: { collectionId, titleId } }, select: { id: true } })) return false;
  const year = (await tx.title.findUnique({ where: { id: titleId }, select: { year: true } }))?.year ?? null;
  const items = await tx.collectionItem.findMany({ where: { collectionId }, select: { title: { select: { year: true } } } });
  const position = year === null ? items.length : items.filter((i) => i.title.year !== null && i.title.year <= year).length;
  await tx.collectionItem.updateMany({ where: { collectionId, position: { gte: position } }, data: { position: { increment: 1 } } });
  let added = true;
  try {
    await tx.collectionItem.create({ data: { collectionId, titleId, position } });
  } catch (err) {
    if (!isUniqueViolation(err)) throw err;
    added = false; // outro pedido pôs o título primeiro
  }
  await renumber(tx, collectionId);
  if (!added) return false;
  await tx.collectionRefusal.deleteMany({ where: { collectionId, titleId } });
  return true;
}

/** Troca as coleções do título pelas dadas (ids): quem sai é apagado (e, se vem do TMDB, vira recusa); quem fica mantém a posição. */
export async function setTitleCollections(tx: Tx, titleId: number, collectionIds: number[]): Promise<void> {
  const want = [...new Set(collectionIds)];
  const current = await tx.collectionItem.findMany({ where: { titleId }, select: { collectionId: true, collection: { select: { tmdbCollectionId: true } } } });
  for (const cur of current.filter((c) => !want.includes(c.collectionId))) {
    const { collectionId } = cur;
    await tx.collectionItem.deleteMany({ where: { collectionId, titleId } });
    if (cur.collection.tmdbCollectionId !== null) {
      await tx.collectionRefusal.upsert({ where: { collectionId_titleId: { collectionId, titleId } }, create: { collectionId, titleId }, update: {} });
    }
    await renumber(tx, collectionId);
  }
  const has = new Set(current.map((c) => c.collectionId));
  for (const id of want.filter((id) => !has.has(id))) await addToCollection(tx, id, titleId);
}

export function collectionRoutes(app: FastifyInstance, opts: { tmdb: TmdbClient; intervalMs?: number }) {
  const { db } = app;
  const typed = app.withTypeProvider<ZodTypeProvider>();

  const mustCollection = async (tx: Tx, id: number) => {
    const row = await tx.collection.findUnique({ where: { id } });
    if (!row) throw new AppError('NOT_FOUND', 'Coleção não encontrada', 404);
    return row;
  };
  const out = async (tx: Tx, row: NonNullable<Awaited<ReturnType<typeof tx.collection.findUnique>>>) =>
    toCollection(row, await tx.collectionItem.count({ where: { collectionId: row.id } }));

  typed.get(routes.listCollections.path, {
    schema: { querystring: routes.listCollections.query, response: { 200: routes.listCollections.response } },
  }, async (req) => {
    const { page, pageSize, q } = req.query;
    let where = {};
    if (q) {
      // LIKE cru com ESCAPE, como em listTitles: o `contains` do Prisma não escapa % nem _
      const like = `%${fold(q).replace(/[!%_]/g, '!$&')}%`;
      const found = await db.$queryRaw<{ id: number }[]>`SELECT id FROM collections WHERE name_fold LIKE ${like} ESCAPE '!'`;
      where = { id: { in: found.map((r) => r.id) } };
    }
    const [total, rows] = await Promise.all([
      db.collection.count({ where }),
      db.collection.findMany({
        where, orderBy: [{ nameFold: 'asc' }, { id: 'asc' }], take: pageSize, skip: (page - 1) * pageSize, include: { _count: { select: { items: true } } },
      }),
    ]);
    return { items: rows.map(({ _count, ...r }) => toCollection(r, _count.items)), total };
  });

  typed.post(routes.fillCollectionsFromTmdb.path, {
    schema: { response: { 200: routes.fillCollectionsFromTmdb.response } },
  }, async (req) => {
    const actor = requireActor(req);
    const wait = opts.intervalMs ?? 300;
    const perCollection = new Map<number, { id: number; name: string; added: number }>();
    let added = 0;
    const titles = await db.title.findMany({
      where: { tmdbKind: 'movie', tmdbId: { not: null } }, orderBy: { id: 'asc' }, select: { id: true, year: true, tmdbId: true },
    });
    const record = () => added === 0 ? Promise.resolve() : recordActivity(db, {
      actor, entity: 'collection', entityId: null, action: 'update', before: null, after: { added },
      summary: `Preenchimento de coleções pelo TMDB: ${added} títulos`,
    });
    try {
      for (const [i, t] of titles.entries()) {
        // shortcut: espera também em acerto de cache do cliente; trocar por um sinal do cliente se a lista pesar
        if (i > 0 && wait > 0) await new Promise((r) => setTimeout(r, wait));
        let details;
        try {
          details = await opts.tmdb.details('movie', t.tmdbId!);
        } catch (err) {
          if (err instanceof AppError && err.status === 404) continue; // sumiu do TMDB: segue para o próximo
          throw err;
        }
        if (!details.collection) continue;
        const { id } = await findOrCreateTmdbCollection(db, details.collection, t.year);
        if (await db.collectionRefusal.findUnique({ where: { collectionId_titleId: { collectionId: id, titleId: t.id } }, select: { id: true } })) continue;
        if (!(await db.$transaction((tx) => addToCollection(tx, id, t.id)))) continue;
        added++;
        const entry = perCollection.get(id) ?? { id, name: (await db.collection.findUnique({ where: { id }, select: { name: true } }))!.name, added: 0 };
        entry.added++;
        perCollection.set(id, entry);
      }
    } catch (err) {
      await record(); // o que já entrou fica gravado, então fica registrado também
      throw err;
    }
    await record();
    return { added, collections: [...perCollection.values()] };
  });

  typed.get(routes.getCollection.path, {
    schema: { params: routes.getCollection.params, response: { 200: routes.getCollection.response } },
  }, async (req) => {
    const row = await mustCollection(db, req.params.id);
    const items = await db.collectionItem.findMany({
      where: { collectionId: row.id }, orderBy: [{ position: 'asc' }, { id: 'asc' }], select: { title: { include: TITLE_INCLUDE } },
    });
    return { ...toCollection(row, items.length), titles: await Promise.all(items.map((i) => toListItem(db, i.title))) };
  });

  typed.post(routes.createCollection.path, {
    schema: { body: routes.createCollection.body, response: { 200: routes.createCollection.response } },
  }, async (req) => {
    const actor = requireActor(req);
    const b = req.body;
    let id: number;
    if (b.tmdbCollectionId !== undefined) {
      const r = await findOrCreateTmdbCollection(db, {
        tmdbId: b.tmdbCollectionId, name: b.name, posterPath: b.posterPath ?? null, backdropPath: b.backdropPath ?? null,
      });
      if (!r.created) return out(db, await mustCollection(db, r.id));
      id = r.id;
    } else {
      const posterPath = imageRel(b.posterPath ?? null, 'w500');
      const backdropPath = imageRel(b.backdropPath ?? null, 'w1280');
      const now = new Date();
      id = (await orConflict(DUPLICATE, () => db.collection.create({
        data: { name: b.name, nameFold: fold(b.name), posterPath, backdropPath, createdAt: now, updatedAt: now }, select: { id: true },
      }))).id;
    }
    return db.$transaction(async (tx) => {
      const after = await out(tx, await mustCollection(tx, id));
      await recordActivity(tx, {
        actor, entity: 'collection', entityId: id, action: 'create', before: null, after, summary: `Coleção "${after.name}" criada`,
      });
      return after;
    });
  });

  typed.patch(routes.updateCollection.path, {
    schema: { params: routes.updateCollection.params, body: routes.updateCollection.body, response: { 200: routes.updateCollection.response } },
  }, async (req) => {
    const actor = requireActor(req);
    const { name, order } = req.body;
    return orConflict(DUPLICATE, () => db.$transaction(async (tx) => {
      const row = await mustCollection(tx, req.params.id);
      const before = await out(tx, row);
      if (order) {
        const items = await tx.collectionItem.findMany({ where: { collectionId: row.id }, select: { titleId: true } });
        const ids = new Set(items.map((i) => i.titleId));
        if (order.length !== ids.size || !order.every((id) => ids.has(id)) || new Set(order).size !== order.length) {
          throw new AppError('VALIDATION', 'A ordem deve conter exatamente os títulos da coleção', 400);
        }
        for (const [position, titleId] of order.entries()) {
          await tx.collectionItem.update({ where: { collectionId_titleId: { collectionId: row.id, titleId } }, data: { position } });
        }
      }
      const updated = await tx.collection.update({
        where: { id: row.id }, data: { name, nameFold: name === undefined ? undefined : fold(name), updatedAt: new Date() },
      });
      const after = await out(tx, updated);
      await recordActivity(tx, {
        actor, entity: 'collection', entityId: row.id, action: 'update', before, after, summary: `Coleção "${after.name}" atualizada`,
      });
      return after;
    }));
  });

  typed.delete(routes.deleteCollection.path, {
    schema: { params: routes.deleteCollection.params, response: { 200: routes.deleteCollection.response } },
  }, async (req) => {
    const actor = requireActor(req);
    return db.$transaction(async (tx) => {
      const before = await out(tx, await mustCollection(tx, req.params.id));
      await tx.collection.delete({ where: { id: before.id } });
      await recordActivity(tx, {
        actor, entity: 'collection', entityId: before.id, action: 'delete', before, after: null, summary: `Coleção "${before.name}" apagada`,
      });
      return { ok: true as const };
    });
  });
}
