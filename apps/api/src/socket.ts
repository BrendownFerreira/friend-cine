import type { FastifyInstance } from 'fastify';
import type { Server as HttpServer } from 'node:http';
import { Server } from 'socket.io';

/** Socket.io no mesmo servidor HTTP do Fastify. Chamar depois de `app.ready()`. */
export function attachSocket(server: HttpServer, app: FastifyInstance): Server {
  const io = new Server(server);
  io.of('/rooms');
  io.of('/jobs');
  app.io = io;
  return io;
}
