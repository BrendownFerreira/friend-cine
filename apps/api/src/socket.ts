import type { FastifyInstance } from 'fastify';
import type { Server as HttpServer } from 'node:http';
import { Server } from 'socket.io';
import { AppError } from './errors.js';
import { crossOrigin, readSessionCookie, requirePermission } from './auth/guard.js';
import { readSession } from './auth/sessions.js';

/** A cada quanto a sessão de cada socket da fila é conferida de novo: encerrar a sessão ou desligar a conta derruba a conexão. */
export const SOCKET_RECHECK_MS = 60_000;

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
      socket.data.token = token; // só em memória, para a conferência periódica
      next();
    } catch (err) {
      if (!(err instanceof AppError)) app.log.error({ err }, 'Falha ao conferir a sessão do socket da fila');
      const e = err instanceof AppError ? err : new AppError('INTERNAL', 'Erro interno', 500);
      next(Object.assign(new Error(e.message), { data: { code: e.code, status: e.status } }));
    }
  });
  io.of('/jobs').on('connection', (socket) => {
    const timer = setInterval(async () => {
      try {
        requirePermission({ account: await readSession(app.db, socket.data.token as string) }, 'queue.manage');
      } catch (err) {
        if (!(err instanceof AppError)) app.log.error({ err }, 'Falha ao reconferir a sessão do socket da fila');
        socket.disconnect(true); // na dúvida, derruba: o cliente reconecta e passa pela conferência da entrada
      }
    }, SOCKET_RECHECK_MS).unref();
    socket.on('disconnect', () => clearInterval(timer));
  });
  app.io = io;
  return io;
}
