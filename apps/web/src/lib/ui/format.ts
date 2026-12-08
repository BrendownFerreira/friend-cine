const number = (n: number, digits = 1) => n.toLocaleString('pt-BR', { maximumFractionDigits: digits });

/** 5400 vira "1 h 30 min"; abaixo de um minuto, "45 s". */
export function formatDuration(seconds: number): string {
  const s = Math.max(0, Math.round(seconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  if (h > 0) return m > 0 ? `${h} h ${m} min` : `${h} h`;
  return m > 0 ? `${m} min` : `${s} s`;
}

/** 4360 vira "1:12:40"; 125 vira "2:05". */
export function formatClock(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  const h = Math.floor(s / 3600);
  const mm = String(Math.floor((s % 3600) / 60)).padStart(h > 0 ? 2 : 1, '0');
  const ss = String(s % 60).padStart(2, '0');
  return h > 0 ? `${h}:${mm}:${ss}` : `${mm}:${ss}`;
}

/** 1536 vira "1,5 KB" (base 1024). */
export function formatBytes(bytes: number): string {
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let value = Math.max(0, bytes);
  let i = 0;
  while (value >= 1024 && i < units.length - 1) {
    value /= 1024;
    i++;
  }
  return `${number(value, i === 0 ? 0 : 1)} ${units[i]}`;
}

/** Iniciais de um nome para o lugar da foto: "Ana Souza Lima" vira "AL"; nome de uma palavra, uma letra. */
export function initials(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean);
  const first = words[0]?.[0] ?? '';
  const last = words.length > 1 ? (words.at(-1)?.[0] ?? '') : '';
  return (first + last).toLocaleUpperCase('pt-BR') || '?';
}

/** Hoje no relógio do aparelho, em AAAA-MM-DD (o `toISOString` é UTC e erra o dia à noite no Brasil). */
export const localToday = (now = new Date()): string => new Intl.DateTimeFormat('en-CA').format(now);

const relative = new Intl.RelativeTimeFormat('pt-BR', { numeric: 'auto' });
/** "há 5 minutos", "ontem", "há 3 dias". */
export function formatRelative(iso: string, now = Date.now()): string {
  const diff = (Date.parse(iso) - now) / 1000;
  const steps: [Intl.RelativeTimeFormatUnit, number][] = [['day', 86400], ['hour', 3600], ['minute', 60]];
  for (const [unit, size] of steps) if (Math.abs(diff) >= size) return relative.format(Math.round(diff / size), unit);
  return 'agora há pouco';
}
