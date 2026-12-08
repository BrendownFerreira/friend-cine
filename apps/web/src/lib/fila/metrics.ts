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

/** Uma leitura guardada no cliente para os gráficos curtos: hora (ms) e percentuais. */
export type Sample = { at: number; cpu: number; mem: number; load: number; heap: number };

/** Janela do histórico em memória: os últimos 5 minutos (60 leituras de 5 s). */
export const WINDOW_MS = 5 * 60_000;

/** Junta a leitura ao histórico: ignora hora repetida ou mais velha e descarta o que saiu da janela. */
export function pushSample(history: Sample[], s: Sample): Sample[] {
  const last = history.at(-1);
  if (last && s.at <= last.at) return history;
  return [...history, s].filter((x) => x.at > s.at - WINDOW_MS);
}

/** Tempo coberto pelo histórico: da primeira leitura até agora, no máximo a janela (1 ms com uma leitura só, para não dividir por zero). */
export const spanOf = (history: { at: number }[], now: number) => Math.min(WINDOW_MS, Math.max(1, now - (history[0]?.at ?? now)));

/**
 * Pontos de um gráfico de linha numa caixa `width` x 100, com 0 a 100% de baixo para cima.
 * A hora vira posição dentro de `span`, então uma pausa (aba escondida) aparece como linha reta.
 */
export function sparkPoints(samples: { at: number; v: number }[], width: number, now: number, span = WINDOW_MS): string {
  const x = (at: number) => Math.max(0, width - ((now - at) / span) * width);
  return samples.map((s) => `${x(s.at).toFixed(1)},${(100 - Math.min(100, Math.max(0, s.v))).toFixed(1)}`).join(' ');
}

/** Saúde do servidor de relance: a pior faixa entre processador, memória, disco e carga, e quem a causou. */
export function health(parts: { name: string; p: number | null }[]): { level: 'ok' | 'warn' | 'bad'; worst: { name: string; p: number } | null } {
  const read = parts.filter((x): x is { name: string; p: number } => x.p !== null);
  const worst = read.toSorted((a, b) => b.p - a.p)[0] ?? null;
  return { level: worst ? level(worst.p) : 'ok', worst: worst && level(worst.p) !== 'ok' ? worst : null };
}
