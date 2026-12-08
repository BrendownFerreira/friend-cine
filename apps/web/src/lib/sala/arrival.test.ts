import { describe, expect, it } from 'vitest';
import { playAfterShare, shareOnArrival, takePlayAfterShare, takeShareOnArrival } from './arrival';

describe('janela de compartilhar ao chegar', () => {
  it('abre uma vez, só na sala marcada', () => {
    expect(takeShareOnArrival('r1')).toBe(false);
    shareOnArrival('r1');
    expect(takeShareOnArrival('r2')).toBe(false);
    expect(takeShareOnArrival('r1')).toBe(true);
    expect(takeShareOnArrival('r1')).toBe(false);
  });

  it('a sala aberta com startAt volta a tocar uma vez, só na sala marcada', () => {
    expect(takePlayAfterShare('r1')).toBe(false);
    playAfterShare('r1');
    expect(takePlayAfterShare('r2')).toBe(false);
    expect(takePlayAfterShare('r1')).toBe(true);
    expect(takePlayAfterShare('r1')).toBe(false);
  });
});
