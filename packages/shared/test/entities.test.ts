import { describe, it, expect } from 'vitest';
import { TitleSchema, VersionSchema, Slot } from '../src/index.js';

describe('entidades', () => {
  it('aceita um título de filme mínimo', () => {
    const t = TitleSchema.parse({ id: 1, kind: 'movie', name: 'Drácula', originalName: null, year: 2025,
      overview: null, posterPath: null, backdropPath: null, genres: [], tmdbId: null, tmdbKind: null,
      runtime: null, createdAt: '2026-12-05T00:00:00.000Z', updatedAt: '2026-12-05T00:00:00.000Z' });
    expect(t.kind).toBe('movie');
  });
  it('recusa posição desconhecida', () => {
    expect(Slot.safeParse('4k').success).toBe(false);
    expect(Slot.options).toEqual(['original', '2160p', '1080p', '720p', '360p']);
  });
  it('versão nasce com estado da lista', () => {
    expect(VersionSchema.shape.state.options).toEqual(['off', 'queued', 'processing', 'ready', 'failed']);
  });
});
