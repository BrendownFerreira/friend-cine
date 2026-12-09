import type { FastifyInstance } from 'fastify';
import type { Server as HttpServer } from 'node:http';
import { Server } from 'socket.io';
import { AppError } from './errors.js';
import { crossOrigin, readSessionCookie, requirePermission } from './auth/guard.js';
import { readSession } from './auth/sessions.js';

/** Socket.io no mesmo servidor HTTP do Fastify. Chamar depois de `app.ready()`. */
export function attachSocket(server: HttpServer, app: FastifyInstance): Server {
  const io = new Server(server);
  io.of('/rooms');
  // a fila (jobs e torrents) só para quem tem sessão com queue.manage; o erro chega ao cliente no connect_error
  io.of('/jobs').use(async (socket, next) => {
    try {
      const { headers } = socket.handshake;
      if (crossOrigin(headers)) throw new AppError('FORBIDDEN', 'Pedido de outra origem recusado', 403);
      const token = readSessionCookie(headers.cookie);
      requirePermission({ account: token ? await readSession(app.db, token) : null }, 'queue.manage');
      next();
    } catch (err) {
      if (!(err instanceof AppError)) app.log.error({ err }, 'Falha ao conferir a sessão do socket da fila');
      const e = err instanceof AppError ? err : new AppError('INTERNAL', 'Erro interno', 500);
      next(Object.assign(new Error(e.message), { data: { code: e.code, status: e.status } }));
    }
  });
  app.io = io;
  return io;
}
