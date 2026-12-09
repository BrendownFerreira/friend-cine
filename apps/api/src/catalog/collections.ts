import { routes, type CollectionDetail, type CollectionKind, type CollectionRole } from '@friend-cine/shared';
import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { recordActivity } from '../activity.js';
import { actorOf } from '../auth/guard.js';
import { AppError } from '../errors.js';
import { sessionLink } from '../mediaserver/gate.js';
import { TITLE_NAME_MAX } from '@friend-cine/shared';
import type { Prisma } from '../generated/mysql/client.js';
import { isUniqueViolation, orConflict } from './conflict.js';
import type { TmdbClient } from '../tmdb/client.js';
import { pickName } from './labels.js';
import { NAMES, toCollection, TITLE_INCLUDE, type Tx } from './mappers.js';
import { fold, imageRel, toListItems } from './titles.js';

/** `names`: os nomes por idioma que a coleção nova também ganha (o pt-BR é sempre `name`). */
export interface TmdbCollectionRef { tmdbId: number; name: string; posterPath: string | null; backdropPath: string | null; names?: Record<string, string> }

const DUPLICATE = 'Já existe uma coleção com esse nome';
const CYCLE = 'Uma coleção não pode ficar dentro dela mesma';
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

/** Renumera de 0 a n-1 pela ordem atual (posição, depois id). */
async function renumber(tx: Tx, collectionId: number): Promise<void> {
  const items = await tx.collectionItem.findMany({ where: { collectionId }, orderBy: [{ position: 'asc' }, { id: 'asc' }], select: { id: true, position: true } });
  for (const [i, it] of items.entries()) if (it.position !== i) await tx.collectionItem.update({ where: { id: it.id }, data: { position: i } });
}

/** Ligações pai → filha de todas as coleções. shortcut: lê todas de uma vez; vale enquanto forem milhares. */
async function childLinks(tx: Tx): Promise<{ parent: number; child: number }[]> {
  const rows = await tx.collectionItem.findMany({ where: { childCollectionId: { not: null } }, select: { collectionId: true, childCollectionId: true } });
  return rows.map((r) => ({ parent: r.collectionId, child: r.childCollectionId! }));
}

/** A coleção e todas as descendentes, sobre ligações já lidas. O conjunto é a guarda de visitados (ciclo gravado à mão). */
function descendantsIn(links: { parent: number; child: number }[], collectionId: number): Set<number> {
  const seen = new Set([collectionId]);
  // o laço do Set também visita o que entra durante ele
  for (const id of seen) for (const l of links) if (l.parent === id) seen.add(l.child);
  return seen;
}

/** A coleção e todas as descendentes. */
export async function selfAndDescendants(tx: Tx, collectionId: number): Promise<Set<number>> {
  return descendantsIn(await childLinks(tx), collectionId);
}

/** Verdadeiro se pôr `childId` dentro de `parentId` fecha um ciclo (inclui parentId === childId). */
export async function wouldCycle(tx: Tx, parentId: number, childId: number): Promise<boolean> {
  return (await selfAndDescendants(tx, childId)).has(parentId);
}

/**
 * Quantos títulos cada coleção tem, contando os das descendentes sem repetir (a regra de titleIdsDeep).
 * Lê as ligações e os itens de título uma vez e conta em memória.
 */
async function deepTitleCounts(tx: Tx, ids: number[]): Promise<Map<number, number>> {
  const links = await childLinks(tx);
  const deep = new Map(ids.map((id) => [id, descendantsIn(links, id)]));
  const rows = await tx.collectionItem.findMany({
    where: { collectionId: { in: [...new Set([...deep.values()].flatMap((s) => [...s]))] }, titleId: { not: null } },
    select: { collectionId: true, titleId: true },
  });
  const titlesOf = new Map<number, number[]>();
  for (const r of rows) titlesOf.set(r.collectionId, [...(titlesOf.get(r.collectionId) ?? []), r.titleId!]);
  return new Map([...deep].map(([id, cols]) => [id, new Set([...cols].flatMap((c) => titlesOf.get(c) ?? [])).size]));
}

/** Ids dos títulos da coleção e de todas as descendentes, sem repetir. */
export async function titleIdsDeep(tx: Tx, collectionId: number): Promise<number[]> {
  const rows = await tx.collectionItem.findMany({
    where: { collectionId: { in: [...await selfAndDescendants(tx, collectionId)] }, titleId: { not: null } }, select: { titleId: true },
  });
  return [...new Set(rows.map((r) => r.titleId!))];
}

/** Títulos que não entram nos parecidos: os das franquias e sagas do título e os das franquias/sagas irmãs sob o mesmo pai. */
export async function similarExcludedTitleIds(tx: Tx, titleId: number): Promise<Set<number>> {
  const franchiseOrSagaIds = async (ids: number[]) =>
    (await tx.collection.findMany({ where: { id: { in: ids }, kind: { in: ['franchise', 'saga'] } }, select: { id: true } })).map((c) => c.id);
  const direct = await franchiseOrSagaIds((await tx.collectionItem.findMany({ where: { titleId }, select: { collectionId: true } })).map((r) => r.collectionId));
  const links = await childLinks(tx);
  const parents = new Set(links.filter((l) => direct.includes(l.child)).map((l) => l.parent));
  const siblings = await franchiseOrSagaIds(links.filter((l) => parents.has(l.parent)).map((l) => l.child));
  const deep = new Set<number>();
  for (const id of new Set([...direct, ...siblings])) for (const c of descendantsIn(links, id)) deep.add(c);
  const rows = await tx.collectionItem.findMany({ where: { collectionId: { in: [...deep] }, titleId: { not: null } }, select: { titleId: true } });
  return new Set(rows.map((r) => r.titleId!));
}

/** Teto da trilha: vários pais multiplicam os caminhos; o que passa disso é cortado sem aviso. */
const MAX_PATHS = 20;
const MAX_DEPTH = 10;

/**
 * Caminhos raiz → coleção direta, um por coleção direta e por pai (vários pais dão vários caminhos), as diretas na ordem
 * do nome. No máximo MAX_PATHS caminhos de MAX_DEPTH coleções (a mais alta além disso conta como raiz).
 */
export async function collectionPaths(tx: Tx, titleId: number): Promise<{ id: number; name: string }[][]> {
  const direct = (await tx.collectionItem.findMany({ where: { titleId }, select: { collectionId: true } })).map((d) => d.collectionId);
  const links = await childLinks(tx);
  const name = new Map<number, string>();
  const loadNames = async (ids: number[]) => {
    const rows = await tx.collectionName.findMany({ where: { collectionId: { in: ids } }, select: { collectionId: true, lang: true, name: true } });
    for (const id of ids) name.set(id, pickName(rows.filter((r) => r.collectionId === id)));
  };
  await loadNames(direct);
  direct.sort((a, b) => fold(name.get(a)!).localeCompare(fold(name.get(b)!)) || a - b);
  const paths: number[][] = [];
  // sobe da direta à raiz; um pai que já está no caminho (ciclo gravado à mão) é ignorado; para ao juntar MAX_PATHS
  const walk = (up: number[]) => {
    if (paths.length >= MAX_PATHS) return;
    const top = up.at(-1)!;
    const parents = up.length >= MAX_DEPTH ? [] : links.filter((l) => l.child === top && !up.includes(l.parent)).map((l) => l.parent).sort((a, b) => a - b);
    if (parents.length === 0) paths.push([...up].reverse());
    for (const p of parents) walk([...up, p]);
  };
  for (const id of direct) walk([id]);
  await loadNames([...new Set(paths.flat())].filter((id) => !name.has(id)));
  return paths.map((path) => path.map((id) => ({ id, name: name.get(id)! })));
}

/** Caminhos do pôster e do fundo do título; título inexistente → 404. */
async function titleImages(tx: Tx, titleId: number): Promise<{ posterPath: string | null; backdropPath: string | null }> {
  const t = await tx.title.findUnique({ where: { id: titleId }, select: { posterPath: true, backdropPath: true } });
  if (!t) throw new AppError('NOT_FOUND', 'Título não encontrado', 404);
  return t;
}

/** Cria a coleção manual com a imagem do título; nome pt-BR já existente → devolve a existente. Fora da transação. */
export async function findOrCreateManualCollection(db: Tx, name: string, kind: CollectionKind, imageFromTitleId: number): Promise<number> {
  const known = await byName(db, name);
  if (known) return known.id;
  const image = await titleImages(db, imageFromTitleId);
  const now = new Date();
  try {
    return (await db.collection.create({
      data: { names: { create: nameRows({ 'pt-BR': name }) }, kind, ...image, createdAt: now, updatedAt: now }, select: { id: true },
    })).id;
  } catch (err) {
    if (!isUniqueViolation(err)) throw err;
    const again = await byName(db, name); // outro pedido criou primeiro
    if (!again) throw err;
    return again.id;
  }
}

type ItemInput = ({ titleId: number } | { collectionId: number }) & { role?: CollectionRole };
const itemKey = (i: { titleId: number | null } | { collectionId: number }) =>
  'collectionId' in i ? `c${i.collectionId}` : `t${i.titleId}`;

/**
 * Troca os itens da coleção pelos dados, na ordem (posição = índice). Sem papel, o item mantém o que tinha (novo: `main`).
 * Título que sai de coleção do TMDB vira recusa; título que entra apaga a recusa. Filha que fecha ciclo → 409.
 */
async function replaceItems(tx: Tx, collectionId: number, items: ItemInput[]): Promise<void> {
  if (new Set(items.map(itemKey)).size !== items.length) throw new AppError('VALIDATION', 'Item repetido na lista', 400);
  const titleIds = items.flatMap((i) => ('titleId' in i ? [i.titleId] : []));
  const childIds = items.flatMap((i) => ('collectionId' in i ? [i.collectionId] : []));
  if ((await tx.title.count({ where: { id: { in: titleIds } } })) !== titleIds.length) throw new AppError('NOT_FOUND', 'Título não encontrado', 404);
  if ((await tx.collection.count({ where: { id: { in: childIds } } })) !== childIds.length) throw new AppError('NOT_FOUND', 'Coleção não encontrada', 404);
  const links = await childLinks(tx);
  if (childIds.some((child) => descendantsIn(links, child).has(collectionId))) throw new AppError('CONFLICT', CYCLE, 409);
  const current = await tx.collectionItem.findMany({ where: { collectionId }, select: { titleId: true, childCollectionId: true, role: true } });
  const oldRole = new Map(current.map((c) => [c.childCollectionId === null ? itemKey(c) : itemKey({ collectionId: c.childCollectionId }), c.role]));
  await tx.collectionItem.deleteMany({ where: { collectionId } });
  await tx.collectionItem.createMany({
    data: items.map((i, position) => ({
      collectionId, position, role: i.role ?? oldRole.get(itemKey(i)) ?? 'main',
      titleId: 'titleId' in i ? i.titleId : null, childCollectionId: 'collectionId' in i ? i.collectionId : null,
    })),
  });
  const { tmdbCollectionId } = (await tx.collection.findUnique({ where: { id: collectionId }, select: { tmdbCollectionId: true } }))!;
  if (tmdbCollectionId !== null) {
    for (const c of current) {
      if (c.titleId === null || titleIds.includes(c.titleId)) continue;
      await tx.collectionRefusal.upsert({ where: { collectionId_titleId: { collectionId, titleId: c.titleId } }, create: { collectionId, titleId: c.titleId }, update: {} });
    }
  }
  await tx.collectionRefusal.deleteMany({ where: { collectionId, titleId: { in: titleIds } } });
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
  // nome de outro idioma que já é de outra coleção fica de fora: o sufixo acima só resolve o pt-BR
  const others: [string, string][] = [];
  for (const [lang, raw] of Object.entries(ref.names ?? {})) {
    const n = collectionName(raw);
    if (lang === 'pt-BR' || !n) continue;
    if (!(await tx.collectionName.findUnique({ where: { lang_nameFold: { lang, nameFold: fold(n) } }, select: { id: true } }))) others.push([lang, n]);
  }
  try {
    const { id } = await tx.collection.create({
      data: {
        names: { create: nameRows({ ...Object.fromEntries(others), 'pt-BR': name }) }, tmdbCollectionId: ref.tmdbId, posterPath, backdropPath,
        createdAt: now, updatedAt: now,
      },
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
    const row = await tx.collection.findUnique({ where: { id }, include: WITH_NAMES });
    if (!row) throw new AppError('NOT_FOUND', 'Coleção não encontrada', 404);
    return row;
  };
  const out = async (tx: Tx, id: number) => {
    const row = await mustCollection(tx, id);
    return toCollection(row, (await deepTitleCounts(tx, [id])).get(id)!);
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
    const rows = await db.collection.findMany({ where, include: WITH_NAMES });
    const counts = await deepTitleCounts(db, rows.map((r) => r.id));
    const all = rows.map((r) => toCollection(r, counts.get(r.id)!))
      .sort((a, b) => fold(a.name).localeCompare(fold(b.name)) || a.id - b.id);
    return { items: all.slice((page - 1) * pageSize, page * pageSize), total: all.length };
  });

  typed.post(routes.fillCollectionsFromTmdb.path, {
    config: { permission: 'collections.manage' },
    schema: { response: { 200: routes.fillCollectionsFromTmdb.response } },
  }, async (req) => {
    const actor = actorOf(req);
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
    const row = await mustCollection(db, req.params.id);
    const [items, parents] = await Promise.all([
      db.collectionItem.findMany({
        where: { collectionId: row.id }, orderBy: [{ position: 'asc' }, { id: 'asc' }],
        select: { role: true, position: true, title: { include: TITLE_INCLUDE }, childCollection: { include: WITH_NAMES } },
      }),
      db.collectionItem.findMany({ where: { childCollectionId: row.id }, orderBy: { collectionId: 'asc' }, select: { collection: { select: { id: true, names: NAMES } } } }),
    ]);
    const counts = await deepTitleCounts(db, [row.id, ...items.flatMap((i) => (i.childCollection ? [i.childCollection.id] : []))]);
    const titles = new Map((await toListItems(db, items.flatMap((i) => (i.title ? [i.title] : [])), sessionLink(req))).map((t) => [t.id, t]));
    const detail: CollectionDetail = {
      ...toCollection(row, counts.get(row.id)!),
      parents: parents.map(({ collection: c }) => ({ id: c.id, name: pickName(c.names) })),
      items: items.map((i): CollectionDetail['items'][number] => {
        const base = { role: i.role as CollectionRole, position: i.position };
        if (i.title) return { type: 'title', ...base, title: titles.get(i.title.id)! };
        return { type: 'collection', ...base, collection: toCollection(i.childCollection!, counts.get(i.childCollection!.id)!) };
      }),
    };
    return detail;
  });

  typed.post(routes.createCollection.path, {
    config: { permission: 'collections.manage' },
    schema: { body: routes.createCollection.body, response: { 200: routes.createCollection.response } },
  }, async (req) => {
    const actor = actorOf(req);
    const b = req.body;
    // sem imagem do TMDB, a do título
    const image = b.imageFromTitleId === undefined ? null : await titleImages(db, b.imageFromTitleId);
    let id: number;
    if (b.tmdbCollectionId !== undefined) {
      const r = await findOrCreateTmdbCollection(db, {
        tmdbId: b.tmdbCollectionId, name: pickName(Object.entries(b.names).map(([lang, name]) => ({ lang, name }))), names: b.names,
        posterPath: b.posterPath ?? null, backdropPath: b.backdropPath ?? null,
      });
      if (!r.created) return out(db, r.id);
      id = r.id;
      if (image) {
        await db.collection.updateMany({ where: { id, posterPath: null }, data: { posterPath: image.posterPath } });
        await db.collection.updateMany({ where: { id, backdropPath: null }, data: { backdropPath: image.backdropPath } });
      }
    } else {
      const posterPath = imageRel(b.posterPath ?? null, 'w500') ?? image?.posterPath ?? null;
      const backdropPath = imageRel(b.backdropPath ?? null, 'w1280') ?? image?.backdropPath ?? null;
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
    config: { permission: 'collections.manage' },
    schema: { params: routes.updateCollection.params, body: routes.updateCollection.body, response: { 200: routes.updateCollection.response } },
  }, async (req) => {
    const actor = actorOf(req);
    const { names, kind, items, posterFromTitleId, backdropFromTitleId } = req.body;
    return orConflict(DUPLICATE, () => db.$transaction(async (tx) => {
      if (items?.some((i) => 'collectionId' in i)) {
        // MariaDB: dois pedidos cruzados (A em B e B em A) fechariam ciclo; a trava antes da 1ª leitura os enfileira, em ordem crescente contra deadlock
        const ids = [...new Set([req.params.id, ...items.flatMap((i) => ('collectionId' in i ? [i.collectionId] : []))])].sort((a, b) => a - b);
        for (const id of ids) await tx.$executeRaw`UPDATE collections SET updated_at = updated_at WHERE id = ${id}`;
      }
      const before = await out(tx, req.params.id);
      if (items) await replaceItems(tx, before.id, items);
      const image: { posterPath?: string | null; backdropPath?: string | null } = {};
      if (posterFromTitleId !== undefined || backdropFromTitleId !== undefined) {
        const inside = new Set(await titleIdsDeep(tx, before.id));
        for (const [key, titleId] of [['posterPath', posterFromTitleId], ['backdropPath', backdropFromTitleId]] as const) {
          if (titleId === undefined) continue;
          if (!inside.has(titleId)) throw new AppError('VALIDATION', 'A imagem tem de vir de um título da coleção ou de uma coleção de dentro dela', 400);
          image[key] = (await titleImages(tx, titleId))[key];
        }
      }
      if (names) {
        await tx.collectionName.deleteMany({ where: { collectionId: before.id } });
        await tx.collectionName.createMany({ data: nameRows(names).map((n) => ({ ...n, collectionId: before.id })) });
      }
      await tx.collection.update({ where: { id: before.id }, data: { kind, ...image, updatedAt: new Date() } });
      const after = await out(tx, before.id);
      await recordActivity(tx, {
        actor, entity: 'collection', entityId: before.id, action: 'update', before, after, summary: `Coleção "${after.name}" atualizada`,
      });
      return after;
    }));
  });

  typed.delete(routes.deleteCollection.path, {
    config: { permission: 'collections.manage' },
    schema: { params: routes.deleteCollection.params, response: { 200: routes.deleteCollection.response } },
  }, async (req) => {
    const actor = actorOf(req);
    return db.$transaction(async (tx) => {
      const before = await out(tx, req.params.id);
      // as filhas ficam (sem outro pai, viram raiz); os pais perdem o item e fecham o buraco na ordem
      const parents = await tx.collectionItem.findMany({ where: { childCollectionId: before.id }, select: { collectionId: true } });
      await tx.collection.delete({ where: { id: before.id } });
      for (const p of parents) await renumber(tx, p.collectionId);
      await recordActivity(tx, {
        actor, entity: 'collection', entityId: before.id, action: 'delete', before, after: null, summary: `Coleção "${before.name}" apagada`,
      });
      return { ok: true as const };
    });
  });
}
