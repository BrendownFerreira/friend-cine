import { describe, expect, it } from 'vitest';
import { shareOnArrival, takeShareOnArrival } from './arrival';

describe('janela de compartilhar ao chegar', () => {
  it('abre uma vez, só na sala marcada', () => {
    expect(takeShareOnArrival('r1')).toBe(false);
    shareOnArrival('r1');
    expect(takeShareOnArrival('r2')).toBe(false);
    expect(takeShareOnArrival('r1')).toBe(true);
    expect(takeShareOnArrival('r1')).toBe(false);
  });
});
