import { routes } from '@friend-cine/shared';
import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { rm } from 'node:fs/promises';
import type { z } from 'zod';
import { actorOf } from '../auth/guard.js';
import type { CatalogHooks } from '../catalog/plugin.js';
import { resolveInside } from '../catalog/paths.js';
import { AppError } from '../errors.js';
import { FfmpegError } from '../media/ffmpeg.js';
import { safeTorrentPath } from './files.js';
import { settleLeftovers } from './leftovers.js';
import { realInside } from './real-inside.js';
import { readTorrentSubtitle } from './subtitle-input.js';

const PREFIX = 'torrents/';

/**
 * O caminho da solta dentro de `torrents/`, ou null se a linha do banco aponta para qualquer outro lugar
 * (sem o prefixo, com `..`, `\`, NUL ou controle): nesse caso nada é lido nem apagado.
 */
function insideTorrents(dataDir: string, rel: string): { base: string; sub: string } | null {
  if (!rel.startsWith(PREFIX)) return null;
  const parts = rel.slice(PREFIX.length).split('/');
  if (parts.length < 2 || !safeTorrentPath(parts.join('/'))) return null;
  try {
    // a base é a pasta do torrent (`torrents/<id>`): é dela que o caminho real não pode sair
    const base = resolveInside(resolveInside(dataDir, 'torrents'), parts[0]!);
    const sub = parts.slice(1).join('/');
    resolveInside(base, sub);
    return { base, sub };
  } catch {
    return null;
  }
}

/** Legendas soltas: as que o torrent trouxe e ninguém usou. O caminho do servidor nunca sai nas respostas. */
export function looseSubtitleRoutes(app: FastifyInstance, addSubtitleText: CatalogHooks['addSubtitleText']) {
  const { db } = app;
  const dataDir = app.config.DATA_DIR;
  const r = app.withTypeProvider<ZodTypeProvider>();

  r.get(routes.getLooseSubtitles.path, { config: { permission: 'incoming.manage' }, schema: { response: { 200: routes.getLooseSubtitles.response } } }, async () => {
    const rows = await db.looseSubtitle.findMany({ orderBy: { id: 'asc' }, include: { torrent: { select: { name: true } } } });
    return {
      items: rows.map((s) => ({
        id: s.id, name: s.originalName, language: s.language, size: s.size, torrentName: s.torrent?.name ?? null, createdAt: s.createdAt.toISOString(),
      })),
    };
  });

  r.delete(routes.deleteLooseSubtitle.path, {
    config: { permission: 'incoming.manage' },
    schema: { params: routes.deleteLooseSubtitle.params, response: { 200: routes.deleteLooseSubtitle.response } },
  }, async (req) => {
    actorOf(req);
    const row = await db.looseSubtitle.findUnique({ where: { id: req.params.id } });
    if (!row) throw new AppError('NOT_FOUND', 'Legenda solta não encontrada', 404);
    // a linha sai primeiro (0 linhas: outro pedido a levou); o arquivo só se o caminho estiver mesmo dentro de torrents/
    if ((await db.looseSubtitle.deleteMany({ where: { id: row.id } })).count === 0) throw new AppError('NOT_FOUND', 'Legenda solta não encontrada', 404);
    const where = insideTorrents(dataDir, row.path);
    if (where) {
      try {
        const abs = resolveInside(where.base, where.sub);
        // link no meio do caminho levaria o rm para fora; arquivo que não existe mais também dá null (nada a apagar)
        if (await realInside(where.base, abs)) await rm(abs, { force: true });
      } catch {
        req.log.warn({ id: row.id }, 'Não foi possível apagar o arquivo da legenda solta');
      }
    } else req.log.warn({ id: row.id }, 'Legenda solta com caminho fora de torrents/: o arquivo não foi tocado');
    if (row.torrentId !== null) await settleLeftovers(db, dataDir, row.torrentId, req.log);
    return { ok: true as const };
  });

  r.post(routes.attachLooseSubtitle.path, {
    config: { permission: 'incoming.manage' },
    schema: { params: routes.attachLooseSubtitle.params, body: routes.attachLooseSubtitle.body, response: { 200: routes.attachLooseSubtitle.response } },
  }, async (req) => {
    const actor = actorOf(req);
    const loose = await db.looseSubtitle.findUnique({ where: { id: req.body.looseId } });
    if (!loose) throw new AppError('NOT_FOUND', 'Legenda solta não encontrada', 404);
    if (!(await db.source.findUnique({ where: { id: req.params.id }, select: { id: true } }))) throw new AppError('NOT_FOUND', 'Fonte não encontrada', 404);
    if (!addSubtitleText) throw new AppError('INTERNAL', 'A gravação de legendas não está disponível', 503);
    const where = insideTorrents(dataDir, loose.path);
    if (!where) throw new AppError('CONFLICT', 'O caminho da legenda solta é inválido', 409);
    const input = await readTorrentSubtitle(where.base, where.sub);
    try {
      // o idioma e o rótulo são os que a pessoa escolheu; o que o nome do arquivo sugeriu fica de fora
      return (await addSubtitleText(req.params.id, { ...input, language: req.body.language, label: req.body.label }, actor)) as z.infer<typeof routes.attachLooseSubtitle.response>;
    } catch (err) {
      // o conteúdo veio de torrent: o erro do FFmpeg (com trecho do arquivo e caminho) não sai
      if (err instanceof FfmpegError) throw new AppError('VALIDATION', 'Não foi possível converter a legenda', 400);
      throw err;
    }
  });
}
