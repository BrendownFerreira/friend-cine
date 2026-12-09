import { RoomSchema, routes } from '@friend-cine/shared';
import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { requireActor } from '../actor.js';
import { recordActivity } from '../activity.js';
import { AppError } from '../errors.js';
import { RoomRegistry } from './registry.js';
import { loadRoomVideo, nextEpisode } from './video.js';

declare module 'fastify' {
  interface FastifyInstance {
    rooms: RoomRegistry;
  }
}

/** Decora `app.rooms` e registra as rotas; chamar direto na instância raiz (sem encapsulamento), antes do `ready()`. */
export function roomsPlugin(app: FastifyInstance, registry = new RoomRegistry()): void {
  app.decorate('rooms', registry);
  app.addHook('onClose', async () => registry.dispose());
  const api = app.withTypeProvider<ZodTypeProvider>();
  const notFound = () => new AppError('NOT_FOUND', 'Sala não encontrada', 404);

  api.get(routes.listRooms.path, { schema: { querystring: routes.listRooms.query, response: { 200: routes.listRooms.response } } },
    async (req) => {
      const { page, pageSize } = req.query;
      const all = registry.list();
      return { items: all.slice((page - 1) * pageSize, page * pageSize), total: all.length };
    });

  api.get(routes.getRoom.path, { schema: { params: routes.getRoom.params, response: { 200: routes.getRoom.response } } },
    async (req) => registry.get(req.params.id) ?? Promise.reject(notFound()));

  api.post(routes.createRoom.path, { config: { open: true }, schema: { body: routes.createRoom.body, response: { 200: routes.createRoom.response } } },
    async (req) => {
      const actor = { name: requireActor(req), accountId: null }; // sala é de quem tem apelido, com ou sem conta
      const { playableId, name } = req.body;
      const video = await loadRoomVideo(app.db, playableId);
      if (!video) throw new AppError('NOT_FOUND', 'Vídeo não encontrado', 404);
      const { playableId: id, titleName, episodeLabel, posterUrl } = video;
      const room = registry.create({ name, playableId: id, titleName, episodeLabel, posterUrl }, req.body.password, video.duration, req.body.startAt);
      // a chave de dono vai só na resposta: a Atividade é lida por todos
      const publicRoom = RoomSchema.parse(room); // tira o ownerKey
      await recordActivity(app.db, {
        actor, entity: 'room', entityId: null, action: 'create', before: null, after: publicRoom,
        summary: `Sala "${room.name}" criada${room.hasPassword ? ' com senha' : ''} (${room.id})`,
      });
      return room;
    });

  api.get(routes.getNextEpisode.path, { schema: { params: routes.getNextEpisode.params, response: { 200: routes.getNextEpisode.response } } },
    async (req) => {
      if (!(await loadRoomVideo(app.db, req.params.id))) throw new AppError('NOT_FOUND', 'Vídeo não encontrado', 404);
      return { next: await nextEpisode(app.db, req.params.id) };
    });

  api.delete(routes.closeRoom.path, { config: { open: true }, schema: { params: routes.closeRoom.params, body: routes.closeRoom.body, response: { 200: routes.closeRoom.response } } },
    async (req) => {
      const actor = { name: requireActor(req), accountId: null }; // sala é de quem tem apelido, com ou sem conta
      const room = registry.get(req.params.id);
      if (!room) throw notFound();
      if (!registry.canClose(room.id, req.body?.ownerKey)) throw new AppError('FORBIDDEN', 'Só o dono da sala pode encerrar', 403);
      registry.close(room.id, 'closed');
      await recordActivity(app.db, {
        actor, entity: 'room', entityId: null, action: 'delete', before: room, after: null,
        summary: `Sala "${room.name}" encerrada (${room.id})`,
      });
      return { ok: true as const };
    });
}
