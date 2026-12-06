// Chave de dono das salas criadas neste navegador. Sem armazenamento (modo privado restrito), vale só nesta aba.
const PREFIX = 'friend-cine:dono:';
const memory = new Map<string, string>();

export function saveOwnerKey(roomId: string, key: string): void {
  memory.set(roomId, key);
  try {
    localStorage.setItem(PREFIX + roomId, key);
  } catch {
    // sem localStorage: fica só na memória
  }
}

export function ownerKeyOf(roomId: string): string | undefined {
  try {
    return localStorage.getItem(PREFIX + roomId) ?? memory.get(roomId);
  } catch {
    return memory.get(roomId);
  }
}
