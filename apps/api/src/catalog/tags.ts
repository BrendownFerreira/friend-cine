import { routes } from '@friend-cine/shared';
import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { recordActivity } from '../activity.js';
import { actorOf } from '../auth/guard.js';
import { AppError } from '../errors.js';
import { findByName, findOrCreate, matches, setNames } from './labels.js';
import { NAMES, toTag, type Tx } from './mappers.js';
import { fold } from './titles.js';

export type TagInput = { id: number } | { tmdbKeywordId: number; name: string } | { name: string };

const tagByName = (tx: Tx, name: string, lang: string) => findByName(tx, 'tag', name, lang);

const createTag = async (tx: Tx, name: string, lang: string) =>
  (await tx.tag.create({ data: { createdAt: new Date(), names: { create: { lang, name, nameFold: fold(name) } } }, select: { id: true } })).id;

/**
 * Id da tag: `{ id }` como veio; palavra-chave do TMDB → a tag ligada a ela, senão a de mesmo nome (que ganha a ligação),
 * senão nova com o nome `en` e a ligação; `{ name }` → a de mesmo nome, senão nova em pt-BR.
 */
async function tagId(tx: Tx, t: TagInput): Promise<number> {
  if ('id' in t) return t.id;
  if ('tmdbKeywordId' in t) {
    const linked = await tx.tagTmdbKeyword.findUnique({ where: { tmdbKeywordId: t.tmdbKeywordId }, select: { tagId: true } });
    if (linked) return linked.tagId;
    const id = await findOrCreate(() => tagByName(tx, t.name, 'en'), () => createTag(tx, t.name, 'en'));
    await tx.tagTmdbKeyword.upsert({ where: { tmdbKeywordId: t.tmdbKeywordId }, create: { tmdbKeywordId: t.tmdbKeywordId, tagId: id }, update: {} });
    return id;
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
 * Confere os ids (404), acha ou cria cada tag (e liga a palavra-chave do TMDB) e devolve os ids, na ordem, sem repetir. Chame com o cliente fora da transação do título: lá cada comando é sua
 * própria transação, então o perdedor de uma corrida pelo único (lang, name_fold) enxerga a tag do vencedor, o que não
 * vale dentro de uma transação REPEATABLE READ do MariaDB.
 */
export async function ensureTags(db: Tx, tags: TagInput[]): Promise<number[]> {
  const list = unique(tags);
  for (const t of list) {
    if ('id' in t && !(await db.tag.findUnique({ where: { id: t.id }, select: { id: true } }))) throw new AppError('NOT_FOUND', 'Tag não encontrada', 404);
  }
  const ids: number[] = [];
  for (const t of list) {
    const id = await tagId(db, t);
    if (!ids.includes(id)) ids.push(id);
  }
  return ids;
}

/** Troca as tags do título pelos ids dados (de `ensureTags`). A tag que fica sem título continua: só o dono a apaga. */
export async function setTitleTags(tx: Tx, titleId: number, ids: number[]): Promise<void> {
  await tx.titleTag.deleteMany({ where: { titleId } });
  if (ids.length) await tx.titleTag.createMany({ data: ids.map((tagId) => ({ titleId, tagId })) });
}

export function tagRoutes(app: FastifyInstance) {
  const { db } = app;
  const typed = app.withTypeProvider<ZodTypeProvider>();

  const include = { names: NAMES, keywords: { select: { tmdbKeywordId: true } }, _count: { select: { titles: true } } };
  const out = async (tx: Tx, id: number) => {
    const row = await tx.tag.findUnique({ where: { id }, include });
    if (!row) throw new AppError('NOT_FOUND', 'Tag não encontrada', 404);
    const { _count, ...r } = row;
    return toTag(r, _count.titles);
  };

  // shortcut: lê todas e filtra/ordena em memória; vale enquanto as tags forem milhares, não milhões
  typed.get(routes.listTags.path, { schema: { querystring: routes.listTags.query, response: { 200: routes.listTags.response } } }, async (req) => {
    const rows = await db.tag.findMany({ include });
    // ordem alfabética pelo nome mostrado: a aba Tags da tela lista na ordem da API
    const items = rows.filter((r) => matches(r.names, req.query.q)).map(({ _count, ...r }) => toTag(r, _count.titles));
    return { items: items.sort((a, b) => fold(a.name).localeCompare(fold(b.name)) || a.id - b.id) };
  });

  // `names` substitui o objeto inteiro (tirar um idioma apaga o nome); nome repetido no idioma → 409
  typed.patch(routes.updateTag.path, {
    config: { permission: 'classification.manage' },
    schema: { params: routes.updateTag.params, body: routes.updateTag.body, response: { 200: routes.updateTag.response } },
  }, async (req) => {
    const actor = actorOf(req);
    return db.$transaction(async (tx) => {
      const before = await out(tx, req.params.id);
      await setNames(tx, 'tag', before.id, req.body.names);
      const after = await out(tx, before.id);
      await recordActivity(tx, { actor, entity: 'tag', entityId: before.id, action: 'update', before, after, summary: `Tag "${after.name}" editada` });
      return after;
    });
  });

  // o banco solta a tag dos títulos e apaga os nomes e as palavras-chave ligadas
  typed.delete(routes.deleteTag.path, { config: { permission: 'classification.manage' }, schema: { params: routes.deleteTag.params, response: { 200: routes.deleteTag.response } } }, async (req) => {
    const actor = actorOf(req);
    return db.$transaction(async (tx) => {
      const before = await out(tx, req.params.id);
      await tx.tag.delete({ where: { id: before.id } });
      await recordActivity(tx, { actor, entity: 'tag', entityId: before.id, action: 'delete', before, after: null, summary: `Tag "${before.name}" apagada` });
      return { ok: true as const };
    });
  });
}
