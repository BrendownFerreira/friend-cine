import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { mockMedia, mockMediaFile } from './vite.mock';

describe('mídia do simulado', () => {
  it('o simulado acha o arquivo pelo caminho depois do token', () => {
    expect(mockMediaFile('/s/simulado/demo/master.m3u8')).toBe(join(mockMedia, 'media', 'demo', 'master.m3u8'));
    expect(mockMediaFile('/s/outro-token/demo/thumbs/thumbs.vtt')).toBe(join(mockMedia, 'media', 'demo', 'thumbs', 'thumbs.vtt'));
    expect(mockMediaFile('/s/x/../../vite.config.ts')).toBeNull();
    expect(mockMediaFile('/media/demo/master.m3u8')).toBeNull();
    expect(mockMediaFile('/images/a.jpg')).toBe(join(mockMedia, 'images', 'a.jpg'));
  });
});
