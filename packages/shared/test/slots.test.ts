import { describe, it, expect } from 'vitest';
import { classifySource, generatableSlots, uploadOnlySlots, SLOT_BOX } from '../src/index.js';

describe('posições', () => {
  it('classifica pela largura OU altura', () => {
    expect(classifySource(1920, 800)).toBe('1080p');
    expect(classifySource(1440, 1080)).toBe('1080p');
    expect(classifySource(3840, 1600)).toBe('2160p');
    expect(classifySource(1280, 532)).toBe('720p');
    expect(classifySource(640, 272)).toBe('360p');
  });
  it('gerável é a posição cuja caixa a fonte excede; só-upload é o complemento', () => {
    expect(generatableSlots(1920, 800)).toEqual(['720p', '360p']);
    expect(uploadOnlySlots(1920, 800)).toEqual(['2160p', '1080p']);
    expect(generatableSlots(640, 272)).toEqual([]);
    expect(uploadOnlySlots(640, 272)).toEqual(['2160p', '1080p', '720p', '360p']);
    expect(generatableSlots(2560, 1440)).toEqual(['1080p', '720p', '360p']);
    expect(generatableSlots(1600, 900)).toEqual(['720p', '360p']);
    expect(generatableSlots(3840, 2160)).toEqual(['1080p', '720p', '360p']);
  });
  it('caixas das posições', () => {
    expect(SLOT_BOX['720p']).toEqual({ width: 1280, height: 720 });
  });
});
