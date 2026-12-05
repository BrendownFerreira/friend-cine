import { normalizeLanguage } from '@friend-cine/shared';
import type { Db } from '../db/index.js';

interface RawStream {
  index: number;
  codec_type?: string;
  codec_name?: string;
  profile?: string;
  level?: number;
  pix_fmt?: string;
  width?: number;
  height?: number;
  channels?: number;
  color_transfer?: string;
  avg_frame_rate?: string;
  r_frame_rate?: string;
  bits_per_raw_sample?: string;
  disposition?: Record<string, number>;
  tags?: Record<string, string>;
}
interface RawProbe {
  streams?: RawStream[];
  format?: { duration?: string; format_name?: string; filename?: string };
}

export interface VideoInfo {
  /** índice do stream no arquivo (a capa embutida pode vir antes) */
  streamIndex: number;
  codec: string;
  profile: string | null;
  level: number | null;
  pixFmt: string | null;
  width: number;
  height: number;
  fps: number | null;
  bitDepth: number;
  hdr: boolean;
}

export interface AudioInfo {
  streamIndex: number;
  language: string;
  label: string | null;
  codec: string | null;
  profile: string | null;
  channels: number | null;
  isOriginal: boolean;
}

export interface SubtitleInfo {
  streamIndex: number;
  language: string;
  label: string | null;
  format: string | null;
  forced: boolean;
  isDefault: boolean;
  supported: boolean;
}

export interface ParsedProbe {
  /** contêiner reconhecido (`format_name` do ffprobe) */
  container: string;
  duration: number | null;
  video: VideoInfo | null;
  audio: AudioInfo[];
  subtitles: SubtitleInfo[];
}

/**
 * Contêineres de vídeo aceitos. Playlists e listas (hls, concat, image2…) ficam de fora: um arquivo enviado que seja
 * uma delas faria o FFmpeg ler outros arquivos do disco e servi-los como mídia.
 */
const CONTAINERS = new Set(['matroska', 'webm', 'mov', 'mp4', 'avi', 'mpegts', 'mpeg', 'flv', 'asf', 'ogg']);
export const isVideoContainer = (formatName: string) => formatName.split(',').some((f) => CONTAINERS.has(f));

/** O JSON do ffprobe sem o caminho do arquivo (não sai pela API). */
export function stripProbe(json: unknown): unknown {
  const raw = json as RawProbe;
  if (!raw.format) return json;
  const format = { ...raw.format };
  delete format.filename;
  return { ...raw, format };
}

const TEXT_SUBS = new Set(['subrip', 'srt', 'ass', 'ssa', 'mov_text', 'webvtt', 'text']);
const HDR_TRANSFERS = new Set(['smpte2084', 'arib-std-b67']);

/** Título de faixa vindo do arquivo: sem caracteres de controle, curto; vazio vira null. */
export function cleanLabel(s: string | null | undefined): string | null {
  // eslint-disable-next-line no-control-regex
  const t = (s ?? '').replace(/[\u0000-\u001f\u007f]+/g, ' ').trim().slice(0, 100);
  return t || null;
}

const num = (v: unknown) => {
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};

function fps(rate: string | undefined): number | null {
  const [a, b] = (rate ?? '').split('/').map(Number);
  return a && b ? a / b : null;
}

export function parseProbe(json: unknown): ParsedProbe {
  const raw = json as RawProbe;
  const streams = raw.streams ?? [];
  const v = streams.find((s) => s.codec_type === 'video' && !s.disposition?.attached_pic);
  const video: VideoInfo | null =
    v && v.width && v.height
      ? {
          streamIndex: v.index,
          codec: v.codec_name ?? 'unknown',
          profile: v.profile ?? null,
          level: num(v.level),
          pixFmt: v.pix_fmt ?? null,
          width: v.width,
          height: v.height,
          fps: fps(v.avg_frame_rate) ?? fps(v.r_frame_rate),
          bitDepth: Number(/p(\d+)/.exec(v.pix_fmt ?? '')?.[1] ?? v.bits_per_raw_sample ?? 8) || 8,
          hdr: HDR_TRANSFERS.has(v.color_transfer ?? ''),
        }
      : null;

  const audioRaw = streams.filter((s) => s.codec_type === 'audio');
  // áudio "original" = a faixa marcada como padrão; sem marca, a primeira (§6)
  const originalIdx = (audioRaw.find((s) => s.disposition?.default) ?? audioRaw[0])?.index;
  const audio = audioRaw.map((s) => ({
    streamIndex: s.index,
    language: normalizeLanguage(s.tags?.language),
    label: cleanLabel(s.tags?.title),
    codec: s.codec_name ?? null,
    profile: s.profile ?? null,
    channels: num(s.channels),
    isOriginal: s.index === originalIdx,
  }));

  const subtitles = streams
    .filter((s) => s.codec_type === 'subtitle')
    .map((s) => {
      const format = s.codec_name ?? null;
      const supported = TEXT_SUBS.has(format ?? '');
      const title = cleanLabel(s.tags?.title);
      // ASS/SSA viram WebVTT sem estilo: fica registrado no rótulo (§7.4)
      const label = format === 'ass' || format === 'ssa' ? cleanLabel(`${title ?? ''} (sem estilo)`) : title;
      return {
        streamIndex: s.index,
        language: normalizeLanguage(s.tags?.language),
        label,
        format,
        forced: Boolean(s.disposition?.forced),
        isDefault: Boolean(s.disposition?.default),
        supported,
      };
    });

  return { container: raw.format?.format_name ?? '', duration: num(raw.format?.duration), video, audio, subtitles };
}

/** Grava o probe na fonte e recria as faixas (idempotente: tentar de novo não duplica). */
export function applyProbe(db: Db, sourceId: number, json: unknown, parsed: ParsedProbe): void {
  const now = new Date().toISOString();
  const v = parsed.video;
  db.transaction(() => {
    db.prepare(
      `UPDATE sources SET probe = ?, duration = ?, video_codec = ?, width = ?, height = ?, pix_fmt = ?, hdr = ?, updated_at = ?
       WHERE id = ?`,
    ).run(JSON.stringify(stripProbe(json)), parsed.duration, v?.codec ?? null, v?.width ?? null, v?.height ?? null,
      v?.pixFmt ?? null, v?.hdr ? 1 : 0, now, sourceId);
    db.prepare('DELETE FROM audio_tracks WHERE source_id = ?').run(sourceId);
    db.prepare('DELETE FROM subtitle_tracks WHERE source_id = ?').run(sourceId);
    const insA = db.prepare(
      `INSERT INTO audio_tracks (source_id, stream_index, language, label, codec, channels, is_original, is_default, state, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'queued', ?, ?)`,
    );
    for (const a of parsed.audio)
      insA.run(sourceId, a.streamIndex, a.language, a.label, a.codec, a.channels, +a.isOriginal, +a.isOriginal, now, now);
    const insS = db.prepare(
      `INSERT INTO subtitle_tracks (source_id, stream_index, language, label, format, forced, is_default, supported, state, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    for (const s of parsed.subtitles)
      insS.run(sourceId, s.streamIndex, s.language, s.label, s.format, +s.forced, +s.isDefault, +s.supported,
        s.supported ? 'queued' : 'unsupported', now, now);
  })();
}
