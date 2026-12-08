import { routes } from '@friend-cine/shared';
import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { AppError } from '../errors.js';
import type { TmdbCredits } from '../tmdb/client.js';
import { isUniqueViolation } from './conflict.js';
import { imageUrl, type Tx } from './mappers.js';
import { imageRel } from './titles.js';

type Role = 'cast' | 'director' | 'creator';
type Kind = 'studio' | 'network';
interface Look { name: string; image: string | null }

/** O que o TMDB diz do título, no formato que o banco guarda: pessoas e empresas por id do TMDB, mais as ligações com a ordem. */
export interface LinksPlan {
  people: Map<number, Look>;
  credits: { role: Role; tmdbId: number; character: string | null; position: number }[];
  companies: Map<number, Look>;
  companyLinks: { kind: Kind; tmdbId: number; position: number }[];
}

// foto e logo guardam o caminho relativo como o pôster; imagem fora do padrão vira "sem imagem" em vez de derrubar o refresh
const rel = (path: string | null): string | null => {
  try {
    return imageRel(path, 'w185');
  } catch {
    return null;
  }
};

export function planLinks(det: TmdbCredits): LinksPlan {
  const plan: LinksPlan = { people: new Map(), credits: [], companies: new Map(), companyLinks: [] };
  // a mesma pessoa em dois papéis é uma pessoa só; a foto vem de quem a tiver
  const remember = (into: Map<number, Look>, id: number, name: string, image: string | null) => {
    const old = into.get(id);
    into.set(id, { name: old?.name ?? name, image: old?.image ?? rel(image) });
  };
  const people = (role: Role, list: { tmdbId: number; name: string; profilePath: string | null; character?: string | null }[]) =>
    list.forEach((p, position) => {
      remember(plan.people, p.tmdbId, p.name, p.profilePath);
      plan.credits.push({ role, tmdbId: p.tmdbId, character: p.character ?? null, position });
    });
  people('director', det.directors);
  people('creator', det.creators);
  people('cast', det.cast);
  const firms = (kind: Kind, list: TmdbCredits['studios']) =>
    list.forEach((c, position) => {
      remember(plan.companies, c.tmdbId, c.name, c.logoPath);
      plan.companyLinks.push({ kind, tmdbId: c.tmdbId, position });
    });
  firms('studio', det.studios);
  firms('network', det.networks);
  return plan;
}

/** O banco já está igual ao plano (ligações, ordem, personagem, nome e imagem)? Então o refresh não grava nada. */
export async function linksMatch(tx: Tx, titleId: number, plan: LinksPlan): Promise<boolean> {
  const [credits, companies] = await Promise.all([
    tx.titleCredit.findMany({ where: { titleId }, include: { person: true } }),
    tx.titleCompany.findMany({ where: { titleId }, include: { company: true } }),
  ]);
  const have = [
    ...credits.map((c) => `p|${c.role}|${c.person.tmdbId}|${c.person.name}|${c.person.photoPath}|${c.character}|${c.position}`),
    ...companies.map((c) => `c|${c.kind}|${c.company.tmdbId}|${c.company.name}|${c.company.logoPath}|${c.position}`),
  ].sort();
  const want = [
    ...plan.credits.map((c) => `p|${c.role}|${c.tmdbId}|${plan.people.get(c.tmdbId)!.name}|${plan.people.get(c.tmdbId)!.image}|${c.character}|${c.position}`),
    ...plan.companyLinks.map((c) => `c|${c.kind}|${c.tmdbId}|${plan.companies.get(c.tmdbId)!.name}|${plan.companies.get(c.tmdbId)!.image}|${c.position}`),
  ].sort();
  return have.length === want.length && have.every((k, i) => k === want[i]);
}

/**
 * Acha ou cria cada pessoa e cada empresa pelo id do TMDB (nome e imagem acompanham o TMDB) e devolve id do TMDB → nosso id.
 * Chame fora da transação: a criação que perde a corrida do único (P2002) relê a que o outro pedido criou (ver `ensureTags`).
 */
export async function ensureLinked(db: Tx, plan: LinksPlan): Promise<{ people: Map<number, number>; companies: Map<number, number> }> {
  const people = new Map<number, number>();
  for (const [tmdbId, { name, image }] of plan.people) {
    const data = { name, photoPath: image };
    const now = new Date();
    let row = await db.person.findUnique({ where: { tmdbId } });
    if (!row) {
      try {
        row = await db.person.create({ data: { tmdbId, ...data, createdAt: now, updatedAt: now } });
      } catch (err) {
        if (!isUniqueViolation(err)) throw err;
        row = await db.person.findUniqueOrThrow({ where: { tmdbId } });
      }
    }
    if (row.name !== name || row.photoPath !== image) row = await db.person.update({ where: { id: row.id }, data: { ...data, updatedAt: now } });
    people.set(tmdbId, row.id);
  }
  const companies = new Map<number, number>();
  for (const [tmdbId, { name, image }] of plan.companies) {
    const data = { name, logoPath: image };
    const now = new Date();
    let row = await db.company.findUnique({ where: { tmdbId } });
    if (!row) {
      try {
        row = await db.company.create({ data: { tmdbId, ...data, createdAt: now, updatedAt: now } });
      } catch (err) {
        if (!isUniqueViolation(err)) throw err;
        row = await db.company.findUniqueOrThrow({ where: { tmdbId } });
      }
    }
    if (row.name !== name || row.logoPath !== image) row = await db.company.update({ where: { id: row.id }, data: { ...data, updatedAt: now } });
    companies.set(tmdbId, row.id);
  }
  return { people, companies };
}

/** Troca os créditos e as empresas do título pelas do plano (`ids` vem de `ensureLinked`). */
export async function replaceLinks(tx: Tx, titleId: number, plan: LinksPlan, ids: Awaited<ReturnType<typeof ensureLinked>>): Promise<void> {
  await clearLinks(tx, titleId);
  if (plan.credits.length)
    await tx.titleCredit.createMany({ data: plan.credits.map((c) => ({ titleId, personId: ids.people.get(c.tmdbId)!, role: c.role, character: c.character, position: c.position })) });
  if (plan.companyLinks.length)
    await tx.titleCompany.createMany({ data: plan.companyLinks.map((c) => ({ titleId, companyId: ids.companies.get(c.tmdbId)!, kind: c.kind, position: c.position })) });
}

/** Sem vínculo com o TMDB não há de onde vir: apaga créditos e empresas do título (pessoas e empresas ficam no banco). */
export async function clearLinks(tx: Tx, titleId: number): Promise<void> {
  await tx.titleCredit.deleteMany({ where: { titleId } });
  await tx.titleCompany.deleteMany({ where: { titleId } });
}

const person = (p: { id: number; tmdbId: number; name: string; photoPath: string | null }) => ({ id: p.id, tmdbId: p.tmdbId, name: p.name, photoUrl: imageUrl(p.photoPath) });
const company = (c: { id: number; tmdbId: number; name: string; logoPath: string | null }) => ({ id: c.id, tmdbId: c.tmdbId, name: c.name, logoUrl: imageUrl(c.logoPath) });

/** `credits` e `companies` do detalhe do título, na ordem gravada. */
export async function linksOfTitle(tx: Tx, titleId: number) {
  const [credits, companies] = await Promise.all([
    tx.titleCredit.findMany({ where: { titleId }, include: { person: true }, orderBy: [{ position: 'asc' }, { id: 'asc' }] }),
    tx.titleCompany.findMany({ where: { titleId }, include: { company: true }, orderBy: [{ position: 'asc' }, { id: 'asc' }] }),
  ]);
  const people = (role: Role) => credits.filter((c) => c.role === role).map((c) => person(c.person));
  const firms = (kind: Kind) => companies.filter((c) => c.kind === kind).map((c) => company(c.company));
  return {
    credits: { directors: people('director'), creators: people('creator'), cast: credits.filter((c) => c.role === 'cast').map((c) => ({ ...person(c.person), character: c.character })) },
    companies: { studios: firms('studio'), networks: firms('network') },
  };
}

export function peopleRoutes(app: FastifyInstance): void {
  const typed = app.withTypeProvider<ZodTypeProvider>();
  typed.get(routes.getPerson.path, { schema: { params: routes.getPerson.params, response: { 200: routes.getPerson.response } } }, async (req) => {
    const row = await app.db.person.findUnique({ where: { id: req.params.id } });
    if (!row) throw new AppError('NOT_FOUND', 'Pessoa não encontrada', 404);
    return person(row);
  });
}
