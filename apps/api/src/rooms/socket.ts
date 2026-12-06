import { RoomClientEvents } from '@friend-cine/shared';
import type { FastifyInstance } from 'fastify';
import type { Socket } from 'socket.io';
import type { z } from 'zod';

type ClientEvent = keyof typeof RoomClientEvents;
type Payload<E extends ClientEvent> = z.infer<(typeof RoomClientEvents)[E]>;
type ErrorCode = 'ROOM_NOT_FOUND' | 'INVALID' | 'RATE_LIMIT' | 'FORBIDDEN' | 'INTERNAL';

const MESSAGES: Record<ErrorCode, string> = {
  ROOM_NOT_FOUND: 'Sala não encontrada',
  INVALID: 'Pedido inválido',
  RATE_LIMIT: 'Muitas mensagens, aguarde um pouco',
  FORBIDDEN: 'Só o dono da sala controla o vídeo agora',
  INTERNAL: 'Erro interno',
};

/** Liga os eventos de `/rooms` ao registro (`app.rooms`). Chamar depois de `attachSocket`. */
export function bindRoomSocket(app: FastifyInstance): void {
  const ns = app.io!.of('/rooms');
  const rooms = app.rooms;
  rooms.setSink({
    toRoom: (roomId, event, payload) => void ns.to(roomId).emit(event, payload),
    kick: (memberId) => void ns.sockets.get(memberId)?.disconnect(),
  });

  ns.on('connection', (socket: Socket) => {
    const fail = (code: ErrorCode, message = MESSAGES[code]) => socket.emit('room:error', { code, message });

    // valida pelo schema do shared; nada lança para fora do handler
    const on = <E extends ClientEvent>(event: E, handler: (data: Payload<E>) => void) =>
      socket.on(event as string, (raw: unknown) => {
        try {
          const parsed = RoomClientEvents[event].safeParse(typeof raw === 'function' ? {} : (raw ?? {}));
          if (parsed.success) handler(parsed.data as Payload<E>);
          else fail('INVALID');
        } catch (err) {
          app.log.error({ err, event }, 'erro no evento da sala');
          fail('INTERNAL');
        }
      });

    const run = (result: true | 'INVALID' | 'RATE_LIMIT' | 'FORBIDDEN') => {
      if (result !== true) fail(result);
    };

    on('time:ping', ({ sentAt }) => void socket.emit('time:pong', { sentAt, serverAt: rooms.now() }));

    on('room:join', ({ roomId, nickname, ownerKey }) => {
      const previous = rooms.roomOf(socket.id);
      const welcome = rooms.join(roomId, socket.id, nickname, ownerKey);
      // sala inexistente: continua na anterior, recebendo os eventos dela
      if (!welcome) return void fail('ROOM_NOT_FOUND');
      if (previous && previous !== roomId) void socket.leave(previous);
      void socket.join(roomId);
      socket.emit('room:welcome', welcome);
    });
    on('room:play', () => run(rooms.play(socket.id)));
    on('room:pause', () => run(rooms.pause(socket.id)));
    on('room:seek', ({ position }) => run(rooms.seek(socket.id, position)));
    on('room:buffering', () => run(rooms.buffering(socket.id)));
    on('room:ready', () => run(rooms.ready(socket.id)));
    on('room:chat', ({ text }) => run(rooms.chat(socket.id, text)));
    on('room:controls', ({ open }) => run(rooms.setControls(socket.id, open)));

    socket.on('disconnect', () => {
      try {
        rooms.leave(socket.id);
      } catch (err) {
        app.log.error({ err }, 'erro ao sair da sala');
      }
    });
  });
}
