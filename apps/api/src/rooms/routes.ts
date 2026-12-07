import { IMAGES_PREFIX, RoomSchema, routes } from '@friend-cine/shared';
import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { requireActor } from '../actor.js';
import { recordActivity } from '../activity.js';
import { AppError } from '../errors.js';
import { RoomRegistry } from './registry.js';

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

  api.post(routes.createRoom.path, { schema: { body: routes.createRoom.body, response: { 200: routes.createRoom.response } } },
    async (req) => {
      const actor = requireActor(req);
      const { playableId, name } = req.body;
      const p = await app.db.playable.findUnique({
        where: { id: playableId },
        select: { title: { select: { name: true, posterPath: true } }, episode: { select: { number: true, season: { select: { number: true } } } } },
      });
      if (!p) throw new AppError('NOT_FOUND', 'Vídeo não encontrado', 404);
      const room = registry.create({
        name,
        playableId,
        titleName: p.title.name,
        episodeLabel: p.episode ? `T${p.episode.season.number}:E${p.episode.number}` : null,
        posterUrl: p.title.posterPath ? `${IMAGES_PREFIX}/${p.title.posterPath}` : null,
      }, req.body.password);
      // a chave de dono vai só na resposta: a Atividade é lida por todos
      const publicRoom = RoomSchema.parse(room); // tira o ownerKey
      await recordActivity(app.db, {
        actor, entity: 'room', entityId: null, action: 'create', before: null, after: publicRoom,
        summary: `Sala "${room.name}" criada${room.hasPassword ? ' com senha' : ''} (${room.id})`,
      });
      return room;
    });

  api.delete(routes.closeRoom.path, { schema: { params: routes.closeRoom.params, body: routes.closeRoom.body, response: { 200: routes.closeRoom.response } } },
    async (req) => {
      const actor = requireActor(req);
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
