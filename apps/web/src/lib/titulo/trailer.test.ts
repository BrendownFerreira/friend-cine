import { describe, expect, it } from 'vitest';
import { trailerEmbedUrl } from './trailer';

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
