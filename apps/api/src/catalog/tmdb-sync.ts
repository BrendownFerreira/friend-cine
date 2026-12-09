import { routes } from '@friend-cine/shared';
import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { recordActivity } from '../activity.js';
import { actorOf } from '../auth/guard.js';
import type { Db } from '../db/index.js';
import { AppError } from '../errors.js';
import type { TmdbClient, TmdbEpisode, TmdbSeason } from '../tmdb/client.js';
import { orConflict, retryOnConflict } from './conflict.js';
import { imageRel } from './titles.js';
import type { Actor } from '../actor.js';

export interface SyncResult { seasonsCreated: number; seasonsUpdated: number; episodesCreated: number; episodesUpdated: number }

// 8 colunas por episódio: 500 linhas ficam bem abaixo do limite de parâmetros do MariaDB e do SQLite
const BATCH = 500;

// só a imagem é pulada quando o caminho vem fora do formato; o resto da temporada ou do episódio é gravado
const image = (path: string | null): string | null => {
  try {
    return imageRel(path, 'w500');
  } catch {
    return null;
  }
};

const notFound = (err: unknown) => err instanceof AppError && err.status === 404;

/** A temporada em pt-BR, com o vazio completado pelo inglês (uma chamada a mais, só se algo estiver vazio). `null`: o TMDB não a tem. */
async function readSeason(tmdb: TmdbClient, tmdbId: number, number: number): Promise<TmdbSeason | null> {
  let pt: TmdbSeason;
  try {
    pt = await tmdb.season(tmdbId, number);
  } catch (err) {
    if (notFound(err)) return null; // listada em /tv/{id}, mas sem dados: pula a temporada
    throw err;
  }
  if (pt.name && pt.overview && pt.episodes.every((e) => e.name && e.overview)) return pt;
  let en: TmdbSeason;
  try {
    en = await tmdb.season(tmdbId, number, 'en-US');
  } catch (err) {
    if (notFound(err)) return pt;
    throw err;
  }
  const inEnglish = new Map(en.episodes.map((e) => [e.number, e]));
  return {
    ...pt,
    name: pt.name ?? en.name,
    overview: pt.overview ?? en.overview,
    episodes: pt.episodes.map((e) => ({ ...e, name: e.name ?? inEnglish.get(e.number)?.name ?? null, overview: e.overview ?? inEnglish.get(e.number)?.overview ?? null })),
  };
}

const episodeData = (e: TmdbEpisode) => ({ name: e.name, overview: e.overview, stillPath: image(e.stillPath), airDate: e.airDate });

/** O que o TMDB gravaria sobre a linha atual: o TMDB sem texto não apaga o que já existe; imagem e data seguem o TMDB. */
const merged = <T extends { name: string | null; overview: string | null }>(cur: T, next: T): T => ({ ...next, name: next.name ?? cur.name, overview: next.overview ?? cur.overview });
const same = <T extends object>(a: T, b: T): boolean => (Object.keys(a) as (keyof T)[]).every((k) => a[k] === b[k]);

/**
 * Uma transação só, enxuta (anime tem centenas de episódios; o teto da transação é 15 s): a rede já foi lida antes dela.
 * Só regrava a linha cujo valor muda (cada comando paga uma ida e volta ao banco), e só então conta como atualizada.
 */
function write(db: Db, titleId: number, seasons: TmdbSeason[], actor: Actor): Promise<SyncResult> {
  return db.$transaction(async (tx) => {
    const result: SyncResult = { seasonsCreated: 0, seasonsUpdated: 0, episodesCreated: 0, episodesUpdated: 0 };
    const local = new Map((await tx.season.findMany({ where: { titleId }, select: { id: true, number: true, name: true, overview: true, posterPath: true } })).map((s) => [s.number, s]));
    const now = new Date();
    for (const s of seasons) {
      const data = { name: s.name, overview: s.overview, posterPath: image(s.posterPath) };
      const cur = local.get(s.number);
      let seasonId: number;
      if (!cur) {
        seasonId = (await tx.season.create({ data: { titleId, number: s.number, ...data, createdAt: now, updatedAt: now }, select: { id: true } })).id;
        result.seasonsCreated++;
      } else {
        seasonId = cur.id;
        const atual = { name: cur.name, overview: cur.overview, posterPath: cur.posterPath };
        const next = merged(atual, data);
        if (!same(next, atual)) {
          await tx.season.update({ where: { id: seasonId }, data: { ...next, updatedAt: now } });
          result.seasonsUpdated++;
        }
      }
      // temporada nova nasce antes dos episódios (chave estrangeira); depois, um achar, um createMany e um update só por linha que muda
      const episodes = [...new Map(s.episodes.map((e) => [e.number, e])).values()];
      const have = new Map((await tx.episode.findMany({ where: { seasonId }, select: { id: true, number: true, name: true, overview: true, stillPath: true, airDate: true } })).map((e) => [e.number, e]));
      const fresh = episodes.filter((e) => !have.has(e.number));
      for (let i = 0; i < fresh.length; i += BATCH)
        await tx.episode.createMany({ data: fresh.slice(i, i + BATCH).map((e) => ({ seasonId, number: e.number, ...episodeData(e), createdAt: now, updatedAt: now })) });
      for (const e of episodes) {
        const row = have.get(e.number);
        if (!row) continue;
        const { id, name, overview, stillPath, airDate } = row;
        const atual = { name, overview, stillPath, airDate };
        const next = merged(atual, episodeData(e));
        if (same(next, atual)) continue;
        await tx.episode.update({ where: { id }, data: { ...next, updatedAt: now } });
        result.episodesUpdated++;
      }
      result.episodesCreated += fresh.length;
    }
    // a atividade só vale se algo foi criado ou mudou: a sincronização repetida, sem novidade no TMDB, não deixa rastro
    if (result.seasonsCreated + result.seasonsUpdated + result.episodesCreated + result.episodesUpdated > 0)
      await recordActivity(tx, {
        actor, entity: 'title', entityId: titleId, action: 'update', before: null, after: result, summary: 'Temporadas e episódios atualizados pelo TMDB',
      });
    return result;
  });
}

async function run(db: Db, tmdb: TmdbClient, titleId: number, actor: Actor): Promise<SyncResult> {
  const title = await db.title.findUnique({ where: { id: titleId }, select: { kind: true, tmdbId: true, tmdbKind: true } });
  if (!title) throw new AppError('NOT_FOUND', 'Título não encontrado', 404);
  if (title.kind !== 'series' || title.tmdbKind !== 'tv' || title.tmdbId === null) throw new AppError('CONFLICT', 'Este título não tem série do TMDB', 409);
  const { tmdbId } = title;

  // tudo é lido antes da transação: o TMDB fora (503) não deixa nada gravado, e a transação não espera a rede
  const hasSpecials = (await db.season.count({ where: { titleId, number: 0 } })) > 0;
  const numbers = [...new Set((await tmdb.tvSeasons(tmdbId)).map((s) => s.number))].filter((n) => n !== 0 || hasSpecials);
  const seasons: TmdbSeason[] = [];
  for (const n of numbers) {
    const s = await readSeason(tmdb, tmdbId, n);
    if (s) seasons.push(s);
  }
  // sem nada lido ("sem temporadas" não quer dizer "a série não tem temporadas"): não há o que gravar
  if (!seasons.length) return { seasonsCreated: 0, seasonsUpdated: 0, episodesCreated: 0, episodesUpdated: 0 };

  // dois pedidos na mesma temporada nova (ou o classify no meio da sincronização): o segundo esbarra na unicidade (P2002) ou num
  // deadlock (P2034) e a transação volta inteira; repetir, com espera, já enxerga o que o primeiro criou (como em incoming.ts)
  return orConflict('Outro pedido mexeu no mesmo item; tente de novo', () => retryOnConflict(() => write(db, titleId, seasons, actor)));
}

// shortcut: guarda por processo, serve enquanto a API é um processo só
const running = new Map<number, Promise<SyncResult>>();

/**
 * Traz do TMDB todas as temporadas e episódios da série e grava numa transação; o TMDB troca o que foi escrito à mão e nada é
 * apagado. "Atualizado" conta só a linha que já existia e mudou de valor; sem nenhuma criação nem mudança, nada é gravado, nem a
 * atividade. Se já há sincronização do título rodando,
 * devolve a mesma promessa (o classify em lote não dispara uma por arquivo; o botão espera a que roda).
 */
export function syncSeasons(db: Db, tmdb: TmdbClient, titleId: number, actor: Actor): Promise<SyncResult> {
  const current = running.get(titleId);
  if (current) return current;
  const promise = run(db, tmdb, titleId, actor).finally(() => running.delete(titleId));
  running.set(titleId, promise);
  return promise;
}

export function tmdbSyncRoutes(app: FastifyInstance, tmdb: TmdbClient): void {
  const typed = app.withTypeProvider<ZodTypeProvider>();
  const r = routes.syncTitleTmdb;
  typed.post(r.path, { config: { permission: 'catalog.write' }, schema: { params: r.params, response: { 200: r.response } } }, async (req) => {
    const actor = actorOf(req);
    return syncSeasons(app.db, tmdb, req.params.id, actor);
  });
}
