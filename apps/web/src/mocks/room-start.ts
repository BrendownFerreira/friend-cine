// Posição inicial (em segundos) das salas do simulado abertas com startAt, fora da sala (como o RoomRec da API):
// handlers gravam, sync-stub começa a sala dali, pausada. Sala sem startAt não tem entrada.
export const mockRoomStart = new Map<string, number>();
