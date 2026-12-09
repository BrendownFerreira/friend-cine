import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { FastifyInstance } from 'fastify';
import { buildApp, type BuildAppOptions } from '../../src/app.js';
import { catalogPlugin, type CatalogOptions } from '../../src/catalog/plugin.js';
import { loadConfig } from '../../src/config.js';
import type { Db } from '../../src/db/index.js';
import { genreId } from '../../src/catalog/genres.js';
import { fold } from '../../src/catalog/titles.js';
import { accountSession } from '../auth.helpers.js';
import { novoBancoTeste } from '../db.helpers.js';

const opened: FastifyInstance[] = [];

/** Fecha os apps abertos por makeApp (a pasta temporária sai junto); chame em afterEach. */
export async function closeApps() {
  await Promise.all(opened.splice(0).map((a) => a.close()));
}

/** `actorHeaders`: o cookie de uma sessão de admin (todas as permissões) com o nome mostrado "Ana", o autor das atividades. */
export interface TestApp { app: FastifyInstance; db: Db; dataDir: string; actorHeaders: Record<string, string>; accountId: number }

export async function makeApp(opts: CatalogOptions = {}, env: Record<string, string> = {}, appOptions: Partial<BuildAppOptions> = {}): Promise<TestApp> {
  const dataDir = mkdtempSync(path.join(tmpdir(), 'fc-catalog-'));
  const { db, config: dbConfig } = await novoBancoTeste();
  // a config da API é a do ambiente de teste, mas com o banco que novoBancoTeste abriu
  const { DB_DRIVER, DB_HOST, DB_PORT, DB_USER, DB_PASSWORD, DB_NAME, DB_FILE } = dbConfig;
  const config = { ...loadConfig({ DATA_DIR: dataDir, LOG_LEVEL: 'silent', ...env }), DB_DRIVER, DB_HOST, DB_PORT, DB_USER, DB_PASSWORD, DB_NAME, DB_FILE };
  const app = await buildApp({ config, db, ...appOptions });
  app.addHook('onClose', async () => {
    await db.$disconnect();
    rmSync(dataDir, { recursive: true, force: true });
  });
  await app.register(catalogPlugin, opts);
  opened.push(app);
  const { headers: actorHeaders, accountId } = await accountSession(app, db, { username: 'ana', displayName: 'Ana' });
  return { app, db, dataDir, actorHeaders, accountId };
}

/** Cria fonte original + as 5 versões (`original` no estado dado, ligada à fonte; as demais `off`). */
async function seedPlayable(db: Db, titleId: number, episodeId: number | null, state: string) {
  const t = new Date();
  const { id: playableId } = await db.playable.create({ data: { titleId, episodeId, createdAt: t, updatedAt: t } });
  const { id: sourceId } = await db.source.create({
    data: { playableId, role: 'original', path: `originals/${playableId}/1.mkv`, size: 1n, createdAt: t, updatedAt: t },
  });
  for (const slot of ['original', '2160p', '1080p', '720p', '360p'])
    await db.version.create({
      data: {
        playableId, slot, state: slot === 'original' ? state : 'off', sourceId: slot === 'original' ? sourceId : null,
        createdAt: t, updatedAt: t,
      },
    });
  return { playableId, sourceId };
}

/** `genres`: nomes; o gênero de mesmo nome (da semente ou já criado) ou um novo em pt-BR. */
export interface SeedMovieOpts { name?: string; kind?: 'movie' | 'other'; year?: number | null; genres?: string[]; posterPath?: string | null; state?: string }
export async function seedMovie(db: Db, o: SeedMovieOpts = {}) {
  const t = new Date();
  const name = o.name ?? 'Duna';
  const genreIds = [];
  for (const g of o.genres ?? []) genreIds.push(await genreId(db, g));
  const { id: titleId } = await db.title.create({
    data: {
      kind: o.kind ?? 'movie', name, nameFold: fold(name), year: o.year === undefined ? 2021 : o.year,
      posterPath: o.posterPath ?? null, createdAt: t, updatedAt: t,
      genres: { create: genreIds.map((id, position) => ({ position, genreId: id })) },
    },
  });
  return { titleId, ...(await seedPlayable(db, titleId, null, o.state ?? 'queued')) };
}

export interface SeedEpisodeOpts { titleId?: number; season?: number; episode?: number; name?: string; kind?: 'series'; state?: string; withPlayable?: boolean }
/** Cria (ou reaproveita) título, temporada e episódio; com `withPlayable: false` o episódio fica sem vídeo. */
export async function seedEpisode(db: Db, o: SeedEpisodeOpts = {}) {
  const t = new Date();
  const name = o.name ?? 'Dark';
  const titleId = o.titleId ?? (await db.title.create({
    data: { kind: o.kind ?? 'series', name, nameFold: fold(name), year: 2020, createdAt: t, updatedAt: t },
  })).id;
  const number = o.season ?? 1;
  const seasonId = (await db.season.findUnique({ where: { titleId_number: { titleId, number } } }))?.id
    ?? (await db.season.create({ data: { titleId, number, createdAt: t, updatedAt: t } })).id;
  const { id: episodeId } = await db.episode.create({ data: { seasonId, number: o.episode ?? 1, createdAt: t, updatedAt: t } });
  const playable = o.withPlayable === false ? null : await seedPlayable(db, titleId, episodeId, o.state ?? 'queued');
  return { titleId, seasonId, episodeId, playableId: playable?.playableId ?? null, sourceId: playable?.sourceId ?? null };
}

/** Cria um arquivo falso em DATA_DIR (ex.: media/1/1/poster.jpg). */
export function touch(dataDir: string, rel: string) {
  const abs = path.join(dataDir, rel);
  mkdirSync(path.dirname(abs), { recursive: true });
  writeFileSync(abs, 'x');
}
