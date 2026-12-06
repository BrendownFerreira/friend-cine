import { describe, expect, it } from 'vitest';
import { decideLevel } from './abr';

// fora de ordem de propósito: o índice não é a altura
const levels = [{ height: 720, bitrate: 2_600_000 }, { height: 1080, bitrate: 5_100_000 }, { height: 360, bitrate: 800_000 }];
const base = { levels, current: 0, bufferAhead: 6, waiting: false, pinned: null };

describe('decideLevel', () => {
  it('começa no mais alto', () => expect(decideLevel({ ...base, current: -1 })).toBe(1));
  it('nível fixado vale sempre', () => expect(decideLevel({ ...base, pinned: 2, waiting: true, bufferAhead: 0 })).toBe(2));
  it('desce um nível com waiting e buffer quase vazio', () => expect(decideLevel({ ...base, current: 0, waiting: true, bufferAhead: 2 })).toBe(2));
  it('buffer baixo sem waiting não desce', () => expect(decideLevel({ ...base, current: 0, bufferAhead: 2 })).toBe(0));
  it('sobe um nível com buffer recuperado', () => expect(decideLevel({ ...base, current: 0, bufferAhead: 14 })).toBe(1));
  it('no topo com buffer alto fica no topo', () => expect(decideLevel({ ...base, current: 1, bufferAhead: 14 })).toBe(1));
  it('no fundo com buffer vazio fica no fundo', () => expect(decideLevel({ ...base, current: 2, waiting: true, bufferAhead: 0 })).toBe(2));
});
