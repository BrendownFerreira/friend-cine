export interface ParsedFilename {
  title: string;
  year: number | null;
  season: number | null;
  episode: number | null;
}

const EXT = /\.(mkv|mp4|avi|mov|webm|m4v|ts|wmv|flv|mpe?g)$/i;
const YEAR = /(?<![\dx])(19|20)\d{2}(?!\d|x\d)/g;
const IS_YEAR = /^(19|20)\d{2}$/;
const TECH =
  /(?<![\p{L}\d])(\d{3,4}p|\d{3,4}x\d{3,4}|4k|web[- ]?dl|web(rip)?|blu-?ray|brrip|bdrip|hdtv|dvdrip|hdr\d*|hevc|x26[45]|h\.?26[45]|10bit|dual|dublado|dts|ddp\d*(ch\d)?|aac\d*(ch\d)?|atmos|\dch\d)(?![\p{L}\d])/iu;

export function parseMediaFilename(name: string): ParsedFilename {
  const text = name
    .replace(EXT, '')
    .replace(/\[[^\]]*\]/g, ' ')
    .replace(/(?<!\d)([2578])\.([01])(?!\d)/g, '$1ch$2') // 5.1 / 7.1 não podem perder o ponto antes de virar espaço
    .replace(/[._]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  let season: number | null = null;
  let episode: number | null = null;
  let epIndex = Infinity;
  let epEnd = 0;
  const mark = (m: RegExpExecArray, s: number, e: number | null) => {
    season = s;
    episode = e;
    epIndex = m.index;
    epEnd = m.index + m[0].length;
  };

  const se = /(?<![\p{L}\d])S(\d{1,2})E(\d{1,3})/iu.exec(text) ?? /(?<!\d)(\d{1,2})x(\d{1,3})(?!\d)/.exec(text);
  const s = /(?<![\p{L}\d])S(\d{1,2})(?![\p{L}\d])/iu.exec(text);
  const d = /\s-\s(\d{1,4})(?!\d)/.exec(text);
  if (se) mark(se, Number(se[1]), Number(se[2]));
  else if (s) {
    // "S2 - 05": temporada abreviada seguida de episódio absoluto
    const abs = d && d.index === s.index + s[0].length && !IS_YEAR.test(d[1] ?? '') ? d : null;
    mark(s, Number(s[1]), abs ? Number(abs[1]) : null);
    if (abs) epEnd = abs.index + abs[0].length;
  }
  else if (d && !IS_YEAR.test(d[1] ?? '')) mark(d, 1, Number(d[1]));

  const techIndex = TECH.exec(text)?.index ?? Infinity;

  // ano: o último antes do marcador técnico; ignora o trecho do episódio e o começo do texto (título)
  let year: number | null = null;
  let yearIndex = Infinity;
  for (const y of text.matchAll(YEAR)) {
    if (y.index === 0 || y.index >= techIndex || (y.index >= epIndex && y.index < epEnd)) continue;
    year = Number(y[0]);
    yearIndex = y.index;
  }

  const cut = Math.min(epIndex, yearIndex, techIndex);
  const title = text
    .slice(0, cut === Infinity ? undefined : cut)
    .replace(/[\s\-–(]+$/, '')
    .trim();

  return { title, year, season, episode };
}

/** Episódio pelo número no começo do nome (`01 - Pilot`, `13. Nome`, `07 Nome`); ano não conta. Só para id forçado de série. */
export function leadingEpisode(filename: string): number | null {
  const m = /^(\d{1,4})(?:\s*-\s*|\.\s+|\s+)\S/.exec(filename.trim());
  if (!m || IS_YEAR.test(m[1]!) || m[1]!.length > 3) return null;
  return Number(m[1]);
}

/** Temporada marcada no próprio nome do arquivo (`S01E02`, `S01`, `1x02`); o `Nome - 05` não conta (lá a temporada 1 é suposta). */
export function explicitSeason(filename: string): number | null {
  const t = filename.replace(EXT, '').replace(/[._]/g, ' ');
  const m = /(?<![\p{L}\d])S(\d{1,2})(?:E\d|(?![\p{L}\d]))/iu.exec(t) ?? /(?<!\d)(\d{1,2})x\d{1,3}(?!\d)/.exec(t);
  return m ? Number(m[1]) : null;
}

const RANGE_BEFORE = /(?<!\d)\d{1,2}\s*[ªº°]?\s*(?:-|–|a|to|e|&)\s*S?$/iu;
const RANGE_AFTER = /^\s*[ªº°]?\s*(?:-|–|a|to|e|&)\s*S?\d{1,2}(?!\d)/iu;

/** Temporada escrita num texto (nome do torrent ou da pasta): `1ª Temporada`, `Temporada 1`, `Season 1`, `S01`. Faixa (`Season 1-7`, `1ª a 7ª`) não decide: nula. */
export function seasonFromText(text: string): number | null {
  const t = text.replace(/[._]/g, ' ');
  const m =
    /(?<!\d)(\d{1,2})\s*[ªº°]?\s*temporada/iu.exec(t) ??
    /temporada\s*(\d{1,2})(?!\d)/iu.exec(t) ??
    /season\s*(\d{1,2})(?!\d)/iu.exec(t) ??
    /(?<![\p{L}\d])S(\d{1,2})(?![\p{L}\d])/iu.exec(t);
  if (!m) return null;
  const at = m.index + m[0].indexOf(m[1]!);
  if (RANGE_BEFORE.test(t.slice(0, at)) || RANGE_AFTER.test(t.slice(at + m[1]!.length))) return null;
  return Number(m[1]);
}
