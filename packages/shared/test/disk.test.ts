import { describe, expect, it } from 'vitest';
import { formatGb, GB, isLowDisk, missingBytes, noSpaceMessage } from '../src/index.js';

describe('reserva de disco', () => {
  it('formatGb: uma casa decimal e vírgula', () => {
    expect(formatGb(3.2 * GB)).toBe('3,2 GB');
    expect(formatGb(10 * GB)).toBe('10 GB');
    expect(formatGb(0.5 * GB)).toBe('0,5 GB');
  });

  it('missingBytes: o que falta para caber', () => {
    const d = { free: 20 * GB, reserve: 10 * GB, committed: 5 * GB };
    expect(Math.round((missingBytes(d, 8.2 * GB) / GB) * 10) / 10).toBe(3.2);
    expect(missingBytes(d, 5 * GB)).toBe(0);
    expect(missingBytes(d, 5 * GB + 1)).toBe(1);
    expect(missingBytes({ ...d, free: null }, 100 * GB)).toBe(0);
  });

  it('isLowDisk: abaixo da reserva, nunca na igualdade', () => {
    expect(isLowDisk({ free: 9 * GB, reserve: 10 * GB })).toBe(true);
    expect(isLowDisk({ free: 10 * GB, reserve: 10 * GB })).toBe(false);
    expect(isLowDisk({ free: null, reserve: 10 * GB })).toBe(false);
  });

  it('noSpaceMessage traz o que falta e a reserva', () => {
    expect(noSpaceMessage(3.2 * GB, 10 * GB)).toBe('Sem espaço no servidor: faltam 3,2 GB (o servidor guarda 10 GB de reserva)');
  });
});
