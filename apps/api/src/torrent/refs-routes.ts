import { routes } from '@friend-cine/shared';
import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { recordActivity } from '../activity.js';
import { actorOf } from '../auth/guard.js';
import { orConflict, retryOnConflict } from '../catalog/conflict.js';
import { AppError } from '../errors.js';
import { canonicalMagnet } from './magnet.js';
import { linkSource, sizeMatches, titleTorrentRefs, upsertRef, type RefLookup } from './refs.js';

const notFound = (what: string) => new AppError('NOT_FOUND', `${what} não encontrado`, 404);
const BUSY = 'Outro pedido mexeu no mesmo item; tente de novo';

/** Rotas da referência de torrent por origem. O link só sai aqui: atividade, log e erro levam só o código e o nome. */
export function torrentRefRoutes(app: FastifyInstance, refs: RefLookup) {
  const r = app.withTypeProvider<ZodTypeProvider>();
  const d = routes;
  const { db } = app;
  const dataDir = app.config.DATA_DIR;
  const mustTitle = async (id: number) => {
    if (!(await db.title.findUnique({ where: { id }, select: { id: true } }))) throw notFound('Título');
  };
  const view = (titleId: number) => titleTorrentRefs(db, titleId, refs.available);

  r.get(d.getTitleTorrentRefs.path, { config: { permission: 'torrent.manage' }, schema: { params: d.getTitleTorrentRefs.params, response: { 200: d.getTitleTorrentRefs.response } } },
    async (req) => {
      await mustTitle(req.params.id);
      return view(req.params.id);
    });

  r.post(d.lookupTorrentRef.path, { config: { permission: 'torrent.manage' }, schema: { body: d.lookupTorrentRef.body, response: { 200: d.lookupTorrentRef.response } } },
    async (req) => refs.lookup(req.body.magnet));

  r.post(d.linkTorrentRef.path, {
    config: { permission: 'torrent.manage' }, schema: { params: d.linkTorrentRef.params, body: d.linkTorrentRef.body, response: { 200: d.linkTorrentRef.response } },
  }, async (req) => {
    const actor = actorOf(req);
    const titleId = req.params.id;
    await mustTitle(titleId);
    const { infoHash, magnet } = canonicalMagnet(req.body.magnet);
    // os arquivos vêm da consulta guardada (ou do banco), nunca do pedido
    const found = await refs.lookupCached(infoHash);
    if (!found) throw new AppError('CONFLICT', 'Consulte o link de novo', 409);
    const wanted = new Map(req.body.links.map((l) => [l.sourceId, l.fileIndex])); // a mesma origem duas vezes: vale a última
    const sources = await db.source.findMany({ where: { id: { in: [...wanted.keys()] }, playable: { titleId } }, select: { id: true, path: true } });
    if (sources.length !== wanted.size) throw new AppError('NOT_FOUND', 'Fonte não encontrada', 404);
    const files = new Map(found.files.map((f) => [f.index, f]));
    const links = await Promise.all(sources.map(async (s) => {
      const f = files.get(wanted.get(s.id)!);
      if (!f) throw new AppError('VALIDATION', 'Arquivo que não é deste torrent', 400);
      if (f.kind !== 'video') throw new AppError('VALIDATION', 'Escolha um arquivo de vídeo do torrent', 400);
      return { sourceId: s.id, fileIndex: f.index, filePath: f.path, fileSize: BigInt(f.size), verified: await sizeMatches(dataDir, s.path, BigInt(f.size)) };
    }));
    await orConflict(BUSY, () => retryOnConflict(() => db.$transaction(async (tx) => {
      const refId = await upsertRef(tx, { infoHash, name: found.name, magnet, origin: 'manual', createdBy: actor.name }, true);
      const after = { infoHash, name: found.name };
      for (const l of links) {
        const old = await tx.sourceTorrent.findUnique({ where: { sourceId: l.sourceId }, select: { ref: { select: { infoHash: true, name: true } } } });
        await linkSource(tx, { ...l, refId, createdBy: actor.name });
        await recordActivity(tx, {
          actor, entity: 'source', entityId: l.sourceId, action: 'update', before: old?.ref ?? null, after,
          summary: `Fonte ligada ao torrent "${found.name}" (${infoHash})`,
        });
      }
    })));
    return view(titleId);
  });

  r.patch(d.updateTorrentRef.path, {
    config: { permission: 'torrent.manage' }, schema: { params: d.updateTorrentRef.params, body: d.updateTorrentRef.body, response: { 200: d.updateTorrentRef.response } },
  }, async (req) => {
    const actor = actorOf(req);
    const { id: titleId, refId } = req.params;
    // só uma referência ligada a alguma origem deste título
    const ref = await db.torrentRef.findFirst({ where: { id: refId, links: { some: { source: { playable: { titleId } } } } } });
    if (!ref) throw new AppError('NOT_FOUND', 'Referência não encontrada', 404);
    const { infoHash, name, magnet } = canonicalMagnet(req.body.magnet);
    if (infoHash !== ref.infoHash) throw new AppError('CONFLICT', 'É outro torrent; refaça a ligação', 409);
    const after = { infoHash, name: name ?? ref.name };
    await db.$transaction(async (tx) => {
      await tx.torrentRef.update({ where: { id: ref.id }, data: { magnet, name: after.name, updatedAt: new Date() } });
      await recordActivity(tx, {
        actor, entity: 'title', entityId: titleId, action: 'update', before: { infoHash, name: ref.name }, after,
        summary: `Link do torrent "${after.name}" (${infoHash}) trocado`,
      });
    });
    return view(titleId);
  });

  r.delete(d.unlinkTorrentRef.path, { config: { permission: 'torrent.manage' }, schema: { params: d.unlinkTorrentRef.params, response: { 200: d.unlinkTorrentRef.response } } },
    async (req) => {
      const actor = actorOf(req);
      const sourceId = req.params.id;
      const link = await db.sourceTorrent.findUnique({ where: { sourceId }, select: { id: true, ref: { select: { infoHash: true, name: true } } } });
      if (!link) throw new AppError('NOT_FOUND', 'Ligação não encontrada', 404);
      await db.$transaction(async (tx) => {
        // outro pedido pode ter trocado ou desligado no meio: só apaga a ligação lida
        if ((await tx.sourceTorrent.deleteMany({ where: { id: link.id } })).count === 0) throw new AppError('NOT_FOUND', 'Ligação não encontrada', 404);
        await recordActivity(tx, {
          actor, entity: 'source', entityId: sourceId, action: 'update', before: link.ref, after: null,
          summary: `Fonte desligada do torrent "${link.ref.name}" (${link.ref.infoHash})`,
        });
      });
      return { ok: true as const };
    });
}
