import { normalizeLanguage } from '@friend-cine/shared';
import type { Db } from '../db/index.js';
import { isForcedName } from './subtitle-file.js';
import type { Prisma } from '../generated/mysql/client.js';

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
        forced: Boolean(s.disposition?.forced) || isForcedName(s.tags?.title ?? ''), // há arquivos que só dizem "(Forced)" no título
        isDefault: false, // o padrão da legenda é escolha do dono, nunca do arquivo
        supported,
      };
    });

  return { container: raw.format?.format_name ?? '', duration: num(raw.format?.duration), video, audio, subtitles };
}

/** Grava o probe na fonte e recria as faixas (idempotente: tentar de novo não duplica). */
export async function applyProbe(db: Db, sourceId: number, json: unknown, parsed: ParsedProbe): Promise<void> {
  const now = new Date();
  const v = parsed.video;
  await db.$transaction(async (tx) => {
    await tx.source.update({
      where: { id: sourceId },
      data: {
        probe: stripProbe(json) as Prisma.InputJsonValue, duration: parsed.duration, videoCodec: v?.codec ?? null,
        width: v?.width ?? null, height: v?.height ?? null, pixFmt: v?.pixFmt ?? null, hdr: v?.hdr ? 1 : 0, updatedAt: now,
      },
    });
    await tx.audioTrack.deleteMany({ where: { sourceId } });
    // a legenda enviada (stream_index nulo) sobrevive ao probe de novo
    await tx.subtitleTrack.deleteMany({ where: { sourceId, streamIndex: { not: null } } });
    await tx.audioTrack.createMany({
      data: parsed.audio.map((a) => ({
        sourceId, streamIndex: a.streamIndex, language: a.language, label: a.label, codec: a.codec, channels: a.channels,
        isOriginal: +a.isOriginal, isDefault: +a.isOriginal, state: 'queued', createdAt: now, updatedAt: now,
      })),
    });
    await tx.subtitleTrack.createMany({
      data: parsed.subtitles.map((s) => ({
        sourceId, streamIndex: s.streamIndex, language: s.language, label: s.label, format: s.format, forced: +s.forced,
        isDefault: +s.isDefault, supported: +s.supported, state: s.supported ? 'queued' : 'unsupported', createdAt: now, updatedAt: now,
      })),
    });
  });
}
