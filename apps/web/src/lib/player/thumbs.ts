export type ThumbCue = { start: number; end: number; url: string; x: number; y: number; w: number; h: number };

const toSeconds = (s: string) => s.split(':').reduce((acc, p) => acc * 60 + parseFloat(p), 0);

/** `thumbs.vtt` com linhas `sprite.jpg#xywh=x,y,w,h`; a URL do sprite é resolvida contra a do vtt. */
export function parseThumbsVtt(text: string, baseUrl: string): ThumbCue[] {
  const base = new URL(baseUrl, 'http://localhost');
  const cues: ThumbCue[] = [];
  const lines = text.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const t = /^([\d:.]+)\s+-->\s+([\d:.]+)/.exec(lines[i]!);
    const target = /^(.+)#xywh=(\d+),(\d+),(\d+),(\d+)\s*$/.exec(lines[i + 1] ?? '');
    if (!t || !target) continue;
    const [, file, x, y, w, h] = target;
    // sem a origem de mentira quando o vtt veio relativo
    const resolved = new URL(file!, base);
    const url = /^https?:/.test(baseUrl) ? resolved.href : resolved.pathname + resolved.search;
    cues.push({ start: toSeconds(t[1]!), end: toSeconds(t[2]!), url, x: +x!, y: +y!, w: +w!, h: +h! });
  }
  return cues;
}

export const cueAt = (cues: ThumbCue[], time: number) => cues.find((c) => time >= c.start && time < c.end) ?? cues[cues.length - 1];
