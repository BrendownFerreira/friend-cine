import { describe, it, expect } from 'vitest';
import {
  TitleSchema, VersionSchema, Slot, SourceSchema, TmdbKind, JobSchema, TitleDetailSchema, EpisodeListItemSchema,
  TitleListItemSchema, SubtitleTrackSchema, AudioTrackSchema, ActivitySchema, JobTargetType, ActivityEntity, ActivityAction,
  SeasonSchema, SeasonListItemSchema, EpisodeSchema, RoomSchema, TitleKind, CollectionItemSchema, CollectionKind, CollectionRole,
} from '../src/index.js';

describe('entidades', () => {
  it('aceita um título de filme mínimo', () => {
    const t = TitleSchema.parse({ id: 1, kind: 'movie', name: 'Drácula', originalName: null, year: 2025,
      overview: null, posterUrl: null, backdropUrl: null, categories: [], genres: [], tags: [], collections: [], tmdbId: null, tmdbKind: null,
      runtime: null, ageRating: null, ageRatingSource: null, voteAverage: null, voteCount: null, tagline: null, status: null, releaseDate: null, countries: [], trailerKey: null, logoUrl: null, createdAt: '2026-12-05T00:00:00.000Z', updatedAt: '2026-12-05T00:00:00.000Z' });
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
    const t = { id: 1, kind: 'movie', name: 'X', originalName: null, year: null, overview: null, posterUrl: null,
      backdropUrl: null, categories: [], genres: [], tags: [], collections: [], tmdbId: null, tmdbKind: null, runtime: null, ageRating: null, ageRatingSource: null, voteAverage: null, voteCount: null, tagline: null, status: null, releaseDate: null, countries: [], trailerKey: null, logoUrl: null, createdAt: now, updatedAt: now };
    const p = { id: 2, episodeId: null, originalSourceId: null, originalState: null, posterUrl: null, previewUrl: null };
    expect(TitleDetailSchema.safeParse({ ...t, quality: null, audio: { dubbed: false, subtitled: true, surround: false }, credits: { directors: [], creators: [], cast: [{ id: 3, tmdbId: 30, name: 'Ana', photoUrl: null, character: 'Rosa' }] }, companies: { studios: [], networks: [] }, playables: [p], collectionPaths: [[{ id: 1, name: 'Marvel' }, { id: 2, name: 'Homem-Aranha' }]] }).success).toBe(true);
    expect(TitleDetailSchema.safeParse({ ...t, quality: null, audio: { dubbed: false, subtitled: true, surround: false }, credits: { directors: [], creators: [], cast: [{ id: 3, tmdbId: 30, name: 'Ana', photoUrl: null, character: 'Rosa' }] }, companies: { studios: [], networks: [] }, playables: [p] }).success).toBe(false);
    expect(TitleDetailSchema.safeParse(t).success).toBe(false);
  });
  it('temporada da lista traz quantos episódios têm arquivo', () => {
    const s = { id: 1, titleId: 1, number: 3, name: null, overview: null, posterUrl: null, createdAt: now, updatedAt: now };
    expect(SeasonListItemSchema.safeParse({ ...s, episodesWithFile: 0 }).success).toBe(true);
    expect(SeasonListItemSchema.safeParse(s).success).toBe(false);
    expect(SeasonListItemSchema.safeParse({ ...s, episodesWithFile: -1 }).success).toBe(false);
    expect(SeasonSchema.safeParse(s).success).toBe(true); // a temporada pura segue sem o campo
  });
  it('episódio da lista liga ao playable', () => {
    const e = { id: 1, seasonId: 1, number: 1, name: null, overview: null, stillUrl: null, airDate: null,
      createdAt: now, updatedAt: now };
    const li = { ...e, playableId: 5, state: 'ready', previewUrl: '/media/5/preview.mp4', posterUrl: '/media/5/poster.jpg' };
    expect(EpisodeListItemSchema.safeParse(li).success).toBe(true);
    expect(EpisodeListItemSchema.safeParse({ ...li, playableId: null, state: null, previewUrl: null, posterUrl: null }).success).toBe(true);
    expect(EpisodeListItemSchema.safeParse(e).success).toBe(false);
    expect(EpisodeListItemSchema.safeParse({ ...li, previewUrl: undefined }).success).toBe(false);
  });
});

describe('onda final: URLs, enums e lista', () => {
  const title = { id: 1, kind: 'movie', name: 'X', originalName: null, year: null, overview: null, posterUrl: '/images/1.jpg',
    backdropUrl: null, categories: [], genres: [], tags: [], collections: [], tmdbId: null, tmdbKind: null, runtime: null, ageRating: null, ageRatingSource: null, voteAverage: null, voteCount: null, tagline: null, status: null, releaseDate: null, countries: [], trailerKey: null, logoUrl: null, createdAt: now, updatedAt: now };

  it('a API expõe URLs, nunca caminhos de disco', () => {
    expect('posterPath' in TitleSchema.shape).toBe(false);
    expect(Object.keys(TitleSchema.shape)).toEqual(expect.arrayContaining(['posterUrl', 'backdropUrl']));
    expect(Object.keys(SeasonSchema.shape)).toContain('posterUrl');
    expect(Object.keys(EpisodeSchema.shape)).toContain('stillUrl');
    expect(Object.keys(RoomSchema.shape)).toContain('posterUrl');
    expect(Object.keys(VersionSchema.shape)).not.toContain('hlsDir');
    expect(Object.keys(AudioTrackSchema.shape)).not.toContain('renditionDir');
    expect(Object.keys(SubtitleTrackSchema.shape)).not.toContain('vttPath');
    expect(Object.keys(SubtitleTrackSchema.shape)).toContain('vttUrl');
  });
  it('lista de títulos leva previewUrl', () => {
    expect(TitleListItemSchema.safeParse({ ...title, previewUrl: '/media/1/preview.mp4', quality: '4K' }).success).toBe(true);
    expect(TitleListItemSchema.safeParse({ ...title, previewUrl: null, quality: null }).success).toBe(true);
    expect(TitleListItemSchema.safeParse(title).success).toBe(false);
  });
  it('legenda tem vttUrl anulável', () => {
    const sub = { id: 1, sourceId: 1, streamIndex: 2, language: 'por', label: null, format: 'srt', forced: false, enabled: true,
      isDefault: false, supported: true, vttUrl: '/media/1/sub.vtt', state: 'ready', createdAt: now, updatedAt: now };
    expect(SubtitleTrackSchema.safeParse(sub).success).toBe(true);
    expect(SubtitleTrackSchema.safeParse({ ...sub, vttUrl: null }).success).toBe(true);
    expect(SubtitleTrackSchema.safeParse({ ...sub, vttUrl: undefined }).success).toBe(false);
  });
  it('alvo do job é enum', () => {
    expect(JobTargetType.options).toEqual(['source', 'version', 'audio_track', 'subtitle_track']);
    const job = { id: 1, kind: 'video', resource: 'gpu', state: 'queued', progress: 0, fps: null, etaSeconds: null,
      payload: null, error: null, pid: null, attempts: 0, startedAt: null, finishedAt: null, targetType: 'playable',
      targetId: 3, playableId: 1, label: 'x', createdAt: now, updatedAt: now };
    expect(JobSchema.safeParse(job).success).toBe(false);
    expect(JobSchema.safeParse({ ...job, targetType: 'version' }).success).toBe(true);
    expect(JobSchema.safeParse({ ...job, targetType: null }).success).toBe(true);
  });
  it('atividade tem entidade e ação em enum', () => {
    expect(ActivityEntity.options).toEqual(['title', 'season', 'episode', 'playable', 'source', 'version', 'audio_track',
      'subtitle_track', 'job', 'incoming', 'room', 'collection', 'category', 'genre', 'tag', 'torrent', 'account', 'role', 'session', 'setting', 'invite']);
    expect(ActivityAction.options).toEqual(['create', 'update', 'delete', 'classify', 'discard', 'upload', 'replace',
      'activate', 'deactivate', 'cancel', 'retry', 'download', 'login', 'logout']);
    const a = { id: 1, at: now, actor: 'Ana', accountId: null, entity: 'title', entityId: 1, action: 'create', before: null, after: null,
      summary: 's', createdAt: now, updatedAt: now };
    expect(ActivitySchema.safeParse(a).success).toBe(true);
    expect(ActivitySchema.safeParse({ ...a, accountId: 7 }).success).toBe(true);
    expect(ActivitySchema.safeParse({ ...a, accountId: undefined }).success).toBe(false);
    expect(ActivitySchema.safeParse({ ...a, entity: 'filme' }).success).toBe(false);
    expect(ActivitySchema.safeParse({ ...a, action: 'explodir' }).success).toBe(false);
  });
});

describe('organização do catálogo', () => {
  const collection = { id: 2, name: 'Homem-Aranha', names: { 'pt-BR': 'Homem-Aranha' }, kind: 'franchise', tmdbCollectionId: null,
    posterUrl: null, backdropUrl: null, count: 1, createdAt: now, updatedAt: now };

  it('formato sem anime; tipo e papel da coleção em lista fixa', () => {
    expect(TitleKind.safeParse('anime').success).toBe(false);
    expect(TitleKind.options).toEqual(['movie', 'series', 'other']);
    expect(CollectionKind.options).toEqual(['universe', 'franchise', 'saga', 'theme', 'studio']);
    expect(CollectionRole.options).toEqual(['main', 'prequel', 'sequel', 'spinoff', 'special', 'crossover', 'related']);
  });
  it('item de coleção pode ser uma coleção filha, com papel e posição', () => {
    expect(CollectionItemSchema.safeParse({ type: 'collection', role: 'spinoff', position: 0, collection }).success).toBe(true);
    expect(CollectionItemSchema.safeParse({ type: 'collection', role: 'prelúdio', position: 0, collection }).success).toBe(false);
    expect(CollectionItemSchema.safeParse({ type: 'title', role: 'main', position: 0, collection }).success).toBe(false);
  });
  it('título leva categorias, gêneros e tags com id', () => {
    const t = { id: 1, kind: 'series', name: 'X', originalName: null, year: null, overview: null, posterUrl: null, backdropUrl: null,
      categories: [{ id: 1, slug: 'anime', name: 'Anime' }], genres: [{ id: 3, name: 'Isekai', parentId: 2 }], tags: [{ id: 4, name: 'distopia' }],
      collections: [{ id: 2, name: 'Homem-Aranha', kind: 'franchise', role: 'main', position: 0 }], tmdbId: null, tmdbKind: null, runtime: null, ageRating: null, ageRatingSource: null, voteAverage: null, voteCount: null, tagline: null, status: null, releaseDate: null, countries: [], trailerKey: null, logoUrl: null,
      createdAt: now, updatedAt: now };
    expect(TitleSchema.safeParse(t).success).toBe(true);
    expect(TitleSchema.safeParse({ ...t, genres: ['Drama'] }).success).toBe(false);
  });
});
