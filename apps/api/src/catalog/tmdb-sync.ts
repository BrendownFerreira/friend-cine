import { routes } from '@friend-cine/shared';
import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { recordActivity } from '../activity.js';
import { requireActor } from '../actor.js';
import type { Db } from '../db/index.js';
import { AppError } from '../errors.js';
import type { TmdbClient, TmdbEpisode, TmdbSeason } from '../tmdb/client.js';
import { isUniqueViolation, isWriteConflict, orConflict } from './conflict.js';
import { imageRel } from './titles.js';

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
const episodeUpdate = (e: TmdbEpisode) => ({ ...episodeData(e), name: e.name ?? undefined, overview: e.overview ?? undefined });

/** Uma transação só, enxuta (anime tem centenas de episódios; o teto da transação é 15 s): a rede já foi lida antes dela. */
function write(db: Db, titleId: number, seasons: TmdbSeason[], actor: string): Promise<SyncResult> {
  return db.$transaction(async (tx) => {
    const result: SyncResult = { seasonsCreated: 0, seasonsUpdated: 0, episodesCreated: 0, episodesUpdated: 0 };
    const local = new Map((await tx.season.findMany({ where: { titleId }, select: { id: true, number: true } })).map((s) => [s.number, s.id]));
    const now = new Date();
    for (const s of seasons) {
      const data = { name: s.name, overview: s.overview, posterPath: image(s.posterPath) };
      // o TMDB sem texto não apaga o que já existe (`undefined` não mexe no campo); imagem e data seguem o TMDB
      const keepText = { name: s.name ?? undefined, overview: s.overview ?? undefined };
      let seasonId = local.get(s.number);
      if (seasonId === undefined) {
        seasonId = (await tx.season.create({ data: { titleId, number: s.number, ...data, createdAt: now, updatedAt: now }, select: { id: true } })).id;
        result.seasonsCreated++;
      } else {
        await tx.season.update({ where: { id: seasonId }, data: { ...data, ...keepText, updatedAt: now } });
        result.seasonsUpdated++;
      }
      // temporada nova nasce antes dos episódios (chave estrangeira); depois, um achar, um createMany e um update por linha existente
      const episodes = [...new Map(s.episodes.map((e) => [e.number, e])).values()];
      const have = new Map((await tx.episode.findMany({ where: { seasonId }, select: { id: true, number: true } })).map((e) => [e.number, e.id]));
      const fresh = episodes.filter((e) => !have.has(e.number));
      for (let i = 0; i < fresh.length; i += BATCH)
        await tx.episode.createMany({ data: fresh.slice(i, i + BATCH).map((e) => ({ seasonId, number: e.number, ...episodeData(e), createdAt: now, updatedAt: now })) });
      for (const e of episodes) {
        const id = have.get(e.number);
        if (id !== undefined) await tx.episode.update({ where: { id }, data: { ...episodeUpdate(e), updatedAt: now } });
      }
      result.episodesCreated += fresh.length;
      result.episodesUpdated += episodes.length - fresh.length;
    }
    // chega aqui com ao menos uma temporada lida, então alguma contagem é maior que zero (o caso vazio sai antes, sem atividade)
    await recordActivity(tx, {
      actor, entity: 'title', entityId: titleId, action: 'update', before: null, after: result, summary: 'Temporadas e episódios atualizados pelo TMDB',
    });
    return result;
  });
}

async function run(db: Db, tmdb: TmdbClient, titleId: number, actor: string): Promise<SyncResult> {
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

  // dois pedidos na mesma temporada nova: o segundo esbarra na unicidade (P2002) ou num deadlock (P2034) e a transação volta inteira;
  // repetir uma vez já enxerga o que o primeiro criou (como em incoming.ts)
  const attempt = () => write(db, titleId, seasons, actor);
  return orConflict('Outro pedido mexeu no mesmo item; tente de novo', () =>
    attempt().catch((err: unknown) => (isUniqueViolation(err) || isWriteConflict(err) ? attempt() : Promise.reject(err))));
}

// shortcut: guarda por processo, serve enquanto a API é um processo só
const running = new Map<number, Promise<SyncResult>>();

/**
 * Traz do TMDB todas as temporadas e episódios da série e grava numa transação; o TMDB troca o que foi escrito à mão e nada é
 * apagado. "Atualizado" conta a linha que já existia, mesmo sem mudança de valor. Se já há sincronização do título rodando,
 * devolve a mesma promessa (o classify em lote não dispara uma por arquivo; o botão espera a que roda).
 */
export function syncSeasons(db: Db, tmdb: TmdbClient, titleId: number, actor: string): Promise<SyncResult> {
  const current = running.get(titleId);
  if (current) return current;
  const promise = run(db, tmdb, titleId, actor).finally(() => running.delete(titleId));
  running.set(titleId, promise);
  return promise;
}

export function tmdbSyncRoutes(app: FastifyInstance, tmdb: TmdbClient): void {
  const typed = app.withTypeProvider<ZodTypeProvider>();
  const r = routes.syncTitleTmdb;
  typed.post(r.path, { schema: { params: r.params, response: { 200: r.response } } }, async (req) => {
    const actor = requireActor(req);
    return syncSeasons(app.db, tmdb, req.params.id, actor);
  });
}
