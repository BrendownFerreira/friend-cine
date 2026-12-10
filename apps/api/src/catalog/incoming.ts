import { parseImdbId, routes, SUBTITLE_MAX_BYTES, type IncomingFileSchema, type TorrentOrigin } from '@friend-cine/shared';
import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { mkdirSync, renameSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import path from 'node:path';
import type { z } from 'zod';
import type { Prisma } from '../generated/mysql/client.js';
import { recordActivity } from '../activity.js';
import { actorOf } from '../auth/guard.js';
import { AppError } from '../errors.js';
import { orConflict, retryOnConflict } from './conflict.js';
import { toPlayable } from './mappers.js';
import type { CatalogContext } from './plugin.js';
import { suggestionFromMatch } from './incoming-store.js';
import { originalDestination } from './originals.js';
import { resolveInside } from './paths.js';
import { VIDEO_EXT } from './scanner.js';
import { resolveGenres } from './genres.js';
import { ensureTags } from './tags.js';
import { completeTitleFromTmdb, refreshTitleTmdb } from './tmdb-refresh.js';
import { safeTorrentPath } from '../torrent/files.js';
import { settleLeftovers } from '../torrent/leftovers.js';
import { buildMagnet } from '../torrent/magnet.js';
import { linkSource, sizeMatches, upsertRef } from '../torrent/refs.js';
import { readTorrentSubtitle } from '../torrent/subtitle-input.js';
import { languageFromName, pairSubtitles } from '../torrent/subtitles.js';
import { syncSeasons } from './tmdb-sync.js';
import { checkTitleRefs, insertTitle } from './titles.js';

// o caminho no servidor não sai pela API (nem pela atividade)
const incomingInfo = (r: { id: number; originalName: string; size: bigint }) => ({ id: r.id, filename: r.originalName, size: Number(r.size) });

const SLOTS = ['2160p', '1080p', '720p', '360p'] as const;

type Incoming = z.infer<typeof IncomingFileSchema>;
type Suggestion = Incoming['suggestion'];
type Existing = Incoming['existing'];

export function incomingRoutes(app: FastifyInstance, ctx: CatalogContext) {
  const { db, dataDir } = ctx;
  const typed = app.withTypeProvider<ZodTypeProvider>();
  /** O arquivo de torrent ligado ao item da Entrada; tem de ser lido ANTES de apagar a linha (o `incoming_id` vira nulo junto). */
  const torrentFileOf = (incomingId: number) => db.torrentFile.findFirst({
    where: { incomingId },
    select: { id: true, torrentId: true, fileIndex: true, path: true, size: true, torrent: { select: { infoHash: true, name: true, magnet: true, origin: true } } },
  });
  const torrentOf = async (incomingId: number) => (await torrentFileOf(incomingId))?.torrentId ?? null;
  /** Legendas que valem para ligar: escolhidas, destravadas, até 2 MB e com nome seguro. */
  const usableSubtitle = (f: { kind: string; chosen: number; lockedReason: string | null; size: bigint; path: string }) =>
    f.kind === 'subtitle' && f.chosen !== 0 && f.lockedReason === null && f.size <= BigInt(SUBTITLE_MAX_BYTES) && safeTorrentPath(f.path);
  const baseName = (p: string) => p.slice(p.lastIndexOf('/') + 1);
  /** As legendas do torrent a ligar no classify: as do par (ids omitidos) ou exatamente as pedidas (sem repetir). */
  const pickSubtitles = async (link: { id: number; torrentId: number } | null, wanted: number[] | undefined) => {
    const notFromHere = () => new AppError('VALIDATION', 'Legenda que não é deste torrent', 400);
    const ids = wanted && [...new Set(wanted)];
    if (!link) {
      if (ids?.length) throw notFromHere();
      return [];
    }
    if (ids?.length === 0) return [];
    const files = await db.torrentFile.findMany({
      where: { torrentId: link.torrentId, kind: { in: ['video', 'subtitle'] }, chosen: { not: 0 } },
      select: { id: true, path: true, size: true, kind: true, chosen: true, lockedReason: true },
      orderBy: { fileIndex: 'asc' },
    });
    const subs = files.filter(usableSubtitle);
    if (ids) {
      const byId = new Map(subs.map((s) => [s.id, s]));
      return ids.map((id) => byId.get(id) ?? (() => { throw notFromHere(); })());
    }
    const videos = files.filter((f) => f.kind === 'video');
    const paired = new Set(pairSubtitles(videos.map((v) => ({ id: v.id, name: v.path })), subs.map((s) => ({ id: s.id, name: s.path }))).get(link.id) ?? []);
    return subs.filter((s) => paired.has(s.id));
  };
  /** Depois do descarte/classify: limpa a pasta do torrent se nada mais espera nela (nunca lança). */
  const settle = (torrentId: number | null) => (torrentId === null ? undefined : settleLeftovers(db, dataDir, torrentId, app.log));
  const mustIncoming = async (id: number) => {
    const row = await db.incomingFile.findUnique({ where: { id } });
    if (!row) throw new AppError('NOT_FOUND', 'Arquivo da entrada não encontrado', 404);
    return row;
  };

  /**
   * O título do acervo com o mesmo TMDB de cada sugestão (o de menor id) e se o episódio sugerido já tem original.
   * Em lote: uma consulta de títulos e uma de episódios com arquivo por listagem, ligadas em memória.
   */
  const existingFor = async (suggestions: Suggestion[]): Promise<Existing[]> => {
    const tmdbIds = [...new Set(suggestions.flatMap((s) => (s.tmdb ? [s.tmdb.tmdbId] : [])))];
    if (!tmdbIds.length) return suggestions.map(() => null);
    const titles = await db.title.findMany({ where: { tmdbId: { in: tmdbIds } }, orderBy: { id: 'asc' }, select: { id: true, name: true, kind: true, tmdbId: true, tmdbKind: true } });
    const byTmdb = new Map<string, (typeof titles)[number]>();
    for (const t of titles) if (!byTmdb.has(`${t.tmdbKind}:${t.tmdbId}`)) byTmdb.set(`${t.tmdbKind}:${t.tmdbId}`, t);
    const hit = suggestions.map((s) => (s.tmdb ? byTmdb.get(`${s.tmdb.tmdbKind}:${s.tmdb.tmdbId}`) : undefined));
    const withEpisode = suggestions.flatMap((s, i) => (hit[i] && s.season !== null && s.episode !== null ? [{ s, titleId: hit[i]!.id }] : []));
    const files = withEpisode.length
      ? await db.playable.findMany({
          where: {
            titleId: { in: [...new Set(withEpisode.map((x) => x.titleId))] },
            sources: { some: { role: 'original' } },
            // superconjunto barato (série longa não traz todos os episódios): a ligação exata é a de baixo
            episode: { number: { in: withEpisode.map((x) => x.s.episode!) }, season: { number: { in: withEpisode.map((x) => x.s.season!) } } },
          },
          select: { titleId: true, episode: { select: { number: true, season: { select: { number: true } } } } },
        })
      : [];
    const withFile = new Set(files.map((p) => `${p.titleId}:${p.episode!.season.number}:${p.episode!.number}`));
    return suggestions.map((s, i) => {
      const t = hit[i];
      return t ? { titleId: t.id, name: t.name, kind: t.kind as NonNullable<Existing>['kind'], episodeHasFile: withFile.has(`${t.id}:${s.season}:${s.episode}`) } : null;
    });
  };

  /**
   * O torrent de cada item (quando veio de um) e as legendas escolhidas dele. Em lote: uma consulta de torrents, com só os
   * vídeos e as legendas escolhidos de cada um; o pareamento é feito em memória, uma vez por torrent.
   */
  const torrentsFor = async (incomingIds: number[]): Promise<Map<number, Incoming['torrent']>> => {
    const out = new Map<number, Incoming['torrent']>();
    if (!incomingIds.length) return out;
    const torrents = await db.torrent.findMany({
      where: { files: { some: { incomingId: { in: incomingIds } } } },
      select: {
        id: true, name: true,
        files: {
          where: { kind: { in: ['video', 'subtitle'] }, chosen: { not: 0 } },
          select: { id: true, path: true, size: true, kind: true, chosen: true, lockedReason: true, usedIn: true, incomingId: true },
          orderBy: { fileIndex: 'asc' },
        },
      },
    });
    for (const t of torrents) {
      const videos = t.files.filter((f) => f.kind === 'video');
      const subs = t.files.filter(usableSubtitle);
      const pairs = pairSubtitles(videos.map((v) => ({ id: v.id, name: v.path })), subs.map((s) => ({ id: s.id, name: s.path })));
      for (const v of videos) {
        if (v.incomingId === null) continue;
        const paired = new Set(pairs.get(v.id) ?? []);
        out.set(v.incomingId, {
          id: t.id, name: t.name,
          subtitles: subs.map((s) => ({
            fileId: s.id, name: baseName(s.path), language: languageFromName(s.path), size: Number(s.size), paired: paired.has(s.id), usedIn: s.usedIn,
          })),
        });
      }
    }
    return out;
  };

  /** Os itens como a listagem os devolve: sugestão, título do acervo com o mesmo TMDB e o torrent de origem. */
  const itemsOf = async (parsed: { r: Awaited<ReturnType<typeof mustIncoming>>; suggestion: Suggestion }[]): Promise<Incoming[]> => {
    const existing = await existingFor(parsed.map((x) => x.suggestion));
    const torrents = await torrentsFor(parsed.map((x) => x.r.id));
    return parsed.map(({ r, suggestion }, i) => ({
      id: r.id, filename: r.originalName, size: Number(r.size), suggestedKind: r.suggestedKind as Incoming['suggestedKind'], suggestion,
      existing: existing[i]!, torrent: torrents.get(r.id) ?? null, createdAt: r.createdAt.toISOString(),
    }));
  };

  typed.get(routes.listIncoming.path, {
    config: { permission: 'incoming.manage' },
    schema: { querystring: routes.listIncoming.query, response: { 200: routes.listIncoming.response } },
  }, async (req) => {
    const { page, pageSize } = req.query;
    const n = await db.incomingFile.count();
    const rows = await db.incomingFile.findMany({ orderBy: { id: 'asc' }, take: pageSize, skip: (page - 1) * pageSize });
    const parsed = rows.map((r) => ({ r, suggestion: r.suggestion as unknown as z.infer<typeof IncomingFileSchema>['suggestion'] }));
    const pending = parsed.filter((x) => x.suggestion.tmdb === null && ctx.tmdb.available && x.suggestion.title.trim() !== '');
    // depois da primeira falha de rede/5xx o TMDB não é mais consultado nesta listagem
    let down = false;
    let next = 0;
    const worker = async () => {
      while (!down && next < pending.length) {
        const { r, suggestion } = pending[next++]!;
        try {
          const [first] = await ctx.tmdb.search(suggestion.title, {
            kind: r.suggestedKind === 'movie' || r.suggestedKind === 'other' ? 'movie' : 'tv',
            year: suggestion.year ?? undefined,
          });
          if (first) {
            suggestion.tmdb = first;
            // a linha pode ter sido classificada ou descartada durante o await: o path confere que é a mesma
            await db.incomingFile.updateMany({
              where: { id: r.id, path: r.path },
              data: { suggestion: suggestion as Prisma.InputJsonValue, updatedAt: new Date() },
            });
          }
        } catch (err) {
          if (err instanceof AppError && err.code === 'TMDB_UNAVAILABLE') down = true;
          req.log.warn({ err, id: r.id }, 'TMDB indisponível ao sugerir título da entrada');
        }
      }
    };
    await Promise.all(Array.from({ length: Math.min(4, pending.length) }, worker));
    return { items: await itemsOf(parsed), total: n };
  });

  typed.post(routes.identifyIncoming.path, {
    config: { permission: 'incoming.manage' },
    schema: { params: routes.identifyIncoming.params, body: routes.identifyIncoming.body, response: { 200: routes.identifyIncoming.response } },
  }, async (req) => {
    const actor = actorOf(req);
    const row = await mustIncoming(req.params.id);
    const match = await ctx.tmdb.find(parseImdbId(req.body.imdbId)!); // o ImdbRef já garantiu o código
    const from = await db.torrentFile.findFirst({ where: { incomingId: row.id }, select: { torrent: { select: { name: true } } } });
    const texts = [path.posix.basename(path.posix.dirname(row.path)), from?.torrent.name ?? ''];
    const { suggestedKind, suggestion } = suggestionFromMatch(match, row.originalName, { texts, season: null });
    await db.$transaction(async (tx) => {
      // a linha pode ter sido classificada ou descartada durante a busca: o path confere que é a mesma
      const r = await tx.incomingFile.updateMany({
        where: { id: row.id, path: row.path },
        data: { suggestedKind, suggestion: suggestion as unknown as Prisma.InputJsonValue, updatedAt: new Date() },
      });
      if (r.count === 0) throw new AppError('NOT_FOUND', 'Arquivo da entrada não encontrado', 404);
      await recordActivity(tx, {
        actor, entity: 'incoming', entityId: row.id, action: 'update', before: { suggestion: row.suggestion }, after: { suggestion },
        summary: `Arquivo "${row.originalName}" identificado como ${match.tmdb.name} pelo IMDb (${match.imdbId})`,
      });
    });
    const fresh = await mustIncoming(row.id);
    return (await itemsOf([{ r: fresh, suggestion: fresh.suggestion as unknown as Suggestion }]))[0]!;
  });

  typed.post(routes.classifyIncoming.path, {
    config: { permission: 'incoming.manage' },
    schema: { params: routes.classifyIncoming.params, body: routes.classifyIncoming.body, response: { 200: routes.classifyIncoming.response } },
  }, async (req) => {
    const actor = actorOf(req);
    const b = req.body;
    const row = await mustIncoming(req.params.id);
    const link = await torrentFileOf(row.id);
    const fromTorrent = link?.torrentId ?? null;
    const subtitles = await pickSubtitles(link, b.subtitleFileIds); // antes de mexer em qualquer coisa: o 400 não deixa rastro
    // o arquivo é movido dentro da transação; se ela falhar depois (commit), o arquivo volta para a entrada
    let moved = null as { from: string; to: string } | null;
    const classificar = () => db.$transaction(async (tx) => {
      let titleId: number;
      let kind: string;
      if (b.titleId !== undefined) {
        const t = await tx.title.findUnique({ where: { id: b.titleId }, select: { id: true, kind: true } });
        if (!t) throw new AppError('NOT_FOUND', 'Título não encontrado', 404);
        ({ id: titleId, kind } = t);
      } else {
        const n = b.newTitle!;
        // série com o mesmo TMDB já no acervo: o episódio entra nela (lote de episódios classificado como "novo título")
        // shortcut: dois classify simultâneos da mesma série nova ainda criam dois títulos; trava ou único no banco se acontecer
        const same = n.kind === 'series' && n.tmdbId != null && n.tmdbKind != null
          ? await tx.title.findFirst({ where: { tmdbId: n.tmdbId, tmdbKind: n.tmdbKind, kind: 'series' }, orderBy: { id: 'asc' }, select: { id: true, kind: true } })
          : null;
        if (same) ({ id: titleId, kind } = same);
        else {
          kind = n.kind;
          titleId = await insertTitle(tx, n);
        }
      }
      const episodic = kind === 'series';
      if (episodic && (b.seasonNumber == null || b.episodeNumber == null))
        throw new AppError('VALIDATION', 'Informe temporada e episódio', 400);
      const titleName = (await tx.title.findUniqueOrThrow({ where: { id: titleId }, select: { name: true } })).name;
      const now = new Date();

      let episodeId: number | null = null;
      if (episodic) {
        const seasonKey = { titleId, number: b.seasonNumber! };
        const seasonId = (await tx.season.findUnique({ where: { titleId_number: seasonKey }, select: { id: true } }))?.id
          ?? (await tx.season.create({ data: { ...seasonKey, createdAt: now, updatedAt: now }, select: { id: true } })).id;
        const episodeKey = { seasonId, number: b.episodeNumber! };
        episodeId = (await tx.episode.findUnique({ where: { seasonId_number: episodeKey }, select: { id: true } }))?.id
          ?? (await tx.episode.create({ data: { ...episodeKey, createdAt: now, updatedAt: now }, select: { id: true } })).id;
      }
      const existing = await tx.playable.findFirst({ where: { titleId, episodeId } });
      if (existing && await tx.source.findFirst({ where: { playableId: existing.id, role: 'original' }, select: { id: true } }))
        throw new AppError('CONFLICT', 'Esse item já tem arquivo; troque a original pelo editor', 409);
      const playableId = existing?.id
        ?? (await tx.playable.create({ data: { titleId, episodeId, createdAt: now, updatedAt: now }, select: { id: true } })).id;

      const sourceId = (await tx.source.create({
        data: { playableId, role: 'original', path: row.path, size: row.size, createdAt: now, updatedAt: now }, select: { id: true },
      })).id;
      const extOf = (f: string) => path.extname(f).toLowerCase();
      const ext = [row.path, row.originalName].map(extOf).find((e) => VIDEO_EXT.has(e)) ?? '.mkv';
      const destRel = originalDestination(ctx.dataDir, playableId, sourceId, ext);
      await tx.source.update({ where: { id: sourceId }, data: { path: destRel } });

      // a original volta a `queued` com a nova fonte (playable reaproveitado); as demais posições não são tocadas se já existirem
      await tx.version.upsert({
        where: { playableId_slot: { playableId, slot: 'original' } },
        create: { playableId, slot: 'original', state: 'queued', sourceId, createdAt: now, updatedAt: now },
        update: { state: 'queued', origin: null, sourceId, hlsDir: null, error: null, updatedAt: now },
      });
      for (const slot of SLOTS)
        await tx.version.upsert({
          where: { playableId_slot: { playableId, slot } },
          create: { playableId, slot, state: 'off', createdAt: now, updatedAt: now },
          update: {},
        });

      await tx.incomingFile.deleteMany({ where: { id: row.id } });
      const playable = toPlayable(await tx.playable.findUniqueOrThrow({ where: { id: playableId } }));
      await recordActivity(tx, {
        actor, entity: 'incoming', entityId: row.id, action: 'classify', before: incomingInfo(row), after: playable,
        summary: `Arquivo "${row.originalName}" classificado em "${titleName}"`,
      });
      // último passo: se mover falhar, o banco volta
      const from = resolveInside(dataDir, row.path);
      const to = resolveInside(dataDir, destRel);
      try {
        mkdirSync(path.dirname(to), { recursive: true });
        renameSync(from, to);
        moved = { from, to };
      } catch (err) {
        const code = (err as NodeJS.ErrnoException).code;
        if (code === 'ENOENT') throw new AppError('CONFLICT', 'Arquivo não encontrado na entrada', 409);
        if (code === 'EXDEV') throw new AppError('CONFLICT', 'A pasta de entrada está em outro disco; mova o arquivo para dentro de DATA_DIR', 409);
        throw err;
      }
      // referência do torrent de onde o arquivo veio; `verified` pelo tamanho medido já no destino (falha aqui também desfaz o mover)
      if (link) {
        const t = link.torrent;
        const refId = await upsertRef(tx, {
          infoHash: t.infoHash, name: t.name, magnet: t.magnet ?? buildMagnet(t.infoHash, t.name), origin: t.origin as TorrentOrigin, createdBy: actor.name,
        });
        await linkSource(tx, {
          sourceId, refId, fileIndex: link.fileIndex, filePath: link.path, fileSize: link.size, verified: await sizeMatches(dataDir, destRel, link.size), createdBy: actor.name,
        });
      }
      return { playable, sourceId, usedIn: episodic ? `T${b.seasonNumber}:E${b.episodeNumber}` : titleName.slice(0, 255) };
    }).catch((err) => {
      if (moved) {
        try { renameSync(moved.to, moved.from); } catch (e) { req.log.warn({ err: e, path: row.path }, 'Não foi possível devolver o arquivo à entrada após a falha'); }
        moved = null;
      }
      throw err;
    });
    // dois arquivos na mesma temporada nova ao mesmo tempo (ou o classify junto com a sincronização do título): no MariaDB o
    // segundo esbarra na unicidade (P2002) ou num deadlock (P2034) e a transação volta inteira; repetir, com espera, já enxerga o que o primeiro criou
    // gêneros novos do título novo nascem fora da transação (ver ensureTags), depois do 404 dos ids
    if (b.newTitle) await checkTitleRefs(db, b.newTitle);
    if (b.newTitle?.genres) await resolveGenres(db, b.newTitle.genres);
    if (b.newTitle?.tags) await ensureTags(db, b.newTitle.tags);
    const { playable, sourceId, usedIn } = await orConflict('Outro pedido mexeu no mesmo item; tente de novo', () => retryOnConflict(classificar));
    try {
      await ctx.hooks.onSourceCreated?.({ id: sourceId, playableId: playable.id, role: 'original', slot: null });
    } catch (err) {
      req.log.warn({ err, sourceId }, 'Gancho onSourceCreated falhou');
    }
    // legendas do torrent: o classify já valeu, então uma que falha só vira aviso (texto fixo e a mensagem; nunca o erro inteiro,
    // cujo `stderrTail` do FFmpeg traz caminho e trecho do conteúdo)
    if (fromTorrent !== null && ctx.hooks.addSubtitleText) {
      for (const s of subtitles) {
        try {
          const input = await readTorrentSubtitle(resolveInside(dataDir, `torrents/${fromTorrent}`), s.path);
          await ctx.hooks.addSubtitleText(sourceId, input, actor);
          await db.torrentFile.updateMany({ where: { id: s.id }, data: { usedIn } });
        } catch (err) {
          req.log.warn({ torrentId: fromTorrent, fileId: s.id, reason: err instanceof Error ? err.message : 'erro' }, 'Legenda do torrent não ligada');
        }
      }
    }
    await settle(fromTorrent);
    // série do TMDB: traz as temporadas e episódios que faltam, sem a resposta esperar (o classify já valeu; falha só vira aviso)
    const { titleId } = playable;
    try {
      const title = ctx.tmdb.available ? await db.title.findUnique({ where: { id: titleId }, select: { kind: true, tmdbId: true, tmdbKind: true, _count: { select: { credits: true } } } }) : null;
      // título com TMDB (novo ou já no acervo): completa o que está vazio e, se é novo ou ainda sem elenco, traz faixa, nota, elenco e o resto
      // (o editor já pediu os detalhes, então sai do cache); um passo que falha só vira aviso e não impede o outro
      if (title?.tmdbId != null) {
        const refresh = b.newTitle?.tmdbId != null || title._count.credits === 0;
        void completeTitleFromTmdb(db, ctx.tmdb, titleId, actor)
          .catch((err) => req.log.warn({ err, titleId }, 'Completar o título com o TMDB falhou depois do classify'))
          .then(() => refresh ? refreshTitleTmdb(db, ctx.tmdb, titleId, actor, { fresh: false }) : undefined)
          .catch((err) => req.log.warn({ err, titleId }, 'Atualização com o TMDB falhou depois do classify'));
      }
      if (title?.kind === 'series' && title.tmdbKind === 'tv' && title.tmdbId !== null)
        void syncSeasons(db, ctx.tmdb, titleId, actor).catch((err) => req.log.warn({ err, titleId }, 'Sincronização com o TMDB falhou depois do classify'));
    } catch (err) {
      req.log.warn({ err, titleId }, 'Sincronização com o TMDB falhou depois do classify'); // a leitura do título falhou; o episódio já entrou
    }
    return playable;
  });

  typed.delete(routes.discardIncoming.path, {
    config: { permission: 'incoming.manage' },
    schema: { params: routes.discardIncoming.params, response: { 200: routes.discardIncoming.response } },
  }, async (req) => {
    const actor = actorOf(req);
    const row = await mustIncoming(req.params.id);
    // nunca apaga fora das pastas de entrada/originais/torrents, nem arquivo que uma fonte usa
    const outside = () => new AppError('CONFLICT', 'Caminho fora das pastas de entrada; não é possível descartar', 409);
    const prefix = ['importar/', 'incoming/', 'originals/', 'torrents/'].find((p) => row.path.startsWith(p));
    if (!prefix) throw outside();
    try {
      resolveInside(resolveInside(dataDir, prefix.slice(0, -1)), row.path.slice(prefix.length)); // `incoming/../x` não passa
    } catch {
      throw outside();
    }
    const fromTorrent = await torrentOf(row.id);
    await orConflict('Outro pedido mexeu no mesmo item; tente de novo', () => db.$transaction(async (tx) => {
      // apagar a linha vem primeiro (trava e, no MariaDB, evita ler com snapshot velho); 0 linhas: outro descarte ou a classificação já a levou
      if ((await tx.incomingFile.deleteMany({ where: { id: row.id } })).count === 0)
        throw new AppError('NOT_FOUND', 'Arquivo da entrada não encontrado', 404);
      // o 409 desfaz o delete acima
      if (await tx.source.findFirst({ where: { path: row.path }, select: { id: true } }))
        throw new AppError('CONFLICT', 'O arquivo está em uso por uma fonte', 409);
      await recordActivity(tx, {
        actor, entity: 'incoming', entityId: row.id, action: 'discard', before: incomingInfo(row), after: null,
        summary: `Arquivo "${row.originalName}" descartado`,
      });
    }));
    // apaga o arquivo também: senão a varredura de importar/ o traria de volta
    try {
      await rm(resolveInside(dataDir, row.path), { force: true });
    } catch (err) {
      req.log.warn({ err, path: row.path }, 'Não foi possível apagar o arquivo descartado');
    }
    await settle(fromTorrent);
    return { ok: true as const };
  });
}
