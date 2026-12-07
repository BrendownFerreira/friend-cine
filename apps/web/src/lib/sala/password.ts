// Senha da sala no endereço: só no fragmento (#senha=), que o navegador não manda ao servidor.
import { RoomPassword } from '@friend-cine/shared';

export function readPasswordFragment(hash: string): string | null {
  const parsed = RoomPassword.safeParse(new URLSearchParams(hash.slice(1)).get('senha'));
  return parsed.success ? parsed.data : null;
}

export function shareLink(origin: string, roomId: string, password?: string): string {
  return `${origin}/sala/${encodeURIComponent(roomId)}${password ? `#senha=${password}` : ''}`;
}
