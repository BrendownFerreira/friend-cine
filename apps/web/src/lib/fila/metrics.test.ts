import { describe, expect, it } from 'vitest';
import { formatPercent, formatUptime, health, level, percent, pushSample, spanOf, sparkPoints, WINDOW_MS, type Sample } from './metrics';

const s = (at: number, cpu = 10): Sample => ({ at, cpu, mem: 0, load: 0, heap: 0 });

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
  it('pushSample: ignora hora repetida e descarta o que saiu da janela', () => {
    const h = pushSample(pushSample([], s(1000)), s(1000, 99));
    expect(h).toEqual([s(1000)]);
    const later = pushSample(h, s(1000 + WINDOW_MS + 1));
    expect(later.map((x) => x.at)).toEqual([1000 + WINDOW_MS + 1]);
  });
  it('sparkPoints: agora na ponta direita, início da janela na esquerda, valor invertido e preso', () => {
    expect(sparkPoints([{ at: 0, v: 25 }, { at: WINDOW_MS, v: 140 }], 200, WINDOW_MS)).toBe('0.0,75.0 200.0,0.0');
  });
  it('spanOf: do primeiro ponto até agora, no máximo a janela', () => {
    expect(spanOf([], 0)).toBe(1);
    expect(spanOf([{ at: 0 }], 10_000)).toBe(10_000);
    expect(spanOf([{ at: 0 }], 150_000)).toBe(150_000);
    expect(spanOf([{ at: 0 }], WINDOW_MS * 2)).toBe(WINDOW_MS);
    expect(sparkPoints([{ at: 0, v: 50 }], 100, 30_000, 60_000)).toBe('50.0,50.0');
  });
  it('health: a pior faixa, e quem a causou só quando passa de 75%', () => {
    expect(health([{ name: 'memória', p: 82 }, { name: 'disco', p: null }, { name: 'processador', p: 40 }])).toEqual({ level: 'warn', worst: { name: 'memória', p: 82 } });
    expect(health([{ name: 'processador', p: 40 }])).toEqual({ level: 'ok', worst: null });
    expect(health([])).toEqual({ level: 'ok', worst: null });
  });
});
