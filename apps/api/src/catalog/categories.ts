import { routes } from '@friend-cine/shared';
import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { recordActivity } from '../activity.js';
import { actorOf } from '../auth/guard.js';
import { AppError } from '../errors.js';
import { orConflict } from './conflict.js';
import { pickName, setNames } from './labels.js';
import { NAMES, toCategory, type Tx } from './mappers.js';
import { fold } from './titles.js';

/** Troca as categorias do título pelos ids dados; repetidos contam uma vez; id inexistente → 404. */
export async function setTitleCategories(tx: Tx, titleId: number, ids: number[]): Promise<void> {
  const want = [...new Set(ids)];
  if ((await tx.category.count({ where: { id: { in: want } } })) !== want.length) throw new AppError('NOT_FOUND', 'Categoria não encontrada', 404);
  await tx.titleCategory.deleteMany({ where: { titleId } });
  if (want.length) await tx.titleCategory.createMany({ data: want.map((categoryId) => ({ titleId, categoryId })) });
}

/** Slug livre a partir do nome ("Clássicos do Cinema" → classicos-do-cinema, -2, -3…). */
async function freeSlug(tx: Tx, name: string): Promise<string> {
  const base = fold(name).replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'categoria';
  for (let n = 1; ; n++) {
    const slug = n === 1 ? base : `${base}-${n}`;
    if (!(await tx.category.findUnique({ where: { slug }, select: { id: true } }))) return slug;
  }
}

const ORDER = [{ position: 'asc' }, { id: 'asc' }] as const;
/** Grava a ordem da lista como 0..n-1 (só as que mudaram). */
const renumber = async (tx: Tx, order: { id: number; position: number }[]) => {
  for (const [i, c] of order.entries()) if (c.position !== i) await tx.category.update({ where: { id: c.id }, data: { position: i } });
};

export function categoryRoutes(app: FastifyInstance) {
  const { db } = app;
  const typed = app.withTypeProvider<ZodTypeProvider>();

  const out = async (tx: Tx, id: number) => {
    const row = await tx.category.findUnique({ where: { id }, include: { names: NAMES, _count: { select: { titles: true } } } });
    if (!row) throw new AppError('NOT_FOUND', 'Categoria não encontrada', 404);
    const { _count, ...r } = row;
    return toCategory(r, _count.titles);
  };

  typed.get(routes.listCategories.path, { schema: { response: { 200: routes.listCategories.response } } }, async () => {
    const rows = await db.category.findMany({ orderBy: [...ORDER], include: { names: NAMES, _count: { select: { titles: true } } } });
    return { items: rows.map(({ _count, ...r }) => toCategory(r, _count.titles)) };
  });

  typed.post(routes.createCategory.path, { config: { permission: 'classification.manage' }, schema: { body: routes.createCategory.body, response: { 200: routes.createCategory.response } } }, async (req) => {
    const actor = actorOf(req);
    const { names } = req.body;
    // o único do slug só choca numa corrida entre dois pedidos com o mesmo nome
    return orConflict('Já existe uma categoria com esse nome', () => db.$transaction(async (tx) => {
      const last = await tx.category.aggregate({ _max: { position: true } });
      const now = new Date();
      const slug = await freeSlug(tx, pickName(Object.entries(names).map(([lang, name]) => ({ lang, name }))));
      const { id } = await tx.category.create({ data: { slug, position: (last._max.position ?? -1) + 1, createdAt: now, updatedAt: now }, select: { id: true } });
      await setNames(tx, 'category', id, names);
      const after = await out(tx, id);
      await recordActivity(tx, { actor, entity: 'category', entityId: id, action: 'create', before: null, after, summary: `Categoria "${after.name}" criada` });
      return after;
    }));
  });

  // `position` é o índice na lista (0..n-1); as outras se ajeitam em volta
  typed.patch(routes.updateCategory.path, {
    config: { permission: 'classification.manage' },
    schema: { params: routes.updateCategory.params, body: routes.updateCategory.body, response: { 200: routes.updateCategory.response } },
  }, async (req) => {
    const actor = actorOf(req);
    const { names, position } = req.body;
    return db.$transaction(async (tx) => {
      const before = await out(tx, req.params.id);
      if (names) await setNames(tx, 'category', before.id, names);
      if (position !== undefined) {
        const order = (await tx.category.findMany({ orderBy: [...ORDER], select: { id: true, position: true } })).filter((c) => c.id !== before.id);
        order.splice(Math.min(position, order.length), 0, { id: before.id, position: -1 });
        await renumber(tx, order);
      }
      await tx.category.update({ where: { id: before.id }, data: { updatedAt: new Date() } });
      const after = await out(tx, before.id);
      await recordActivity(tx, { actor, entity: 'category', entityId: before.id, action: 'update', before, after, summary: `Categoria "${after.name}" editada` });
      return after;
    });
  });

  // o banco tira a categoria dos títulos e solta os gêneros presos a ela
  typed.delete(routes.deleteCategory.path, { config: { permission: 'classification.manage' }, schema: { params: routes.deleteCategory.params, response: { 200: routes.deleteCategory.response } } }, async (req) => {
    const actor = actorOf(req);
    return db.$transaction(async (tx) => {
      const before = await out(tx, req.params.id);
      await tx.category.delete({ where: { id: before.id } });
      await renumber(tx, await tx.category.findMany({ orderBy: [...ORDER], select: { id: true, position: true } }));
      await recordActivity(tx, { actor, entity: 'category', entityId: before.id, action: 'delete', before, after: null, summary: `Categoria "${before.name}" apagada` });
      return { ok: true as const };
    });
  });
}
