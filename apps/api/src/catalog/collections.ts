import { routes, type CollectionDetail, type CollectionRole } from '@friend-cine/shared';
import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { recordActivity } from '../activity.js';
import { requireActor } from '../actor.js';
import { AppError } from '../errors.js';
import { TITLE_NAME_MAX } from '@friend-cine/shared';
import type { Prisma } from '../generated/mysql/client.js';
import { isUniqueViolation, orConflict } from './conflict.js';
import type { TmdbClient } from '../tmdb/client.js';
import { pickName } from './labels.js';
import { NAMES, toCollection, TITLE_INCLUDE, type Tx } from './mappers.js';
import { fold, imageRel, toListItem } from './titles.js';

export interface TmdbCollectionRef { tmdbId: number; name: string; posterPath: string | null; backdropPath: string | null }

const DUPLICATE = 'Já existe uma coleção com esse nome';
/** Nome com sufixo que cabe no limite: encurta o nome, não o sufixo. */
const withSuffix = (name: string, suffix: string) => `${name.slice(0, TITLE_NAME_MAX - suffix.length).trimEnd()}${suffix}`;

/** Nome da coleção do TMDB sem o sufixo "Coleção"/"Collection". */
export const collectionName = (tmdbName: string): string => tmdbName.replace(/(?::| -)? (?:Coleção|Collection)\s*$/i, '').trim();

/** Coleção na qual o título entra, com o papel; sem papel, mantém o que já tinha (ou `main`, se for nova). */
export interface CollectionRef { id: number; role?: CollectionRole }

/** Linhas de `collection_names` para os nomes por idioma. */
const nameRows = (names: Record<string, string>) => Object.entries(names).map(([lang, name]) => ({ lang, name, nameFold: fold(name) }));
/** Coleção de nome pt-BR equivalente (sem caixa nem acento). */
const byName = async (tx: Tx, name: string) =>
  (await tx.collectionName.findUnique({ where: { lang_nameFold: { lang: 'pt-BR', nameFold: fold(name) } }, select: { collection: true } }))?.collection ?? null;
const WITH_NAMES = { names: NAMES } as const;
/** Quantos títulos a coleção tem direto (as coleções filhas não contam). */
const TITLE_COUNT = { _count: { select: { items: { where: { titleId: { not: null } } } } } } as const;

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
  const same = await byName(tx, name);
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
      if (!(await byName(tx, c))) { free = c; break; }
    }
    if (!free) throw new AppError('CONFLICT', DUPLICATE, 409);
    name = free;
  }
  const now = new Date();
  try {
    const { id } = await tx.collection.create({
      data: { names: { create: nameRows({ 'pt-BR': name }) }, tmdbCollectionId: ref.tmdbId, posterPath, backdropPath, createdAt: now, updatedAt: now },
      select: { id: true },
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
export async function addToCollection(tx: Tx, collectionId: number, titleId: number, role: CollectionRole = 'main'): Promise<boolean> {
  if (await tx.collectionItem.findUnique({ where: { collectionId_titleId: { collectionId, titleId } }, select: { id: true } })) return false;
  const year = (await tx.title.findUnique({ where: { id: titleId }, select: { year: true } }))?.year ?? null;
  const items = await tx.collectionItem.findMany({ where: { collectionId }, select: { title: { select: { year: true } } } });
  // coleção filha (sem título) conta como sem ano
  const position = year === null ? items.length : items.filter((i) => i.title?.year != null && i.title.year <= year).length;
  await tx.collectionItem.updateMany({ where: { collectionId, position: { gte: position } }, data: { position: { increment: 1 } } });
  let added = true;
  try {
    await tx.collectionItem.create({ data: { collectionId, titleId, position, role } });
  } catch (err) {
    if (!isUniqueViolation(err)) throw err;
    added = false; // outro pedido pôs o título primeiro
  }
  await renumber(tx, collectionId);
  if (!added) return false;
  await tx.collectionRefusal.deleteMany({ where: { collectionId, titleId } });
  return true;
}

/**
 * Troca as coleções do título pelas dadas: quem sai é apagado (e, se vem do TMDB, vira recusa); quem fica mantém a posição
 * e o papel, a menos que a referência traga outro papel; quem entra vai com o papel dado ou `main`. Repetida vale a primeira.
 */
export async function setTitleCollections(tx: Tx, titleId: number, refs: CollectionRef[]): Promise<void> {
  const byId = new Map<number, CollectionRef>();
  for (const r of refs) if (!byId.has(r.id)) byId.set(r.id, r);
  const want = [...byId.keys()];
  const current = await tx.collectionItem.findMany({ where: { titleId }, select: { id: true, role: true, collectionId: true, collection: { select: { tmdbCollectionId: true } } } });
  for (const cur of current) {
    const role = byId.get(cur.collectionId)?.role;
    if (role && role !== cur.role) await tx.collectionItem.update({ where: { id: cur.id }, data: { role } });
  }
  for (const cur of current.filter((c) => !want.includes(c.collectionId))) {
    const { collectionId } = cur;
    await tx.collectionItem.deleteMany({ where: { collectionId, titleId } });
    if (cur.collection.tmdbCollectionId !== null) {
      await tx.collectionRefusal.upsert({ where: { collectionId_titleId: { collectionId, titleId } }, create: { collectionId, titleId }, update: {} });
    }
    await renumber(tx, collectionId);
  }
  const has = new Set(current.map((c) => c.collectionId));
  for (const id of want.filter((id) => !has.has(id))) await addToCollection(tx, id, titleId, byId.get(id)!.role);
}

export function collectionRoutes(app: FastifyInstance, opts: { tmdb: TmdbClient; intervalMs?: number }) {
  const { db } = app;
  const typed = app.withTypeProvider<ZodTypeProvider>();

  const mustCollection = async (tx: Tx, id: number) => {
    const row = await tx.collection.findUnique({ where: { id }, include: { ...WITH_NAMES, ...TITLE_COUNT } });
    if (!row) throw new AppError('NOT_FOUND', 'Coleção não encontrada', 404);
    return row;
  };
  const out = async (tx: Tx, id: number) => {
    const { _count, ...row } = await mustCollection(tx, id);
    return toCollection(row, _count.items);
  };

  typed.get(routes.listCollections.path, {
    schema: { querystring: routes.listCollections.query, response: { 200: routes.listCollections.response } },
  }, async (req) => {
    const { page, pageSize, q, kind, root } = req.query;
    const where: Prisma.CollectionWhereInput = { kind };
    if (root) where.parentItems = { none: {} };
    if (q) {
      // LIKE cru com ESCAPE, como em listTitles: o `contains` do Prisma não escapa % nem _ ; vale qualquer idioma
      const like = `%${fold(q).replace(/[!%_]/g, '!$&')}%`;
      const found = await db.$queryRaw<{ id: number }[]>`SELECT DISTINCT collection_id AS id FROM collection_names WHERE name_fold LIKE ${like} ESCAPE '!'`;
      where.id = { in: found.map((r) => Number(r.id)) };
    }
    // shortcut: o nome de exibição sai de outra tabela, então ordena e pagina em memória; vale enquanto coleções forem milhares
    const rows = await db.collection.findMany({ where, include: { ...WITH_NAMES, ...TITLE_COUNT } });
    const all = rows.map(({ _count, ...r }) => toCollection(r, _count.items))
      .sort((a, b) => fold(a.name).localeCompare(fold(b.name)) || a.id - b.id);
    return { items: all.slice((page - 1) * pageSize, page * pageSize), total: all.length };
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
        const entry = perCollection.get(id) ?? { id, name: pickName(await db.collectionName.findMany({ where: { collectionId: id }, select: { lang: true, name: true } })), added: 0 };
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
    const { _count, ...row } = await mustCollection(db, req.params.id);
    const [items, parents] = await Promise.all([
      db.collectionItem.findMany({
        where: { collectionId: row.id }, orderBy: [{ position: 'asc' }, { id: 'asc' }],
        select: { role: true, position: true, title: { include: TITLE_INCLUDE }, childCollection: { include: { ...WITH_NAMES, ...TITLE_COUNT } } },
      }),
      db.collectionItem.findMany({ where: { childCollectionId: row.id }, orderBy: { collectionId: 'asc' }, select: { collection: { select: { id: true, names: NAMES } } } }),
    ]);
    const detail: CollectionDetail = {
      ...toCollection(row, _count.items),
      parents: parents.map(({ collection: c }) => ({ id: c.id, name: pickName(c.names) })),
      items: await Promise.all(items.map(async (i): Promise<CollectionDetail['items'][number]> => {
        const base = { role: i.role as CollectionRole, position: i.position };
        if (i.title) return { type: 'title', ...base, title: await toListItem(db, i.title) };
        const { _count: n, ...child } = i.childCollection!;
        return { type: 'collection', ...base, collection: toCollection(child, n.items) };
      })),
    };
    return detail;
  });

  typed.post(routes.createCollection.path, {
    schema: { body: routes.createCollection.body, response: { 200: routes.createCollection.response } },
  }, async (req) => {
    const actor = requireActor(req);
    const b = req.body;
    if (b.imageFromTitleId !== undefined) throw new AppError('VALIDATION', 'Copiar a imagem de um título ainda não é aceito', 400);
    let id: number;
    if (b.tmdbCollectionId !== undefined) {
      const r = await findOrCreateTmdbCollection(db, {
        tmdbId: b.tmdbCollectionId, name: pickName(Object.entries(b.names).map(([lang, name]) => ({ lang, name }))),
        posterPath: b.posterPath ?? null, backdropPath: b.backdropPath ?? null,
      });
      if (!r.created) return out(db, r.id);
      id = r.id;
    } else {
      const posterPath = imageRel(b.posterPath ?? null, 'w500');
      const backdropPath = imageRel(b.backdropPath ?? null, 'w1280');
      const now = new Date();
      id = (await orConflict(DUPLICATE, () => db.collection.create({
        data: { names: { create: nameRows(b.names) }, kind: b.kind, posterPath, backdropPath, createdAt: now, updatedAt: now }, select: { id: true },
      }))).id;
    }
    return db.$transaction(async (tx) => {
      const after = await out(tx, id);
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
    const { names, kind, items, posterFromTitleId, backdropFromTitleId } = req.body;
    if (posterFromTitleId !== undefined || backdropFromTitleId !== undefined) throw new AppError('VALIDATION', 'Copiar a imagem de um título ainda não é aceito', 400);
    // shortcut: só títulos; coleção dentro de coleção (com a checagem de ciclo) chega com as coleções aninhadas
    const titleItems = items?.map((i) => {
      if (!('titleId' in i)) throw new AppError('VALIDATION', 'Pôr uma coleção dentro de outra ainda não é aceito', 400);
      return i;
    });
    return orConflict(DUPLICATE, () => db.$transaction(async (tx) => {
      const before = await out(tx, req.params.id);
      if (titleItems) {
        const current = await tx.collectionItem.findMany({ where: { collectionId: before.id, titleId: { not: null } }, select: { titleId: true } });
        const ids = new Set(current.map((i) => i.titleId));
        const order = titleItems.map((i) => i.titleId);
        if (order.length !== ids.size || !order.every((id) => ids.has(id)) || new Set(order).size !== order.length) {
          throw new AppError('VALIDATION', 'A ordem deve conter exatamente os títulos da coleção', 400);
        }
        for (const [position, { titleId, role }] of titleItems.entries()) {
          await tx.collectionItem.update({ where: { collectionId_titleId: { collectionId: before.id, titleId } }, data: { position, role } });
        }
      }
      if (names) {
        await tx.collectionName.deleteMany({ where: { collectionId: before.id } });
        await tx.collectionName.createMany({ data: nameRows(names).map((n) => ({ ...n, collectionId: before.id })) });
      }
      await tx.collection.update({ where: { id: before.id }, data: { kind, updatedAt: new Date() } });
      const after = await out(tx, before.id);
      await recordActivity(tx, {
        actor, entity: 'collection', entityId: before.id, action: 'update', before, after, summary: `Coleção "${after.name}" atualizada`,
      });
      return after;
    }));
  });

  typed.delete(routes.deleteCollection.path, {
    schema: { params: routes.deleteCollection.params, response: { 200: routes.deleteCollection.response } },
  }, async (req) => {
    const actor = requireActor(req);
    return db.$transaction(async (tx) => {
      const before = await out(tx, req.params.id);
      await tx.collection.delete({ where: { id: before.id } });
      await recordActivity(tx, {
        actor, entity: 'collection', entityId: before.id, action: 'delete', before, after: null, summary: `Coleção "${before.name}" apagada`,
      });
      return { ok: true as const };
    });
  });
}
