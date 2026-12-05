export interface ParsedFilename {
  title: string;
  year: number | null;
  season: number | null;
  episode: number | null;
}

const EXT = /\.(mkv|mp4|avi|mov|webm|m4v|ts|wmv|flv|mpe?g)$/i;
const YEAR = /(?<![\dx])(19|20)\d{2}(?!\d|x\d)/g;
const TECH =
  /(?<![\p{L}\d])(\d{3,4}p|\d{3,4}x\d{3,4}|4k|web[- ]?dl|web(rip)?|blu-?ray|brrip|bdrip|hdtv|dvdrip|hdr\d*|hevc|x26[45]|h\.?26[45]|10bit|dual|dublado)(?![\p{L}\d])/iu;

export function parseMediaFilename(name: string): ParsedFilename {
  const text = name
    .replace(EXT, '')
    .replace(/\[[^\]]*\]/g, ' ')
    .replace(/[._]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  let season: number | null = null;
  let episode: number | null = null;
  let epIndex = Infinity;
  let epEnd = 0;

  const m =
    /(?<![\p{L}\d])S(\d{1,2})E(\d{1,3})/iu.exec(text) ?? /(?<!\d)(\d{1,2})x(\d{1,3})(?!\d)/.exec(text);
  if (m) {
    season = Number(m[1]);
    episode = Number(m[2]);
    epIndex = m.index;
    epEnd = m.index + m[0].length;
  } else {
    const d = /\s-\s(\d{1,4})(?!\d)/.exec(text);
    if (d) {
      season = 1;
      episode = Number(d[1]);
      epIndex = d.index;
      epEnd = d.index + d[0].length;
    }
  }

  // ano: ignora o trecho do episódio e o começo do texto (aí é parte do título)
  let year: number | null = null;
  let yearIndex = Infinity;
  for (const y of text.matchAll(YEAR)) {
    if (y.index === 0 || (y.index >= epIndex && y.index < epEnd)) continue;
    year = Number(y[0]);
    yearIndex = y.index;
    break;
  }

  const techIndex = TECH.exec(text)?.index ?? Infinity;
  const cut = Math.min(epIndex, yearIndex, techIndex);
  const title = text
    .slice(0, cut === Infinity ? undefined : cut)
    .replace(/[\s\-–(]+$/, '')
    .trim();

  return { title, year, season, episode };
}
