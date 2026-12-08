import { readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { MEDIA_PREFIX } from '@friend-cine/shared';
import { isForcedName } from './subtitle-file.js';

/** Média e pico (bit/s) medidos nos segmentos da playlist de mídia gerada. */
export function measureHls(dir: string): { average: number; peak: number } {
  const lines = readFileSync(path.join(dir, 'index.m3u8'), 'utf8').split(/\r?\n/);
  let total = 0;
  let seconds = 0;
  let peak = 0;
  let dur = 0;
  for (const line of lines) {
    if (line.startsWith('#EXTINF:')) dur = Number.parseFloat(line.slice(8));
    else if (line && !line.startsWith('#') && dur > 0) {
      const bytes = statSync(path.join(dir, line)).size;
      total += bytes;
      seconds += dur;
      peak = Math.max(peak, (bytes * 8) / dur);
      dur = 0;
    }
  }
  return { average: seconds ? Math.round((total * 8) / seconds) : 0, peak: Math.round(peak) };
}

const PROFILE_HEX: Record<string, string> = {
  'Constrained Baseline': '42E0', Baseline: '4200', Main: '4D40', High: '6400',
};

/** Codec RFC 6381 do H.264 (`avc1.640028`) a partir do perfil e nível do ffprobe. */
export function avc1(profile: string | null | undefined, level: number | null | undefined): string {
  const p = PROFILE_HEX[profile ?? ''] ?? '6400';
  const l = (level && level > 0 ? level : 40).toString(16).toUpperCase().padStart(2, '0');
  return `avc1.${p}${l}`;
}

/** Valor de atributo entre aspas no m3u8: rótulo vem do arquivo ou do dono, nunca pode quebrar a linha nem fechar aspas. */
// eslint-disable-next-line no-control-regex
const attr = (s: string) => s.replace(/["\u0000-\u001f\u007f]/g, '').trim() || '—';

/** Caminho relativo a DATA_DIR/media (sempre com "/") → URL pública. */
export const mediaUrl = (rel: string) => `${MEDIA_PREFIX}/${rel.split(path.sep).join('/')}`;

export interface MasterVersion {
  width: number | null;
  height: number | null;
  codec: string | null;
  bitrate: number | null;
  peak_bitrate: number | null;
  hls_dir: string;
}
export interface MasterAudio {
  language: string;
  label: string | null;
  is_default: number;
  is_original: number;
  rendition_dir: string;
}
export interface MasterSubtitle {
  language: string;
  label: string | null;
  forced: number;
  is_default: number;
  vtt_path: string;
}

/**
 * Nome da legenda no menu: o rótulo (ou o código do idioma, que o player troca pelo nome do idioma); a forçada ganha ", forçada" no fim,
 * porque o player ignora o atributo FORCED e duas legendas do mesmo idioma ficariam iguais. Rótulo que já diz forçada/forced não repete.
 */
export function subtitleName(s: Pick<MasterSubtitle, 'language' | 'label' | 'forced'>): string {
  const base = s.label ?? s.language;
  return s.forced && !isForcedName(base) ? `${base}, forçada` : base;
}

/** Reserva para o áudio no BANDWIDTH (a maior rendição: AAC 5.1 a 384 kb/s). */
const AUDIO_BANDWIDTH = 400_000;

/** Português: base `pt` ou `por`, sem diferenciar maiúsculas. */
export function isPortuguese(code: string): boolean {
  return /^(pt|por)(-|_|$)/i.test(code);
}
/** Preferência entre variantes completas: pt-BR (0) < pt/por (1) < pt-PT (2). */
function ptRank(code: string): number {
  const c = code.toLowerCase().replace('_', '-');
  return c === 'pt-br' ? 0 : c === 'pt-pt' ? 2 : 1;
}

/**
 * Legenda com DEFAULT=YES: a marcada como Padrão; se nenhuma, a reserva em português (desenho de 2026-12-07).
 * Áudio inicial não português: a completa pt-BR, depois pt/por, depois pt-PT, senão a forçada.
 * Áudio português ou `und`: só a forçada (a completa não liga sozinha). Empate: a primeira da lista.
 */
function pickDefaultSub(subs: MasterSubtitle[], audioLang: string | undefined): MasterSubtitle | undefined {
  const marked = subs.find((s) => s.is_default);
  if (marked) return marked;
  const pt = subs.filter((s) => isPortuguese(s.language));
  const forced = pt.find((s) => s.forced);
  if (audioLang === undefined || audioLang.toLowerCase() === 'und' || isPortuguese(audioLang)) return forced;
  const full = pt.filter((s) => !s.forced).sort((a, b) => ptRank(a.language) - ptRank(b.language))[0]; // sort estável: empate fica na ordem recebida
  return full ?? forced;
}

/** Master por requisição: versões `ready` e faixas `enabled` prontas, grupo único de áudio e de legenda (§7.5); DEFAULT da legenda: Padrão marcada ou reserva pt (pickDefaultSub). */
export function buildMaster(versions: MasterVersion[], audio: MasterAudio[], subs: MasterSubtitle[]): string {
  const out = ['#EXTM3U', '#EXT-X-VERSION:7', '#EXT-X-INDEPENDENT-SEGMENTS'];
  const defaultAudio = audio.find((a) => a.is_default) ?? audio.find((a) => a.is_original) ?? audio[0];
  const defaultSub = pickDefaultSub(subs, defaultAudio?.language);
  for (const a of audio)
    out.push(`#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="aud",NAME="${attr(a.label ?? a.language)}",LANGUAGE="${attr(a.language)}",` +
      `DEFAULT=${a === defaultAudio ? 'YES' : 'NO'},AUTOSELECT=YES,URI="${mediaUrl(a.rendition_dir)}/index.m3u8"`);
  for (const s of subs)
    out.push(`#EXT-X-MEDIA:TYPE=SUBTITLES,GROUP-ID="subs",NAME="${attr(subtitleName(s))}",LANGUAGE="${attr(s.language)}",` +
      `DEFAULT=${s === defaultSub ? 'YES' : 'NO'},AUTOSELECT=${s === defaultSub ? 'YES' : 'NO'},FORCED=${s.forced ? 'YES' : 'NO'},` +
      `URI="${mediaUrl(s.vtt_path.replace(/\.vtt$/, '.m3u8'))}"`);
  const sorted = [...versions].sort((a, b) => (b.height ?? 0) - (a.height ?? 0));
  for (const v of sorted) {
    const bw = (v.peak_bitrate ?? v.bitrate ?? 0) + (audio.length ? AUDIO_BANDWIDTH : 0);
    const codecs = [v.codec ?? 'avc1.640028', ...(audio.length ? ['mp4a.40.2'] : [])].join(',');
    const parts = [`BANDWIDTH=${Math.max(1, bw)}`];
    if (v.bitrate) parts.push(`AVERAGE-BANDWIDTH=${v.bitrate + (audio.length ? AUDIO_BANDWIDTH / 2 : 0)}`);
    if (v.width && v.height) parts.push(`RESOLUTION=${v.width}x${v.height}`);
    parts.push(`CODECS="${codecs}"`);
    if (audio.length) parts.push('AUDIO="aud"');
    if (subs.length) parts.push('SUBTITLES="subs"');
    out.push(`#EXT-X-STREAM-INF:${parts.join(',')}`, `${mediaUrl(v.hls_dir)}/index.m3u8`);
  }
  return out.join('\n') + '\n';
}
