import path from 'node:path';
import { SLOT_BOX, type Slot } from '@friend-cine/shared';
import { encoderArgs, encoderUpload, type Encoder } from './encoder.js';
import type { VideoInfo } from './probe.js';

/** Alvo de 6 s por segmento, fMP4 (CMAF), playlist VOD (§7.5). */
export function hlsArgs(dir: string): string[] {
  // o muxer HLS só entende "/" ao achar a pasta da playlist; com "\" o init.mp4 iria para a pasta atual
  const outDir = dir.split(path.sep).join('/');
  return ['-f', 'hls', '-hls_time', '6', '-hls_playlist_type', 'vod', '-hls_segment_type', 'fmp4',
    '-hls_flags', 'independent_segments', '-hls_fmp4_init_filename', 'init.mp4',
    '-hls_segment_filename', `${outDir}/seg-%05d.m4s`, `${outDir}/index.m3u8`];
}

const COPY_PROFILES = new Set(['Baseline', 'Constrained Baseline', 'Main', 'High']);
/** O que a 3060 (NVDEC) decodifica sem passar pela CPU. */
const GPU_DECODABLE = new Set(['h264', 'hevc', 'av1', 'vp9', 'vp8', 'mpeg2video', 'mpeg4', 'vc1']);

/** H.264 8-bit 4:2:0, perfil até High, SDR: o navegador toca, então só se copia (§7.2). */
export function isCopyable(v: VideoInfo): boolean {
  return v.codec === 'h264' && !v.hdr && v.bitDepth === 8 && (v.pixFmt === 'yuv420p' || v.pixFmt === 'yuvj420p') &&
    COPY_PROFILES.has(v.profile ?? '');
}

/** Cabe na caixa sem distorcer e sem aumentar, lados pares. */
export function fitInto(width: number, height: number, box: { width: number; height: number } | null) {
  const scale = box ? Math.min(1, box.width / width, box.height / height) : 1;
  const even = (n: number) => Math.max(2, Math.round(n / 2) * 2);
  return { width: even(width * scale), height: even(height * scale) };
}

/** Caixa da posição (§7.2); `original` mantém o tamanho da fonte. */
export const fitBox = (width: number, height: number, slot: Slot) =>
  fitInto(width, height, slot === 'original' ? null : SLOT_BOX[slot]);

/** -cq por posição (§7.2): 19 na original, de 20 (1080p) a 23 (360p). */
export const SLOT_QUALITY: Record<Slot, number> = { original: 19, '2160p': 19, '1080p': 20, '720p': 21, '360p': 23 };

/** zscale + tonemap=hable: HDR (PQ/HLG) vira SDR BT.709 8-bit. */
const toneMap = (w: number, h: number) =>
  `zscale=t=linear:npl=100,format=gbrpf32le,zscale=p=bt709,tonemap=tonemap=hable:desat=0,` +
  `zscale=t=bt709:m=bt709:r=tv:w=${w}:h=${h},format=yuv420p`;

export type Keyframes = 'source' | 'gop2';

export interface VideoPlan {
  copy: boolean;
  /** pipeline inteiro na GPU (decodificar, escalar e codificar) */
  gpu: boolean;
  width: number;
  height: number;
  args: string[];
}

export interface VideoPlanInput {
  input: string;
  outDir: string;
  video: VideoInfo;
  slot: Slot;
  encoder: Encoder;
  /**
   * Quadros-chave alinhados entre as versões da mesma fonte: com a original copiada, as geradas forçam quadro-chave
   * onde a fonte tem (`source`), e a cópia corta os segmentos nos mesmos pontos; com a original gerada, todas usam GOP fixo de 2 s.
   */
  keyframes: Keyframes;
  /** false = refazer com decodificação/escala na CPU (fallback quando a GPU falha) */
  allowGpu?: boolean;
  /** taxa média do arquivo de origem (bit/s), para o teto da codificação */
  sourceBitrate?: number | null;
}

/**
 * Teto de taxa: sem ele, -cq 19–23 sobre um WEB-DL já comprimido gerou um 720p MAIOR que a original (medido:
 * 2,97 contra 2,25 Mb/s). Posição gerada: taxa da fonte × (área de saída / área da fonte)^0,75. Original gerada
 * (HEVC/AV1 → H.264, que precisa de mais bits): 2× a fonte.
 */
export function bitrateCap(slot: Slot, src: { width: number; height: number }, out: { width: number; height: number },
  sourceBitrate: number): number {
  if (slot === 'original') return Math.round(sourceBitrate * 2);
  return Math.round(sourceBitrate * ((out.width * out.height) / (src.width * src.height)) ** 0.75);
}

export function planVideo(p: VideoPlanInput): VideoPlan {
  const { video: v } = p;
  if (p.slot === 'original' && isCopyable(v))
    return { copy: true, gpu: false, width: v.width, height: v.height,
      args: ['-i', p.input, '-map', `0:${v.streamIndex}`, '-an', '-sn', '-dn', '-c:v', 'copy', ...hlsArgs(p.outDir)] };

  const { width, height } = fitBox(v.width, v.height, p.slot);
  const gpu = (p.allowGpu ?? true) && p.encoder === 'nvenc' && !v.hdr && GPU_DECODABLE.has(v.codec);
  const keyframes = p.keyframes === 'source'
    ? ['-force_key_frames', 'source']
    : ['-force_key_frames', 'expr:gte(t,n_forced*2)'];
  // GOP enorme: só os quadros-chave forçados existem, então todas as versões cortam os segmentos nos mesmos instantes
  const gop = ['-g', '100000', ...(p.encoder === 'nvenc' ? ['-forced-idr', '1'] : [])];
  const up = encoderUpload(p.encoder);
  // shortcut: assume pixel quadrado (SAR 1:1), comum em arquivos atuais; tratar SAR se aparecer fonte anamórfica
  const filter = gpu
    ? `scale_cuda=${width}:${height}:format=yuv420p`
    : [v.hdr ? toneMap(width, height) : `scale=${width}:${height},format=yuv420p`, up.filter].filter(Boolean).join(',');
  const input = gpu ? ['-hwaccel', 'cuda', '-hwaccel_output_format', 'cuda', '-i', p.input] : [...up.input, '-i', p.input];
  const cap = p.sourceBitrate ? bitrateCap(p.slot, v, { width, height }, p.sourceBitrate) : null;
  const rate = cap ? ['-maxrate', String(cap), '-bufsize', String(cap * 2)] : [];
  return {
    copy: false, gpu, width, height,
    args: [...input, '-map', `0:${v.streamIndex}`, '-an', '-sn', '-dn', '-vf', filter,
      ...encoderArgs(p.encoder, SLOT_QUALITY[p.slot]), ...rate, ...keyframes, ...gop, ...hlsArgs(p.outDir)],
  };
}

export interface AudioPlanInput {
  input: string;
  outDir: string;
  streamIndex: number;
  codec: string | null;
  profile: string | null;
  channels: number | null;
}

/** AAC-LC até 6 canais → cópia; o resto → AAC 2.0 192 kb/s, ou 5.1 384 kb/s se a fonte é surround (§7.3). */
export function planAudio(a: AudioPlanInput): { copy: boolean; args: string[] } {
  const ch = a.channels ?? 2;
  const copy = a.codec === 'aac' && (a.profile ?? 'LC') === 'LC' && ch <= 6;
  const codec = copy ? ['-c:a', 'copy']
    : ch > 2 ? ['-c:a', 'aac', '-b:a', '384k', '-ac', '6']
      : ['-c:a', 'aac', '-b:a', '192k', '-ac', '2'];
  return { copy, args: ['-i', a.input, '-map', `0:${a.streamIndex}`, '-vn', '-sn', '-dn', ...codec, ...hlsArgs(a.outDir)] };
}

export const planSubtitle = (input: string, streamIndex: number, outFile: string): string[] =>
  ['-i', input, '-map', `0:${streamIndex}`, '-c:s', 'webvtt', '-f', 'webvtt', outFile];

/** Playlist de um segmento só para a rendição de legenda (HLS não aceita .vtt solto no master). */
export const subtitlePlaylist = (vttName: string, duration: number): string =>
  ['#EXTM3U', '#EXT-X-VERSION:3', `#EXT-X-TARGETDURATION:${Math.ceil(duration)}`, '#EXT-X-MEDIA-SEQUENCE:0',
    '#EXT-X-PLAYLIST-TYPE:VOD', `#EXTINF:${duration.toFixed(3)},`, vttName, '#EXT-X-ENDLIST', ''].join('\n');

export const THUMB = { width: 240, every: 10, cols: 10, rows: 10 } as const;

export function thumbHeight(v: VideoInfo): number {
  return Math.max(2, Math.round((THUMB.width * v.height) / v.width / 2) * 2);
}

/** Sprite da barra: um quadro a cada 10 s, 240 px, folhas 10×10. Só decodifica quadros-chave (leve). */
export function planThumbs(input: string, dir: string, v: VideoInfo): string[] {
  const vf = `${v.hdr ? toneMap(v.width, v.height) + ',' : ''}fps=1/${THUMB.every},scale=${THUMB.width}:${thumbHeight(v)},` +
    `tile=${THUMB.cols}x${THUMB.rows}`;
  return ['-skip_frame', 'nokey', '-i', input, '-map', `0:${v.streamIndex}`, '-an', '-sn', '-dn', '-vf', vf, '-q:v', '5',
    path.join(dir, 'sprite-%03d.jpg')];
}

const vttTime = (s: number) => {
  const ms = Math.round(s * 1000);
  const h = Math.floor(ms / 3_600_000);
  const m = Math.floor(ms / 60_000) % 60;
  const sec = Math.floor(ms / 1000) % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}.${String(ms % 1000).padStart(3, '0')}`;
};

export function thumbsVtt(duration: number, v: VideoInfo): string {
  const h = thumbHeight(v);
  const per = THUMB.cols * THUMB.rows;
  const n = Math.max(1, Math.ceil(duration / THUMB.every));
  const cues = ['WEBVTT', ''];
  for (let i = 0; i < n; i++) {
    const sheet = String(Math.floor(i / per) + 1).padStart(3, '0');
    const x = (i % THUMB.cols) * THUMB.width;
    const y = Math.floor((i % per) / THUMB.cols) * h;
    cues.push(`${vttTime(i * THUMB.every)} --> ${vttTime(Math.min((i + 1) * THUMB.every, duration))}`,
      `sprite-${sheet}.jpg#xywh=${x},${y},${THUMB.width},${h}`, '');
  }
  return cues.join('\n');
}

/** Prévia de hover: 8 trechos de 1,5 s entre 10% e 85% da duração, 480p, sem áudio (§7.6). */
export function planPreview(input: string, outFile: string, v: VideoInfo, duration: number, encoder: Encoder): string[] {
  const clip = 1.5;
  const starts = duration >= 16
    ? Array.from({ length: 8 }, (_, i) => duration * (0.1 + (i * 0.75) / 7))
    : [0];
  const len = starts.length === 1 ? Math.min(duration, 12) : clip;
  const { width: w, height: h } = fitInto(v.width, v.height, { width: 854, height: 480 });
  const up = encoderUpload(encoder);
  const inputs = starts.flatMap((s) => ['-ss', s.toFixed(3), '-t', String(len), '-i', input]);
  const each = starts.map((_, i) =>
    `[${i}:${v.streamIndex}]${v.hdr ? toneMap(w, h) : `scale=${w}:${h},format=yuv420p`},setsar=1,fps=24[v${i}]`);
  const tail = up.filter ? `,${up.filter}` : '';
  const graph = `${each.join(';')};${starts.map((_, i) => `[v${i}]`).join('')}concat=n=${starts.length}:v=1:a=0${tail}[out]`;
  return [...up.input, ...inputs, '-filter_complex', graph, '-map', '[out]', '-an', ...encoderArgs(encoder, 28),
    '-movflags', '+faststart', outFile];
}

/** Pôster de reserva: quadro representativo perto de 20% da duração (o filtro thumbnail evita quadro preto). */
export function planPoster(input: string, outFile: string, v: VideoInfo, duration: number): string[] {
  const { width, height } = fitBox(v.width, v.height, '720p');
  const vf = `${v.hdr ? toneMap(width, height) : `scale=${width}:${height}`},thumbnail=50`;
  return ['-ss', (duration * 0.2).toFixed(3), '-i', input, '-map', `0:${v.streamIndex}`, '-an', '-sn', '-vf', vf,
    '-frames:v', '1', '-q:v', '3', outFile];
}
