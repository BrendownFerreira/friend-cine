// Memória do módulo: nada na URL nem no armazenamento (a janela abre só na navegação que veio da criação).
let pending: string | null = null;

export function shareOnArrival(roomId: string): void {
  pending = roomId;
}

/** true uma vez para a sala marcada; depois, e para outras salas, false. */
export function takeShareOnArrival(roomId: string): boolean {
  if (pending !== roomId) return false;
  pending = null;
  return true;
}

let playPending: string | null = null;

/** Marca que, ao fechar a janela de compartilhar da chegada, a sala volta a tocar (sala aberta com startAt). */
export function playAfterShare(roomId: string): void {
  playPending = roomId;
}

/** true uma vez para a sala marcada; depois, e para outras salas, false. */
export function takePlayAfterShare(roomId: string): boolean {
  if (playPending !== roomId) return false;
  playPending = null;
  return true;
}
