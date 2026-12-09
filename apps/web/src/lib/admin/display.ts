/** Navegador e sistema em forma curta a partir do user agent: "Chrome no Windows". O texto cru fica à parte, para quem quiser. */
export function browserOf(userAgent: string | null | undefined): string {
  const ua = userAgent?.trim();
  if (!ua) return 'Não informado';
  const browser =
    /Edg(?:e|A|iOS)?\//.test(ua) ? 'Edge'
    : /OPR\/|Opera/.test(ua) ? 'Opera'
    : /Firefox\/|FxiOS\//.test(ua) ? 'Firefox'
    : /Chrome\/|CriOS\//.test(ua) ? 'Chrome'
    : /Safari\//.test(ua) ? 'Safari'
    : '';
  const os =
    /Windows/.test(ua) ? 'Windows'
    : /Android/.test(ua) ? 'Android'
    : /iPhone/.test(ua) ? 'iPhone'
    : /iPad/.test(ua) ? 'iPad'
    : /Mac OS X|Macintosh/.test(ua) ? 'macOS'
    : /CrOS/.test(ua) ? 'ChromeOS'
    : /Linux|X11/.test(ua) ? 'Linux'
    : '';
  if (browser && os) return `${browser} no ${os}`;
  return browser || (os ? `Navegador no ${os}` : 'Navegador desconhecido');
}

const dateTimeFormat = new Intl.DateTimeFormat('pt-BR', { dateStyle: 'short', timeStyle: 'short' });
/** "08/12/2026 14:30", no relógio do aparelho. */
export const dateTime = (iso: string) => dateTimeFormat.format(new Date(iso));
