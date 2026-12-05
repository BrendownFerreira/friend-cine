import { describe, it, expect } from 'vitest';
import { decideCorrection, estimateClockOffset, roomPosition } from '../src/index.js';

describe('sincronia', () => {
  it('decide a correção', () => {
    expect(decideCorrection(0.1)).toEqual({ action: 'none' });
    expect(decideCorrection(0.5)).toEqual({ action: 'rate', rate: 0.95 });
    expect(decideCorrection(-1.2)).toEqual({ action: 'rate', rate: 1.05 });
    expect(decideCorrection(2.5)).toEqual({ action: 'seek' });
    expect(decideCorrection(-2.5)).toEqual({ action: 'seek' });
  });
  it('limites: 0,25 e 2 ainda corrigem por velocidade', () => {
    expect(decideCorrection(0.25)).toEqual({ action: 'rate', rate: 0.95 });
    expect(decideCorrection(2)).toEqual({ action: 'rate', rate: 0.95 });
  });
  it('offset do relógio pela amostra de menor RTT', () => {
    expect(estimateClockOffset([
      { sentAt: 1000, serverAt: 5060, receivedAt: 1100 },
      { sentAt: 2000, serverAt: 6020, receivedAt: 2040 },
    ])).toBe(4000);
  });
  it('posição da sala', () => {
    expect(roomPosition({ playing: true, position: 10, at: 1000, rate: 1 }, 4000)).toBe(13);
    expect(roomPosition({ playing: false, position: 10, at: 1000, rate: 1 }, 4000)).toBe(10);
    expect(roomPosition({ playing: true, position: 10, at: 1000, rate: 2 }, 3000)).toBe(14);
  });
});
