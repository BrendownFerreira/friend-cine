import { routes } from '@friend-cine/shared';
import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { isUniqueViolation } from './conflict.js';
import type { Tx } from './mappers.js';
import { fold } from './titles.js';

export type TagInput = { name: string; tmdbKeywordId?: number };

/** Id da tag de nome equivalente (sem caixa nem acento); cria com o nome digitado se não existir. */
async function tagId(tx: Tx, name: string): Promise<number> {
  const nameFold = fold(name);
  const find = () => tx.tag.findUnique({ where: { nameFold }, select: { id: true } });
  const found = await find();
  if (found) return found.id;
  try {
    return (await tx.tag.create({ data: { name, nameFold, createdAt: new Date() }, select: { id: true } })).id;
  } catch (err) {
    if (!isUniqueViolation(err)) throw err;
    const again = await find();
    if (!again) throw err;
    return again.id;
  }
}

/** Nomes repetidos na lista (pelo nome dobrado) contam uma vez; vale o primeiro. */
const unique = (tags: TagInput[]) => {
  const m = new Map<string, TagInput>();
  for (const t of tags) if (!m.has(fold(t.name))) m.set(fold(t.name), t);
  return [...m.values()];
};

/**
 * Cria as tags que faltam. Chame com o cliente fora da transação do título: lá cada comando é sua própria transação,
 * então o perdedor de uma corrida pelo único (nameFold) enxerga a tag do vencedor, o que não vale dentro de uma
 * transação REPEATABLE READ do MariaDB.
 */
export async function ensureTags(db: Tx, tags: TagInput[]): Promise<void> {
  for (const t of unique(tags)) await tagId(db, t.name);
}

/** Apaga, entre as tags que a operação acabou de soltar, as que nenhum título usa (nunca varre a tabela toda). */
export const dropOrphanTags = async (tx: Tx, ids: number[]) => {
  if (ids.length) await tx.tag.deleteMany({ where: { id: { in: ids }, titles: { none: {} } } });
};

/** Troca as tags do título pela lista dada e lembra o nome aceito de cada palavra-chave do TMDB. */
export async function setTitleTags(tx: Tx, titleId: number, tags: TagInput[]): Promise<void> {
  const list = unique(tags);
  const ids: number[] = [];
  for (const t of list) {
    ids.push(await tagId(tx, t.name));
    if (t.tmdbKeywordId !== undefined) {
      await tx.tmdbKeywordName.upsert({
        where: { tmdbKeywordId: t.tmdbKeywordId }, create: { tmdbKeywordId: t.tmdbKeywordId, name: t.name }, update: { name: t.name },
      });
    }
  }
  const before = (await tx.titleTag.findMany({ where: { titleId }, select: { tagId: true } })).map((r) => r.tagId);
  await tx.titleTag.deleteMany({ where: { titleId } });
  if (ids.length) await tx.titleTag.createMany({ data: ids.map((tagId) => ({ titleId, tagId })) });
  await dropOrphanTags(tx, before.filter((id) => !ids.includes(id)));
}

const LIMIT = 50;

export function tagRoutes(app: FastifyInstance) {
  const { db } = app;
  const typed = app.withTypeProvider<ZodTypeProvider>();
  const pick = (rows: { name: string; count: bigint | number }[], q: string | undefined) => {
    const f = q ? fold(q) : '';
    return rows
      .map((r) => ({ name: r.name, count: Number(r.count) }))
      .filter((r) => fold(r.name).includes(f))
      .sort((a, b) => b.count - a.count || fold(a.name).localeCompare(fold(b.name)))
      .slice(0, LIMIT);
  };

  // shortcut: agrupa no banco e filtra/ordena em memória; vale enquanto gêneros e tags forem milhares, não milhões
  typed.get(routes.listGenres.path, { schema: { querystring: routes.listGenres.query, response: { 200: routes.listGenres.response } } }, async (req) => ({
    items: pick(await db.$queryRaw`SELECT name, COUNT(*) AS count FROM title_genres GROUP BY name`, req.query.q),
  }));
  typed.get(routes.listTags.path, { schema: { querystring: routes.listTags.query, response: { 200: routes.listTags.response } } }, async (req) => ({
    items: pick(await db.$queryRaw`
      SELECT t.name AS name, COUNT(tt.id) AS count FROM tags t JOIN title_tags tt ON tt.tag_id = t.id GROUP BY t.id, t.name`, req.query.q),
  }));
}
