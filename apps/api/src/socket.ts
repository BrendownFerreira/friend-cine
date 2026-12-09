import type { Permission } from '@friend-cine/shared';
import type { FastifyInstance } from 'fastify';
import type { Server as HttpServer } from 'node:http';
import { Server, type Namespace } from 'socket.io';
import { AppError } from './errors.js';
import { crossOrigin, readSessionCookie, requirePermission, requireSession } from './auth/guard.js';
import { readSession, type ReadSession } from './auth/sessions.js';

/** A cada quanto a sessão de cada socket é conferida de novo: encerrar a sessão ou desligar a conta derruba a conexão. */
export const SOCKET_RECHECK_MS = 60_000;

/**
 * Guarda de um namespace: no aperto de mão, Origin de outro host → FORBIDDEN e a sessão (com `permission`, também ela), com o erro
 * no `connect_error` do cliente; guarda o token e a conta em `socket.data`; a cada SOCKET_RECHECK_MS relê a sessão e derruba
 * a conexão que não vale mais.
 */
export function guardNamespace(app: FastifyInstance, ns: Namespace, permission?: Permission): void {
  const check = (account: ReadSession | null) => (permission ? requirePermission({ account }, permission) : requireSession({ account }));
  ns.use(async (socket, next) => {
    try {
      const { headers } = socket.handshake;
      if (crossOrigin(headers)) throw new AppError('FORBIDDEN', 'Pedido de outra origem recusado', 403);
      const token = readSessionCookie(headers.cookie);
      socket.data.account = check(token ? await readSession(app.db, token) : null);
      socket.data.token = token; // só em memória, para a conferência periódica
      next();
    } catch (err) {
      if (!(err instanceof AppError)) app.log.error({ err, ns: ns.name }, 'Falha ao conferir a sessão do socket');
      const e = err instanceof AppError ? err : new AppError('INTERNAL', 'Erro interno', 500);
      next(Object.assign(new Error(e.message), { data: { code: e.code, status: e.status } }));
    }
  });
  ns.on('connection', (socket) => {
    const timer = setInterval(async () => {
      try {
        socket.data.account = check(await readSession(app.db, socket.data.token as string));
      } catch (err) {
        if (!(err instanceof AppError)) app.log.error({ err, ns: ns.name }, 'Falha ao reconferir a sessão do socket');
        socket.disconnect(true); // na dúvida, derruba: o cliente reconecta e passa pela conferência da entrada
      }
    }, SOCKET_RECHECK_MS).unref();
    socket.on('disconnect', () => clearInterval(timer));
  });
}

/** Socket.io no mesmo servidor HTTP do Fastify. Chamar depois de `app.ready()`. */
export function attachSocket(server: HttpServer, app: FastifyInstance): Server {
  const io = new Server(server);
  // as salas pedem só a sessão; a fila (jobs e torrents), também queue.manage
  guardNamespace(app, io.of('/rooms'));
  guardNamespace(app, io.of('/jobs'), 'queue.manage');
  app.io = io;
  return io;
}
