import { formatDuration } from '../ui/format';

/** Parte usada de um total, de 0 a 100; total zero dá 0. */
export const percent = (used: number, total: number) => (total > 0 ? Math.min(100, Math.max(0, (used / total) * 100)) : 0);

/** Faixa da barra: até 75% tranquilo, até 90% atenção, acima disso crítico. */
export const level = (p: number): 'ok' | 'warn' | 'bad' => (p > 90 ? 'bad' : p > 75 ? 'warn' : 'ok');

export const formatPercent = (p: number) => `${Math.round(p)}%`;

/** Com um dia ou mais, "9 d 4 h"; abaixo disso, como formatDuration. */
export function formatUptime(seconds: number): string {
  const days = Math.floor(seconds / 86400);
  if (days === 0) return formatDuration(seconds);
  const hours = Math.floor((seconds % 86400) / 3600);
  return hours > 0 ? `${days} d ${hours} h` : `${days} d`;
}

export const DB_NAMES = { mysql: 'MariaDB', sqlite: 'SQLite' } as const;
