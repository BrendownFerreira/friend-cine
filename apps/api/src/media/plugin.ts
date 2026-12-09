import { mkdirSync } from 'node:fs';
import { routes } from '@friend-cine/shared';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { actorOf } from '../auth/guard.js';
import { sessionLink } from '../mediaserver/gate.js';
import { AppError } from '../errors.js';
import type { MediaService } from './service.js';

export interface MediaPluginOptions {
  media: MediaService;
}

const id = z.coerce.number().int().positive();

/** O Chromecast (Default Media Receiver) busca o HLS de outra origem: master e mídia precisam de CORS aberto (só leitura). */
const cors = (reply: FastifyReply) => reply.header('Access-Control-Allow-Origin', '*');

/**
 * Rotas de mídia (posições, faixas, jobs, master dinâmico com o token do link). Os arquivos saem pelo servidor de mídia (/s/*).
 * Sobe a fila no `onReady` e mata os processos no `onClose`.
 */
export async function mediaPlugin(app: FastifyInstance, { media }: MediaPluginOptions): Promise<void> {
  const r = app.withTypeProvider<ZodTypeProvider>();
  media.setEmitter((e) => app.io?.of('/jobs').emit(e.event, e.payload));
  app.addHook('onReady', async () => media.start());
  // preClose: antes de fechar o servidor, para nenhum job terminar como falha no meio do encerramento
  app.addHook('preClose', async () => media.close());

  // a conversão grava ali
  mkdirSync(media.mediaRoot, { recursive: true });

  // o token vem na consulta e é conferido à mão (sem schema): nenhum detalhe de validação ecoa o valor
  const sendMaster = async (req: FastifyRequest, reply: FastifyReply, playableId: number, sourceId?: number) => {
    const { t } = req.query as { t?: unknown };
    const gate = app.mediaGate;
    const forbidden = () => new AppError('FORBIDDEN', 'Link de vídeo inválido ou vencido', 403);
    if (typeof t !== 'string') throw forbidden();
    const v = gate.links.verify(t, `${playableId}/master.m3u8`);
    if (v.reason !== 'ok') throw forbidden();
    // a sessão do token, no banco: encerrada, vencida, apagada ou de conta desligada não abre o master, mesmo com o token
    // valendo (afastamento 1 do plano)
    const s = /^[1-9][0-9]*$/.test(v.session)
      ? await app.db.session.findUnique({ where: { id: Number(v.session) }, select: { revokedAt: true, expiresAt: true, account: { select: { disabledAt: true } } } })
      : null;
    if (!s || s.revokedAt || s.expiresAt <= new Date() || s.account.disabledAt) throw forbidden();
    if (!(await gate.ensureUp())) throw new AppError('MEDIA_UNAVAILABLE', 'O servidor de vídeo está fora do ar', 503);
    const body = await media.master(playableId, sourceId, gate.links.lines(t));
    if (body === null) throw new AppError('NOT_FOUND', 'Nenhuma versão pronta para tocar', 404);
    return cors(reply).header('Cache-Control', 'no-cache').type('application/vnd.apple.mpegurl').send(body);
  };
  // públicos: o Chromecast busca sem o cookie; o que abre é o token do link (?t=)
  r.get('/api/v1/playables/:id/master.m3u8', { config: { public: true }, schema: { params: z.object({ id }) } },
    async (req, reply) => sendMaster(req, reply, req.params.id));
  r.get('/api/v1/playables/:id/sources/:sourceId/master.m3u8', { config: { public: true }, schema: { params: z.object({ id, sourceId: id }) } },
    async (req, reply) => sendMaster(req, reply, req.params.id, req.params.sourceId));

  const d = routes;
  r.get(d.getPlayable.path, { schema: { params: d.getPlayable.params, response: { 200: d.getPlayable.response } } },
    async (req) => media.getPlayable(req.params.id, sessionLink(req)));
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
