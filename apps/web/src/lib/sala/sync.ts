import { createRoomSync as roomSync } from '../sync';

// no modo simulado (dev:mock) não há servidor de salas: a sala usa a versão local, só com o próprio player.
// O import dinâmico mantém o stub e as fixtures (SIMULADO) fora do build de produção.
export const createRoomSync = import.meta.env.MODE === 'mock' ? (await import('./sync-stub')).createRoomSync : roomSync;
export type { PlayerAdapter, RoomSync, SyncState } from '../sync/room-sync';
