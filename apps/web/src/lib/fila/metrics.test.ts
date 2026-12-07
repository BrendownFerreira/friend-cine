import { describe, expect, it } from 'vitest';
import { formatPercent, formatUptime, level, percent } from './metrics';

describe('métricas da fila', () => {
  it('percent: parte do total, presa entre 0 e 100, total zero dá 0', () => {
    expect(percent(1, 4)).toBe(25);
    expect(percent(5, 4)).toBe(100);
    expect(percent(1, 0)).toBe(0);
  });
  it('level: faixas de 75 e 90', () => {
    expect([level(75), level(76), level(90), level(91)]).toEqual(['ok', 'warn', 'warn', 'bad']);
  });
  it('formatPercent arredonda', () => {
    expect(formatPercent(37.6)).toBe('38%');
  });
  it('formatUptime: dias e horas acima de um dia', () => {
    expect(formatUptime(9 * 86400 + 4 * 3600 + 60)).toBe('9 d 4 h');
    expect(formatUptime(2 * 86400 + 59)).toBe('2 d');
    expect(formatUptime(5400)).toBe('1 h 30 min');
  });
});
