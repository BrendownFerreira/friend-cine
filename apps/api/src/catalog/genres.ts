import { NOME_DE_GENERO_ANTIGO, routes } from '@friend-cine/shared';
import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { recordActivity } from '../activity.js';
import { actorOf } from '../auth/guard.js';
import { AppError } from '../errors.js';
import { byCount, findByName, findOrCreate, matches, setNames } from './labels.js';
import { NAMES, toGenre, type Tx } from './mappers.js';
import { fold } from './titles.js';

export type GenreInput = number | { name: string };

/** Id do gênero de nome equivalente (qualquer idioma, pt-BR primeiro); cria em pt-BR se não existir. */
export const genreId = (tx: Tx, name: string): Promise<number> => findOrCreate(() => findByName(tx, 'genre', name), async () => {
  const now = new Date();
  return (await tx.genre.create({
    data: { createdAt: now, updatedAt: now, names: { create: { lang: 'pt-BR', name, nameFold: fold(name) } } }, select: { id: true },
  })).id;
});

const genreExists = async (tx: Tx, id: number) => (await tx.genre.findUnique({ where: { id }, select: { id: true } })) !== null;

/** Ids dos gêneros na ordem da lista, sem repetir: id inexistente → 404; nome novo cria. Fora da transação, como `ensureTags`. */
export async function resolveGenres(db: Tx, refs: GenreInput[]): Promise<number[]> {
  for (const g of refs) {
    if (typeof g === 'number' && !(await genreExists(db, g))) throw new AppError('NOT_FOUND', 'Gênero não encontrado', 404);
  }
  const ids: number[] = [];
  for (const g of refs) {
    const id = typeof g === 'number' ? g : await genreId(db, g.name);
    if (!ids.includes(id)) ids.push(id);
  }
  return ids;
}

/**
 * Nomes de gênero do banco antigo → ids do catálogo: os nomes duplos e os que eram categoria seguem
 * `NOME_DE_GENERO_ANTIGO`; o resto cai no gênero de mesmo nome (semente pt-BR ou en), senão nasce em pt-BR.
 */
export async function genreIdsForNames(tx: Tx, names: string[]): Promise<{ genreIds: number[]; categoryIds: number[] }> {
  const genreIds: number[] = [];
  const categoryIds: number[] = [];
  const add = (list: number[], id: number | undefined) => { if (id !== undefined && !list.includes(id)) list.push(id); };
  for (const name of names) {
    const antigo = Object.entries(NOME_DE_GENERO_ANTIGO).find(([nome]) => fold(nome) === fold(name))?.[1];
    if (!antigo) {
      add(genreIds, await genreId(tx, name));
      continue;
    }
    // slug da semente que o dono apagou: fica sem
    for (const slug of antigo.genres) add(genreIds, (await tx.genre.findUnique({ where: { slug }, select: { id: true } }))?.id);
    for (const slug of antigo.categories) add(categoryIds, (await tx.category.findUnique({ where: { slug }, select: { id: true } }))?.id);
  }
  return { genreIds, categoryIds };
}

/** Troca os gêneros do título pelos ids dados, na ordem (a ordem é a `position`); repetidos contam uma vez. */
export async function setTitleGenres(tx: Tx, titleId: number, ids: number[]): Promise<void> {
  await tx.titleGenre.deleteMany({ where: { titleId } });
  const list = [...new Set(ids)];
  if (list.length) await tx.titleGenre.createMany({ data: list.map((genreId, position) => ({ titleId, genreId, position })) });
}

/** O gênero e todos os que estão abaixo dele na árvore. */
export async function genreWithDescendants(tx: Tx, id: number): Promise<number[]> {
  // shortcut: lê a árvore inteira; vale enquanto os gêneros forem centenas
  const all = await tx.genre.findMany({ select: { id: true, parentId: true } });
  const out = [id];
  for (let i = 0; i < out.length; i++) for (const g of all) if (g.parentId === out[i] && !out.includes(g.id)) out.push(g.id);
  return out;
}

export function genreRoutes(app: FastifyInstance) {
  const { db } = app;
  const typed = app.withTypeProvider<ZodTypeProvider>();

  const out = async (tx: Tx, id: number) => {
    const row = await tx.genre.findUnique({ where: { id }, include: { names: NAMES, _count: { select: { titles: true } } } });
    if (!row) throw new AppError('NOT_FOUND', 'Gênero não encontrado', 404);
    const { _count, ...r } = row;
    return toGenre(r, _count.titles);
  };
  const mustParent = async (tx: Tx, id: number) => {
    if (!(await genreExists(tx, id))) throw new AppError('NOT_FOUND', 'Gênero pai não encontrado', 404);
  };
  const mustCategory = async (tx: Tx, id: number) => {
    if (!(await tx.category.findUnique({ where: { id }, select: { id: true } }))) throw new AppError('NOT_FOUND', 'Categoria não encontrada', 404);
  };

  // shortcut: lê todos e filtra/ordena em memória; vale enquanto os gêneros forem milhares, não milhões
  typed.get(routes.listGenres.path, { schema: { querystring: routes.listGenres.query, response: { 200: routes.listGenres.response } } }, async (req) => {
    const rows = await db.genre.findMany({ include: { names: NAMES, _count: { select: { titles: true } } } });
    return { items: rows.filter((r) => matches(r.names, req.query.q)).map(({ _count, ...r }) => toGenre(r, _count.titles)).sort(byCount) };
  });

  typed.post(routes.createGenre.path, { config: { permission: 'classification.manage' }, schema: { body: routes.createGenre.body, response: { 200: routes.createGenre.response } } }, async (req) => {
    const actor = actorOf(req);
    const { names, parentId, categoryId } = req.body;
    return db.$transaction(async (tx) => {
      if (parentId !== undefined) await mustParent(tx, parentId);
      if (categoryId !== undefined) await mustCategory(tx, categoryId);
      const now = new Date();
      const { id } = await tx.genre.create({ data: { parentId, categoryId, createdAt: now, updatedAt: now }, select: { id: true } });
      await setNames(tx, 'genre', id, names);
      const after = await out(tx, id);
      await recordActivity(tx, { actor, entity: 'genre', entityId: id, action: 'create', before: null, after, summary: `Gênero "${after.name}" criado` });
      return after;
    });
  });

  typed.patch(routes.updateGenre.path, {
    config: { permission: 'classification.manage' },
    schema: { params: routes.updateGenre.params, body: routes.updateGenre.body, response: { 200: routes.updateGenre.response } },
  }, async (req) => {
    const actor = actorOf(req);
    const { names, parentId, categoryId } = req.body;
    return db.$transaction(async (tx) => {
      const before = await out(tx, req.params.id);
      if (names) await setNames(tx, 'genre', before.id, names);
      if (parentId != null) {
        await mustParent(tx, parentId);
        if ((await genreWithDescendants(tx, before.id)).includes(parentId)) throw new AppError('CONFLICT', 'Um gênero não pode ficar dentro dele mesmo', 409);
      }
      if (categoryId != null) await mustCategory(tx, categoryId);
      await tx.genre.update({ where: { id: before.id }, data: { parentId, categoryId, updatedAt: new Date() } });
      const after = await out(tx, before.id);
      await recordActivity(tx, { actor, entity: 'genre', entityId: before.id, action: 'update', before, after, summary: `Gênero "${after.name}" editado` });
      return after;
    });
  });

  // o banco solta os filhos para a raiz e tira o gênero dos títulos
  typed.delete(routes.deleteGenre.path, { config: { permission: 'classification.manage' }, schema: { params: routes.deleteGenre.params, response: { 200: routes.deleteGenre.response } } }, async (req) => {
    const actor = actorOf(req);
    return db.$transaction(async (tx) => {
      const before = await out(tx, req.params.id);
      await tx.genre.delete({ where: { id: before.id } });
      await recordActivity(tx, { actor, entity: 'genre', entityId: before.id, action: 'delete', before, after: null, summary: `Gênero "${before.name}" apagado` });
      return { ok: true as const };
    });
  });
}
