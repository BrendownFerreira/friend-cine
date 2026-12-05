import { z } from 'zod';

export const TitleKind = z.enum(['movie', 'series', 'anime', 'other']);
export type TitleKind = z.infer<typeof TitleKind>;

export const Slot = z.enum(['original', '2160p', '1080p', '720p', '360p']);
export type Slot = z.infer<typeof Slot>;

export const SourceRole = z.enum(['original', 'custom']);
export type SourceRole = z.infer<typeof SourceRole>;

export const VersionState = z.enum(['off', 'queued', 'processing', 'ready', 'failed']);
export type VersionState = z.infer<typeof VersionState>;

export const VersionOrigin = z.enum(['passthrough', 'generated', 'custom']);
export type VersionOrigin = z.infer<typeof VersionOrigin>;

export const TrackState = z.enum(['queued', 'processing', 'ready', 'failed', 'unsupported']);
export type TrackState = z.infer<typeof TrackState>;

export const JobKind = z.enum(['probe', 'video', 'audio', 'subtitle', 'thumbnails', 'preview']);
export type JobKind = z.infer<typeof JobKind>;

export const JobResource = z.enum(['gpu', 'cpu', 'io']);
export type JobResource = z.infer<typeof JobResource>;

export const JobState = z.enum(['queued', 'running', 'done', 'failed', 'canceled']);
export type JobState = z.infer<typeof JobState>;

export const TmdbKind = z.enum(['movie', 'tv']);
export type TmdbKind = z.infer<typeof TmdbKind>;
