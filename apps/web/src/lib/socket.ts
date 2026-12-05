import { io, type Socket } from 'socket.io-client';

/** Mesma origem: em dev o proxy do Vite leva /socket.io até a API. */
export const connectSocket = (namespace: '/rooms' | '/jobs'): Socket => io(namespace);
