// Quadro do trailer: só o domínio sem cookies do YouTube, que é o único liberado em frame-src pela CSP.
const KEY = /^[A-Za-z0-9_-]{6,20}$/;

/** URL do player do trailer, ou null quando a chave não tem o formato de um vídeo do YouTube (aí não há botão). */
export const trailerEmbedUrl = (key: string | null | undefined): string | null =>
  key && KEY.test(key) ? `https://www.youtube-nocookie.com/embed/${key}?autoplay=1&rel=0` : null;
