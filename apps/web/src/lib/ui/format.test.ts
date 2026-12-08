import { describe, expect, it } from 'vitest';
import { formatBytes, formatClock, formatDuration, formatRelative, initials, localToday } from './format';

describe('format', () => {
  it('formata o relógio (posição de vídeo)', () => {
    expect([0, 5, 125, 3599, 4360, 36_000].map(formatClock)).toEqual(['0:00', '0:05', '2:05', '59:59', '1:12:40', '10:00:00']);
  });

  it('formata duração', () => {
    expect(formatDuration(5400)).toBe('1 h 30 min');
    expect(formatDuration(7200)).toBe('2 h');
    expect(formatDuration(125)).toBe('2 min');
    expect(formatDuration(45)).toBe('45 s');
  });
  it('formata tamanho em pt-BR', () => {
    expect(formatBytes(1536)).toBe('1,5 KB');
    expect(formatBytes(512)).toBe('512 B');
    expect(formatBytes(2_400_000_000)).toBe('2,2 GB');
  });
  it('formata data relativa', () => {
    const now = Date.parse('2026-12-05T12:00:00Z');
    expect(formatRelative('2026-12-05T10:00:00Z', now)).toBe('há 2 horas');
    expect(formatRelative('2026-12-04T12:00:00Z', now)).toBe('ontem');
    expect(formatRelative('2026-12-05T11:59:50Z', now)).toBe('agora há pouco');
  });
  it('a data de hoje é a local, em AAAA-MM-DD, mesmo à noite (em UTC já seria o dia seguinte no Brasil)', () => {
    expect(localToday(new Date(2026, 11, 7, 23, 30))).toBe('2026-12-07');
    expect(localToday(new Date(2027, 0, 2, 0, 5))).toBe('2027-01-02');
  });
  it('iniciais: primeira e última palavra, em maiúscula; sem nome, "?"', () => {
    expect(initials('Ana Souza Lima')).toBe('AL');
    expect(initials('  édson  ')).toBe('É');
    expect(initials('Zendaya')).toBe('Z');
    expect(initials('   ')).toBe('?');
  });
});
