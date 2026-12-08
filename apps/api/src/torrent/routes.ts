import { routes } from '@friend-cine/shared';
import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { requireActor } from '../actor.js';
import type { TorrentService } from './service.js';

export function torrentRoutes(app: FastifyInstance, service: TorrentService) {
  const r = app.withTypeProvider<ZodTypeProvider>();
  const d = routes;
  r.get(d.getTorrents.path, { schema: { response: { 200: d.getTorrents.response } } }, async () => ({
    available: service.available,
    items: await service.list(),
  }));
  r.post(d.addTorrentMagnet.path, { schema: { body: d.addTorrentMagnet.body, response: { 200: d.addTorrentMagnet.response } } },
    async (req) => service.addMagnet(req.body.magnet, requireActor(req)));
  r.post(d.addTorrentFile.path, {
    schema: { body: d.addTorrentFile.body, response: { 200: d.addTorrentFile.response } },
    bodyLimit: 14 * 1024 * 1024,
  }, async (req) => service.addFile(req.body.filename, req.body.content, requireActor(req)));
  r.post(d.startTorrent.path, { schema: { params: d.startTorrent.params, body: d.startTorrent.body, response: { 200: d.startTorrent.response } } },
    async (req) => service.start(req.params.id, req.body.fileIds, requireActor(req), req.body.imdbId));
  r.post(d.controlTorrent.path, { schema: { params: d.controlTorrent.params, response: { 200: d.controlTorrent.response } } },
    async (req) => service.control(req.params.id, req.params.action, requireActor(req)));
}
