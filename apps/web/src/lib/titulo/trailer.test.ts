import { describe, expect, it } from 'vitest';
import { isPlayerError, trailerEmbedUrl, trailerWatchUrl } from './trailer';

describe('trailerEmbedUrl', () => {
  it('monta o player sem cookies com autoplay e sem relacionados de outros canais', () => {
    expect(trailerEmbedUrl('aB3_-x9Kq0Z')).toBe('https://www.youtube-nocookie.com/embed/aB3_-x9Kq0Z?autoplay=1&rel=0');
  });
  it('aceita de 6 a 20 caracteres', () => {
    expect(trailerEmbedUrl('abcdef')).not.toBeNull();
    expect(trailerEmbedUrl('a'.repeat(20))).not.toBeNull();
  });
  it('recusa chave vazia, curta, longa ou com caractere que mudaria a URL', () => {
    for (const k of [null, undefined, '', 'abcde', 'a'.repeat(21), 'abc/def', 'abc?def=1', 'abc def', '../abcdef', 'abcdéf', 'abcdef\n'])
      expect(trailerEmbedUrl(k), String(k)).toBeNull();
  });
});

describe('trailerWatchUrl', () => {
  it('leva ao vídeo no YouTube e recusa a chave inválida', () => {
    expect(trailerWatchUrl('aB3_-x9Kq0Z')).toBe('https://www.youtube.com/watch?v=aB3_-x9Kq0Z');
    expect(trailerWatchUrl('abc/def')).toBeNull();
  });
});

describe('isPlayerError', () => {
  const yt = 'https://www.youtube-nocookie.com';
  it('reconhece o onError do player', () => {
    expect(isPlayerError(yt, '{"event":"onError","info":150,"channel":"widget","id":"t"}')).toBe(true);
  });
  it('ignora outros eventos, outra origem e o que não é JSON', () => {
    expect(isPlayerError(yt, '{"event":"onReady","info":null}')).toBe(false);
    expect(isPlayerError('https://evil.example', '{"event":"onError"}')).toBe(false);
    expect(isPlayerError(yt, 'onError')).toBe(false);
    expect(isPlayerError(yt, 'null')).toBe(false);
    expect(isPlayerError(yt, { event: 'onError' })).toBe(false);
  });
});
