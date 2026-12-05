import { describe, it, expect } from 'vitest';
import {
  TitleSchema, VersionSchema, Slot, SourceSchema, TmdbKind, JobSchema, TitleDetailSchema, EpisodeListItemSchema,
} from '../src/index.js';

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

const now = '2026-12-05T00:00:00.000Z';
const source = { id: 1, playableId: 1, role: 'original', slot: null, size: 1, probe: {}, duration: 1, videoCodec: 'h264',
  width: 1920, height: 800, pixFmt: 'yuv420p', hdr: false, createdAt: now, updatedAt: now };

describe('revisão: entidades', () => {
  it('fonte: papel e posição coerentes, sem caminho do servidor', () => {
    expect(SourceSchema.safeParse(source).success).toBe(true);
    expect(SourceSchema.safeParse({ ...source, role: 'custom', slot: '1080p' }).success).toBe(true);
    expect(SourceSchema.safeParse({ ...source, role: 'custom', slot: null }).success).toBe(false);
    expect(SourceSchema.safeParse({ ...source, role: 'custom', slot: 'original' }).success).toBe(false);
    expect(SourceSchema.safeParse({ ...source, slot: '720p' }).success).toBe(false);
    expect('path' in SourceSchema.parse({ ...source, path: '/x' })).toBe(false);
  });
  it('tmdbKind é movie|tv', () => {
    expect(TmdbKind.options).toEqual(['movie', 'tv']);
    expect(TitleSchema.shape.tmdbKind.safeParse('anime').success).toBe(false);
  });
  it('job leva etaSeconds, playableId e label', () => {
    const job = { id: 1, kind: 'video', resource: 'gpu', state: 'queued', progress: 0, fps: null, etaSeconds: null,
      payload: null, error: null, pid: null, attempts: 0, startedAt: null, finishedAt: null, targetType: 'version',
      targetId: 3, playableId: 1, label: 'Filme — 720p', createdAt: now, updatedAt: now };
    expect(JobSchema.safeParse(job).success).toBe(true);
    expect(JobSchema.safeParse({ ...job, label: undefined }).success).toBe(false);
  });
  it('detalhe do título lista os playables', () => {
    const t = { id: 1, kind: 'movie', name: 'X', originalName: null, year: null, overview: null, posterPath: null,
      backdropPath: null, genres: [], tmdbId: null, tmdbKind: null, runtime: null, createdAt: now, updatedAt: now };
    const p = { id: 2, episodeId: null, originalSourceId: null, originalState: null, posterPath: null, previewPath: null };
    expect(TitleDetailSchema.safeParse({ ...t, playables: [p] }).success).toBe(true);
    expect(TitleDetailSchema.safeParse(t).success).toBe(false);
  });
  it('episódio da lista liga ao playable', () => {
    const e = { id: 1, seasonId: 1, number: 1, name: null, overview: null, stillPath: null, airDate: null,
      createdAt: now, updatedAt: now };
    expect(EpisodeListItemSchema.safeParse({ ...e, playableId: 5, state: 'ready' }).success).toBe(true);
    expect(EpisodeListItemSchema.safeParse({ ...e, playableId: null, state: null }).success).toBe(true);
    expect(EpisodeListItemSchema.safeParse(e).success).toBe(false);
  });
});
