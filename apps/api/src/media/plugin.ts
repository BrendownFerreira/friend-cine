import { mkdirSync } from 'node:fs';
import fastifyStatic from '@fastify/static';
import { MEDIA_PREFIX, routes } from '@friend-cine/shared';
import type { FastifyInstance, FastifyReply } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { requireActor } from '../actor.js';
import { AppError } from '../errors.js';
import type { MediaService } from './service.js';

export interface MediaPluginOptions {
  media: MediaService;
}

const id = z.coerce.number().int().positive();

/** O Chromecast (Default Media Receiver) busca o HLS de outra origem: master e mídia precisam de CORS aberto (só leitura). */
const cors = (reply: FastifyReply) => reply.header('Access-Control-Allow-Origin', '*');

/**
 * Rotas de mídia (posições, faixas, jobs, master dinâmico) e o estático de `MEDIA_PREFIX`.
 * Sobe a fila no `onReady` e mata os processos no `onClose`.
 */
export async function mediaPlugin(app: FastifyInstance, { media }: MediaPluginOptions): Promise<void> {
  const r = app.withTypeProvider<ZodTypeProvider>();
  media.setEmitter((e) => app.io?.of('/jobs').emit(e.event, e.payload));
  app.addHook('onReady', async () => media.start());
  // preClose: antes de fechar o servidor, para nenhum job terminar como falha no meio do encerramento
  app.addHook('preClose', async () => media.close());

  mkdirSync(media.mediaRoot, { recursive: true });
  // o @fastify/static resolve dentro de root (recusa .. e caminhos fora) e responde Range/Accept-Ranges
  await app.register(fastifyStatic, {
    root: media.mediaRoot,
    prefix: `${MEDIA_PREFIX}/`,
    decorateReply: false,
    cacheControl: false,
    dotfiles: 'deny',
    index: false,
    setHeaders(reply, file) {
      reply.header('Access-Control-Allow-Origin', '*');
      // playlists e legendas mudam ao refazer; segmentos/imagens de uma pasta de fonte não mudam enquanto ela existe
      reply.header('Cache-Control', /\.(m3u8|vtt)$/.test(file) ? 'no-cache' : 'public, max-age=86400');
    },
  });

  const sendMaster = (reply: FastifyReply, body: string | null) => {
    if (body === null) throw new AppError('NOT_FOUND', 'Nenhuma versão pronta para tocar', 404);
    return cors(reply).header('Cache-Control', 'no-cache').type('application/vnd.apple.mpegurl').send(body);
  };
  r.get('/api/v1/playables/:id/master.m3u8', { schema: { params: z.object({ id }) } },
    async (req, reply) => sendMaster(reply, await media.master(req.params.id)));
  r.get('/api/v1/playables/:id/sources/:sourceId/master.m3u8', { schema: { params: z.object({ id, sourceId: id }) } },
    async (req, reply) => sendMaster(reply, await media.master(req.params.id, req.params.sourceId)));

  const d = routes;
  r.get(d.getPlayable.path, { schema: { params: d.getPlayable.params, response: { 200: d.getPlayable.response } } },
    async (req) => media.getPlayable(req.params.id));
  r.post(d.activateVersion.path, { schema: { params: d.activateVersion.params, response: { 200: d.activateVersion.response } } },
    async (req) => media.activateVersion(req.params.id, req.params.slot, requireActor(req)));
  r.post(d.refreshThumbnails.path, { schema: { params: d.refreshThumbnails.params, response: { 200: d.refreshThumbnails.response } } },
    async (req) => media.refreshThumbnails(req.params.id, requireActor(req)));
  r.post(d.deactivateVersion.path, { schema: { params: d.deactivateVersion.params, response: { 200: d.deactivateVersion.response } } },
    async (req) => media.deactivateVersion(req.params.id, req.params.slot, requireActor(req)));
  r.patch(d.updateAudioTrack.path, {
    schema: { params: d.updateAudioTrack.params, body: d.updateAudioTrack.body, response: { 200: d.updateAudioTrack.response } },
  }, async (req) => media.updateAudioTrack(req.params.id, req.body, requireActor(req)));
  r.patch(d.updateSubtitleTrack.path, {
    schema: { params: d.updateSubtitleTrack.params, body: d.updateSubtitleTrack.body, response: { 200: d.updateSubtitleTrack.response } },
  }, async (req) => media.updateSubtitleTrack(req.params.id, req.body, requireActor(req)));
  r.post(d.addSubtitle.path, {
    schema: { params: d.addSubtitle.params, body: d.addSubtitle.body, response: { 200: d.addSubtitle.response } },
    bodyLimit: 3 * 1024 * 1024,
  }, async (req) => media.addSubtitle(req.params.id, req.body, requireActor(req)));
  r.delete(d.deleteSubtitleTrack.path, {
    schema: { params: d.deleteSubtitleTrack.params, response: { 200: d.deleteSubtitleTrack.response } },
  }, async (req) => {
    await media.deleteSubtitleTrack(req.params.id, requireActor(req));
    return { ok: true as const };
  });
  r.get(d.listJobs.path, { schema: { querystring: d.listJobs.query, response: { 200: d.listJobs.response } } },
    async (req) => media.listJobs(req.query));
  r.post(d.cancelJob.path, { schema: { params: d.cancelJob.params, response: { 200: d.cancelJob.response } } },
    async (req) => media.cancelJob(req.params.id, requireActor(req)));
  r.post(d.retryJob.path, { schema: { params: d.retryJob.params, response: { 200: d.retryJob.response } } },
    async (req) => media.retryJob(req.params.id, requireActor(req)));
}
