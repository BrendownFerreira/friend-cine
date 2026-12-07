import { routes } from '@friend-cine/shared';
import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { AppError } from '../errors.js';
import { byCount, findByName, findOrCreate, matches } from './labels.js';
import { NAMES, toTag, type Tx } from './mappers.js';
import { fold } from './titles.js';

export type TagInput = { id: number } | { tmdbKeywordId: number; name: string } | { name: string };

const tagByName = (tx: Tx, name: string, lang: string) => findByName(tx, 'tag', name, lang);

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

export function tagRoutes(app: FastifyInstance) {
  const { db } = app;
  const typed = app.withTypeProvider<ZodTypeProvider>();

  // shortcut: lê todas e filtra/ordena em memória; vale enquanto as tags forem milhares, não milhões
  typed.get(routes.listTags.path, { schema: { querystring: routes.listTags.query, response: { 200: routes.listTags.response } } }, async (req) => {
    const rows = await db.tag.findMany({ include: { names: NAMES, keywords: { select: { tmdbKeywordId: true } }, _count: { select: { titles: true } } } });
    return { items: rows.filter((r) => matches(r.names, req.query.q)).map(({ _count, ...r }) => toTag(r, _count.titles)).sort(byCount) };
  });
}
