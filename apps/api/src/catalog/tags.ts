import { routes } from '@friend-cine/shared';
import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { AppError } from '../errors.js';
import { isUniqueViolation } from './conflict.js';
import { NAMES, toGenre, toTag, type Tx } from './mappers.js';
import { fold } from './titles.js';

export type TagInput = { id: number } | { tmdbKeywordId: number; name: string } | { name: string };
export type GenreInput = number | { name: string };

/** Acha; senão cria; se outro pedido criou no meio (único), acha de novo. */
async function findOrCreate(find: () => Promise<number | null>, create: () => Promise<number>): Promise<number> {
  const found = await find();
  if (found !== null) return found;
  try {
    return await create();
  } catch (err) {
    if (!isUniqueViolation(err)) throw err;
    const again = await find();
    if (again === null) throw err;
    return again;
  }
}

/** Tag pelo nome dobrado, em qualquer idioma (o pedido primeiro). */
async function tagByName(tx: Tx, name: string, lang: string): Promise<number | null> {
  const nameFold = fold(name);
  const row = (await tx.tagName.findUnique({ where: { lang_nameFold: { lang, nameFold } }, select: { tagId: true } }))
    ?? (await tx.tagName.findFirst({ where: { nameFold }, orderBy: { id: 'asc' }, select: { tagId: true } }));
  return row?.tagId ?? null;
}

const createTag = async (tx: Tx, name: string, lang: string) =>
  (await tx.tag.create({ data: { createdAt: new Date(), names: { create: { lang, name, nameFold: fold(name) } } }, select: { id: true } })).id;

/**
 * Id da tag: `{ id }` como veio; palavra-chave do TMDB → a tag ligada a ela, senão a de mesmo nome, senão nova com o nome
 * `en`; `{ name }` → a de mesmo nome, senão nova em pt-BR.
 */
async function tagId(tx: Tx, t: TagInput): Promise<number> {
  if ('id' in t) return t.id;
  if ('tmdbKeywordId' in t) {
    const linked = await tx.tagTmdbKeyword.findUnique({ where: { tmdbKeywordId: t.tmdbKeywordId }, select: { tagId: true } });
    if (linked) return linked.tagId;
    return findOrCreate(() => tagByName(tx, t.name, 'en'), () => createTag(tx, t.name, 'en'));
  }
  return findOrCreate(() => tagByName(tx, t.name, 'pt-BR'), () => createTag(tx, t.name, 'pt-BR'));
}

/** Nomes repetidos na lista (pelo nome dobrado) e ids repetidos contam uma vez; vale o primeiro. */
const unique = (tags: TagInput[]) => {
  const m = new Map<string, TagInput>();
  for (const t of tags) {
    const key = 'id' in t ? `#${t.id}` : fold(t.name);
    if (!m.has(key)) m.set(key, t);
  }
  return [...m.values()];
};

/**
 * Confere os ids (404) e cria as tags que faltam. Chame com o cliente fora da transação do título: lá cada comando é sua
 * própria transação, então o perdedor de uma corrida pelo único (lang, name_fold) enxerga a tag do vencedor, o que não
 * vale dentro de uma transação REPEATABLE READ do MariaDB.
 */
export async function ensureTags(db: Tx, tags: TagInput[]): Promise<void> {
  const list = unique(tags);
  for (const t of list) {
    if ('id' in t && !(await db.tag.findUnique({ where: { id: t.id }, select: { id: true } }))) throw new AppError('NOT_FOUND', 'Tag não encontrada', 404);
  }
  for (const t of list) await tagId(db, t);
}

/** Apaga, entre as tags que a operação acabou de soltar, as que nenhum título usa e que não guardam palavra-chave do TMDB. */
export const dropOrphanTags = async (tx: Tx, ids: number[]) => {
  if (ids.length) await tx.tag.deleteMany({ where: { id: { in: ids }, titles: { none: {} }, keywords: { none: {} } } });
};

/** Troca as tags do título pela lista dada e liga cada palavra-chave do TMDB aceita à tag escolhida. */
export async function setTitleTags(tx: Tx, titleId: number, tags: TagInput[]): Promise<void> {
  const ids: number[] = [];
  for (const t of unique(tags)) {
    const id = await tagId(tx, t);
    if (!ids.includes(id)) ids.push(id);
    if ('tmdbKeywordId' in t) {
      await tx.tagTmdbKeyword.upsert({ where: { tmdbKeywordId: t.tmdbKeywordId }, create: { tmdbKeywordId: t.tmdbKeywordId, tagId: id }, update: {} });
    }
  }
  const before = (await tx.titleTag.findMany({ where: { titleId }, select: { tagId: true } })).map((r) => r.tagId);
  await tx.titleTag.deleteMany({ where: { titleId } });
  if (ids.length) await tx.titleTag.createMany({ data: ids.map((tagId) => ({ titleId, tagId })) });
  await dropOrphanTags(tx, before.filter((id) => !ids.includes(id)));
}

/** Gênero pelo nome dobrado, em qualquer idioma (pt-BR primeiro). */
async function genreByName(tx: Tx, name: string): Promise<number | null> {
  const nameFold = fold(name);
  const row = (await tx.genreName.findUnique({ where: { lang_nameFold: { lang: 'pt-BR', nameFold } }, select: { genreId: true } }))
    ?? (await tx.genreName.findFirst({ where: { nameFold }, orderBy: { id: 'asc' }, select: { genreId: true } }));
  return row?.genreId ?? null;
}

/** Id do gênero de nome equivalente; cria em pt-BR se não existir. */
export const genreId = (tx: Tx, name: string): Promise<number> => findOrCreate(() => genreByName(tx, name), async () => {
  const now = new Date();
  return (await tx.genre.create({
    data: { createdAt: now, updatedAt: now, names: { create: { lang: 'pt-BR', name, nameFold: fold(name) } } }, select: { id: true },
  })).id;
});

/** Ids dos gêneros na ordem da lista, sem repetir: id inexistente → 404; nome novo cria. Fora da transação, como `ensureTags`. */
export async function resolveGenres(db: Tx, genres: GenreInput[]): Promise<number[]> {
  for (const g of genres) {
    if (typeof g === 'number' && !(await db.genre.findUnique({ where: { id: g }, select: { id: true } }))) throw new AppError('NOT_FOUND', 'Gênero não encontrado', 404);
  }
  const ids: number[] = [];
  for (const g of genres) {
    const id = typeof g === 'number' ? g : await genreId(db, g.name);
    if (!ids.includes(id)) ids.push(id);
  }
  return ids;
}

/** Busca sem caixa nem acento em qualquer um dos nomes. */
const matches = (names: { name: string }[], q: string | undefined) => !q || names.some((n) => fold(n.name).includes(fold(q)));
const byCount = (a: { name: string; count: number }, b: { name: string; count: number }) => b.count - a.count || fold(a.name).localeCompare(fold(b.name));

export function tagRoutes(app: FastifyInstance) {
  const { db } = app;
  const typed = app.withTypeProvider<ZodTypeProvider>();

  // shortcut: lê todos e filtra/ordena em memória; vale enquanto gêneros e tags forem milhares, não milhões
  typed.get(routes.listGenres.path, { schema: { querystring: routes.listGenres.query, response: { 200: routes.listGenres.response } } }, async (req) => {
    const rows = await db.genre.findMany({ include: { names: NAMES, _count: { select: { titles: true } } } });
    return { items: rows.filter((r) => matches(r.names, req.query.q)).map(({ _count, ...r }) => toGenre(r, _count.titles)).sort(byCount) };
  });
  typed.get(routes.listTags.path, { schema: { querystring: routes.listTags.query, response: { 200: routes.listTags.response } } }, async (req) => {
    const rows = await db.tag.findMany({ include: { names: NAMES, keywords: { select: { tmdbKeywordId: true } }, _count: { select: { titles: true } } } });
    return { items: rows.filter((r) => matches(r.names, req.query.q)).map(({ _count, ...r }) => toTag(r, _count.titles)).sort(byCount) };
  });
}
