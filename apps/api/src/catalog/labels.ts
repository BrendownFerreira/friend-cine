import { AppError } from '../errors.js';
import { isUniqueViolation } from './conflict.js';
import type { Tx } from './mappers.js';
import { fold } from './titles.js';

/** Nome para a tela: o do idioma pedido; senão pt-BR; senão en; senão o primeiro; '' se não há nome. */
export function pickName(names: { lang: string; name: string }[], lang = 'pt-BR'): string {
  for (const l of [lang, 'pt-BR', 'en']) {
    const hit = names.find((n) => n.lang === l);
    if (hit) return hit.name;
  }
  return names[0]?.name ?? '';
}

/** `{ 'pt-BR': 'Ação', en: 'Action' }` a partir das linhas de nome. */
export const namesRecord = (names: { lang: string; name: string }[]): Record<string, string> => Object.fromEntries(names.map((n) => [n.lang, n.name]));

export type LabelKind = 'category' | 'genre' | 'tag' | 'collection';

// as quatro tabelas de nomes têm a mesma forma; mudam só a tabela e a chave do dono
type NameTable = {
  findFirst(args: object): Promise<Record<string, number> | null>;
  deleteMany(args: object): Promise<unknown>;
  createMany(args: object): Promise<unknown>;
};
const AXES = {
  category: { table: 'categoryName', owner: 'categoryId', clash: 'Já existe uma categoria com esse nome' },
  genre: { table: 'genreName', owner: 'genreId', clash: 'Já existe um gênero com esse nome' },
  tag: { table: 'tagName', owner: 'tagId', clash: 'Já existe uma tag com esse nome' },
  collection: { table: 'collectionName', owner: 'collectionId', clash: 'Já existe uma coleção com esse nome' },
} as const;
const tableOf = (tx: Tx, kind: LabelKind) => (tx as unknown as Record<string, NameTable>)[AXES[kind].table]!;

/** Troca todos os nomes; choque de (lang, name_fold) com outra linha do mesmo eixo → 409. */
export async function setNames(tx: Tx, kind: LabelKind, id: number, names: Record<string, string>): Promise<void> {
  const { owner, clash } = AXES[kind];
  const table = tableOf(tx, kind);
  const rows = Object.entries(names).map(([lang, name]) => ({ [owner]: id, lang, name, nameFold: fold(name) }));
  for (const { lang, nameFold } of rows) {
    if (await table.findFirst({ where: { lang, nameFold, [owner]: { not: id } }, select: { id: true } })) throw new AppError('CONFLICT', clash, 409);
  }
  await table.deleteMany({ where: { [owner]: id } });
  try {
    await table.createMany({ data: rows });
  } catch (err) {
    // outro pedido gravou o mesmo nome entre a checagem e a escrita
    if (isUniqueViolation(err)) throw new AppError('CONFLICT', clash, 409);
    throw err;
  }
}

/** Id pelo nome dobrado, em qualquer idioma (o idioma pedido primeiro). */
export async function findByName(tx: Tx, kind: LabelKind, name: string, lang = 'pt-BR'): Promise<number | null> {
  const { owner } = AXES[kind];
  const table = tableOf(tx, kind);
  const nameFold = fold(name);
  const row = (await table.findFirst({ where: { lang, nameFold }, select: { [owner]: true } }))
    ?? (await table.findFirst({ where: { nameFold }, orderBy: { id: 'asc' }, select: { [owner]: true } }));
  return row?.[owner] ?? null;
}

/** Busca sem caixa nem acento em qualquer um dos nomes. */
export const matches = (names: { name: string }[], q: string | undefined) => !q || names.some((n) => fold(n.name).includes(fold(q)));
export const byCount = (a: { name: string; count: number }, b: { name: string; count: number }) => b.count - a.count || fold(a.name).localeCompare(fold(b.name));

/** Acha; senão cria; se outro pedido criou no meio (único), acha de novo. */
export async function findOrCreate(find: () => Promise<number | null>, create: () => Promise<number>): Promise<number> {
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
