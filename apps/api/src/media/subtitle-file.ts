import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { AppError } from '../errors.js';
import { runFfmpeg } from './ffmpeg.js';

/** Marca de legenda forçada no nome do arquivo ou no título da faixa: forced, forçada ou forcada como palavra solta (ponto, hífen, sublinhado, espaço, parênteses). */
export const isForcedName = (name: string): boolean => /(^|[.\s_\-[\]()])(forced|forçada|forcada)($|[.\s_\-[\]()])/i.test(name);

/** UTF-8 estrito (sem o BOM); se os bytes não forem UTF-8 válido, windows-1252. */
export function decodeSubtitleBytes(bytes: Buffer): string {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder('windows-1252').decode(bytes);
  }
}

/**
 * .ass/.ssa → WebVTT pelo FFmpeg, sem o estilo. O conteúdo vai para um diretório temporário de nome gerado
 * (nunca derivado do nome enviado), o FFmpeg roda sem shell e o diretório some em qualquer desfecho.
 */
export async function assToWebVtt(content: string, run: typeof runFfmpeg = runFfmpeg): Promise<string> {
  const dir = mkdtempSync(path.join(tmpdir(), 'fc-ass-'));
  try {
    const input = path.join(dir, 'in.ass');
    const output = path.join(dir, 'out.vtt');
    writeFileSync(input, content);
    // o conteúdo vem de torrent: o demuxer fica fixo em ass (sem adivinhar por conteúdo: concat, hls) e só o protocolo file
    await run(['-protocol_whitelist', 'file', '-f', 'ass', '-i', input, '-f', 'webvtt', output]);
    return readFileSync(output, 'utf8');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const T = String.raw`(?:(\d{1,3}):)?(\d{2}):(\d{2})[,.](\d{3})`;
// Âncora sem cauda: o resto da linha (configurações) sai por slice, sem quantificador sobreposto.
const CUE = new RegExp(`^${T}[ \\t]+-->[ \\t]+${T}`);

const fmt = (ms: number) => {
  const p = (n: number, w = 2) => String(n).padStart(w, '0');
  return `${p(Math.floor(ms / 3600000))}:${p(Math.floor(ms / 60000) % 60)}:${p(Math.floor(ms / 1000) % 60)}.${p(ms % 1000, 3)}`;
};
const ms = (h: string | undefined, m: string, s: string, f: string) => ((Number(h ?? 0) * 60 + Number(m)) * 60 + Number(s)) * 1000 + Number(f);
const esc = (s: string) => s.replaceAll('-->', '--&gt;');

type Cue = { start: number; stop: number; settings: string; body: string[] };

/** Converte SRT/VTT em WebVTT limpo. Falas sem texto ou com fim < início são descartadas. */
export function toWebVtt(content: string, ext: 'srt' | 'vtt'): { vtt: string; end: number } {
  const text = content.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  const out: string[] = [];
  let endMs = 0;
  const close = (c: Cue | null) => {
    const body = esc(c?.body.join('\n').trim() ?? '');
    if (!c || !body || c.stop < c.start) return;
    endMs = Math.max(endMs, c.stop);
    out.push(`${fmt(c.start)} --> ${fmt(c.stop)}${c.settings ? ` ${esc(c.settings)}` : ''}\n${body}`);
  };
  if (ext !== 'vtt' || /^WEBVTT(?:[ \t\n]|$)/.test(text)) {
    let cur: Cue | null = null;
    let blockStart = true;
    let skip = false; // bloco NOTE/STYLE/REGION
    for (const line of text.split('\n')) {
      if (!line.trim()) { close(cur); cur = null; blockStart = true; skip = false; continue; }
      if (blockStart && /^(NOTE|STYLE|REGION)(?:[ \t]|$)/.test(line)) skip = true;
      blockStart = false;
      if (skip) continue;
      const m = CUE.exec(line);
      if (!m) { cur?.body.push(line); continue; }
      const rest = line.slice(m[0].length);
      if (rest && !/^[ \t]/.test(rest)) { cur?.body.push(line); continue; }
      // fala nova no meio do bloco: a linha de número logo antes dela pertence ao índice, não ao texto
      if (cur && /^\d+$/.test(cur.body[cur.body.length - 1]?.trim() ?? '')) cur.body.pop();
      close(cur);
      cur = { start: ms(m[1], m[2]!, m[3]!, m[4]!), stop: ms(m[5], m[6]!, m[7]!, m[8]!), settings: rest.trim(), body: [] };
    }
    close(cur);
  }
  if (!out.length) throw new AppError('VALIDATION', 'O arquivo não tem falas de legenda reconhecíveis', 400);
  return { vtt: `WEBVTT\n\n${out.join('\n\n')}\n`, end: endMs / 1000 };
}
