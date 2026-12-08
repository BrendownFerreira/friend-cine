// Quadro do trailer: só o domínio sem cookies do YouTube, que é o único liberado em frame-src pela CSP.
const KEY = /^[A-Za-z0-9_-]{6,20}$/;

/** URL do player do trailer, ou null quando a chave não tem o formato de um vídeo do YouTube (aí não há botão). */
export const trailerEmbedUrl = (key: string | null | undefined): string | null =>
  key && KEY.test(key) ? `https://www.youtube-nocookie.com/embed/${key}?autoplay=1&rel=0` : null;

export const PLAYER_ORIGIN = 'https://www.youtube-nocookie.com';

/** Página do vídeo no YouTube: a saída quando o player embutido recusa tocar. Mesma validação da chave. */
export const trailerWatchUrl = (key: string | null | undefined): string | null =>
  key && KEY.test(key) ? `https://www.youtube.com/watch?v=${key}` : null;

/** A mensagem veio do player e diz que o vídeo não toca aqui (removido, privado, sem permissão de incorporar). */
export function isPlayerError(origin: string, data: unknown): boolean {
  if (origin !== PLAYER_ORIGIN || typeof data !== 'string') return false;
  try {
    return (JSON.parse(data) as { event?: unknown } | null)?.event === 'onError';
  } catch {
    return false;
  }
}
