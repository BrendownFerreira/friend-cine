import { createRoomSync as roomSync } from '../sync';
import { createRoomSync as localSync } from './sync-stub';

// no modo simulado (dev:mock) não há servidor de salas: a sala usa a versão local, só com o próprio player
export const createRoomSync = import.meta.env.MODE === 'mock' ? localSync : roomSync;
export type { PlayerAdapter, RoomSync, SyncState } from '../sync/room-sync';
