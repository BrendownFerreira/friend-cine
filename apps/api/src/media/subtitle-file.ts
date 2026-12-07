import { AppError } from '../errors.js';

const T = String.raw`(?:(\d+):)?(\d{2}):(\d{2})[,.](\d{3})`;
const CUE = new RegExp(`^${T}[ \t]+-->[ \t]+${T}(?:[ \t]+(.*))?$`);

const fmt = (ms: number) => {
  const p = (n: number, w = 2) => String(n).padStart(w, '0');
  return `${p(Math.floor(ms / 3600000))}:${p(Math.floor(ms / 60000) % 60)}:${p(Math.floor(ms / 1000) % 60)}.${p(ms % 1000, 3)}`;
};
const ms = (h: string | undefined, m: string, s: string, f: string) => ((Number(h ?? 0) * 60 + Number(m)) * 60 + Number(s)) * 1000 + Number(f);

/** Converte SRT/VTT em WebVTT limpo. Falas sem texto ou com fim < início são descartadas. */
export function toWebVtt(content: string, ext: 'srt' | 'vtt'): { vtt: string; end: number } {
  const text = content.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  const cues: string[] = [];
  let endMs = 0;
  if (ext !== 'vtt' || /^WEBVTT(?:[ \t\n]|$)/.test(text)) {
    for (const block of text.split(/\n[ \t]*\n/)) {
      const lines = block.split('\n');
      if (/^(NOTE|STYLE|REGION)(?:[ \t]|$)/.test(lines[0] ?? '')) continue;
      const i = lines.findIndex((l) => CUE.test(l));
      if (i < 0 || i > 1) continue; // no máximo um identificador antes do tempo
      const m = CUE.exec(lines[i]!)!;
      const start = ms(m[1], m[2]!, m[3]!, m[4]!);
      const stop = ms(m[5], m[6]!, m[7]!, m[8]!);
      const body = lines.slice(i + 1).join('\n').trim();
      if (stop < start || !body) continue;
      endMs = Math.max(endMs, stop);
      cues.push(`${fmt(start)} --> ${fmt(stop)}${m[9] ? ` ${m[9].trim()}` : ''}\n${body}`);
    }
  }
  if (!cues.length) throw new AppError('VALIDATION', 'O arquivo não tem falas de legenda reconhecíveis', 400);
  return { vtt: `WEBVTT\n\n${cues.join('\n\n')}\n`, end: endMs / 1000 };
}
