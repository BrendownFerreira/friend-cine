import { mkdirSync } from 'node:fs';
import fastifyStatic from '@fastify/static';
import { MEDIA_PREFIX, routes } from '@friend-cine/shared';
import type { FastifyInstance, FastifyReply } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { actorOf } from '../auth/guard.js';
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
  // o Chromecast busca /media sem o cookie: público até a frente da mídia. Num plugin filho, para o onRoute marcar só o estático
  await app.register(async (files) => {
    files.addHook('onRoute', (route) => {
      route.config = { ...route.config, public: true };
    });
    // o @fastify/static resolve dentro de root (recusa .. e caminhos fora) e responde Range/Accept-Ranges
    await files.register(fastifyStatic, {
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
  });

  const sendMaster = (reply: FastifyReply, body: string | null) => {
    if (body === null) throw new AppError('NOT_FOUND', 'Nenhuma versão pronta para tocar', 404);
    return cors(reply).header('Cache-Control', 'no-cache').type('application/vnd.apple.mpegurl').send(body);
  };
  // públicos como /media, pelo mesmo motivo (o Chromecast)
  r.get('/api/v1/playables/:id/master.m3u8', { config: { public: true }, schema: { params: z.object({ id }) } },
    async (req, reply) => sendMaster(reply, await media.master(req.params.id)));
  r.get('/api/v1/playables/:id/sources/:sourceId/master.m3u8', { config: { public: true }, schema: { params: z.object({ id, sourceId: id }) } },
    async (req, reply) => sendMaster(reply, await media.master(req.params.id, req.params.sourceId)));

  const d = routes;
  r.get(d.getPlayable.path, { schema: { params: d.getPlayable.params, response: { 200: d.getPlayable.response } } },
    async (req) => media.getPlayable(req.params.id));
  r.post(d.activateVersion.path, { config: { permission: 'media.manage' }, schema: { params: d.activateVersion.params, response: { 200: d.activateVersion.response } } },
    async (req) => media.activateVersion(req.params.id, req.params.slot, actorOf(req)));
  r.post(d.refreshThumbnails.path, { config: { permission: 'media.manage' }, schema: { params: d.refreshThumbnails.params, response: { 200: d.refreshThumbnails.response } } },
    async (req) => media.refreshThumbnails(req.params.id, actorOf(req)));
  r.post(d.deactivateVersion.path, { config: { permission: 'media.manage' }, schema: { params: d.deactivateVersion.params, response: { 200: d.deactivateVersion.response } } },
    async (req) => media.deactivateVersion(req.params.id, req.params.slot, actorOf(req)));
  r.patch(d.updateAudioTrack.path, {
    config: { permission: 'media.manage' },
    schema: { params: d.updateAudioTrack.params, body: d.updateAudioTrack.body, response: { 200: d.updateAudioTrack.response } },
  }, async (req) => media.updateAudioTrack(req.params.id, req.body, actorOf(req)));
  r.patch(d.updateSubtitleTrack.path, {
    config: { permission: 'media.manage' },
    schema: { params: d.updateSubtitleTrack.params, body: d.updateSubtitleTrack.body, response: { 200: d.updateSubtitleTrack.response } },
  }, async (req) => media.updateSubtitleTrack(req.params.id, req.body, actorOf(req)));
  r.post(d.addSubtitle.path, {
    config: { permission: 'media.manage' },
    schema: { params: d.addSubtitle.params, body: d.addSubtitle.body, response: { 200: d.addSubtitle.response } },
    bodyLimit: 3 * 1024 * 1024,
  }, async (req) => media.addSubtitle(req.params.id, req.body, actorOf(req)));
  r.delete(d.deleteSubtitleTrack.path, {
    config: { permission: 'media.manage' },
    schema: { params: d.deleteSubtitleTrack.params, response: { 200: d.deleteSubtitleTrack.response } },
  }, async (req) => {
    await media.deleteSubtitleTrack(req.params.id, actorOf(req));
    return { ok: true as const };
  });
  r.get(d.listJobs.path, { config: { permission: 'queue.manage' }, schema: { querystring: d.listJobs.query, response: { 200: d.listJobs.response } } },
    async (req) => media.listJobs(req.query));
  r.post(d.cancelJob.path, { config: { permission: 'queue.manage' }, schema: { params: d.cancelJob.params, response: { 200: d.cancelJob.response } } },
    async (req) => media.cancelJob(req.params.id, actorOf(req)));
  r.post(d.retryJob.path, { config: { permission: 'queue.manage' }, schema: { params: d.retryJob.params, response: { 200: d.retryJob.response } } },
    async (req) => media.retryJob(req.params.id, actorOf(req)));
}
