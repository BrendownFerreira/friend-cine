import { describe, expect, it } from 'vitest';
import { decodeSubtitle } from './subtitle-file';

describe('decodeSubtitle', () => {
  it('UTF-8 passa', () => expect(decodeSubtitle(new TextEncoder().encode('Não'))).toBe('Não'));
  it('windows-1252 vira texto certo', () => expect(decodeSubtitle(new Uint8Array([0x4e, 0xe3, 0x6f]))).toBe('Não'));
  it('tira o BOM', () => expect(decodeSubtitle(new Uint8Array([0xef, 0xbb, 0xbf, 0x41]))).toBe('A'));
});
