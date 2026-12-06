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

interface PlayableRow {
  name: string;
  poster_path: string | null;
  season: number | null;
  episode: number | null;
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
      const row = app.db
        .prepare(
          `SELECT t.name, t.poster_path, s.number AS season, e.number AS episode
           FROM playables p JOIN titles t ON t.id = p.title_id
           LEFT JOIN episodes e ON e.id = p.episode_id LEFT JOIN seasons s ON s.id = e.season_id
           WHERE p.id = ?`,
        )
        .get(playableId) as PlayableRow | undefined;
      if (!row) throw new AppError('NOT_FOUND', 'Vídeo não encontrado', 404);
      const room = registry.create({
        name,
        playableId,
        titleName: row.name,
        episodeLabel: row.episode === null ? null : `T${row.season}:E${row.episode}`,
        posterUrl: row.poster_path ? `${IMAGES_PREFIX}/${row.poster_path}` : null,
      });
      // a chave de dono vai só na resposta: a Atividade é lida por todos
      const publicRoom = RoomSchema.parse(room); // tira o ownerKey
      recordActivity(app.db, {
        actor, entity: 'room', entityId: null, action: 'create', before: null, after: publicRoom,
        summary: `Sala "${room.name}" criada (${room.id})`,
      });
      return room;
    });

  api.delete(routes.closeRoom.path, { schema: { params: routes.closeRoom.params, querystring: routes.closeRoom.query, response: { 200: routes.closeRoom.response } } },
    async (req) => {
      const actor = requireActor(req);
      const room = registry.get(req.params.id);
      if (!room) throw notFound();
      if (!registry.canClose(room.id, req.query.ownerKey)) throw new AppError('FORBIDDEN', 'Só o dono da sala pode encerrar', 403);
      registry.close(room.id, 'closed');
      recordActivity(app.db, {
        actor, entity: 'room', entityId: null, action: 'delete', before: room, after: null,
        summary: `Sala "${room.name}" encerrada (${room.id})`,
      });
      return { ok: true as const };
    });
}
