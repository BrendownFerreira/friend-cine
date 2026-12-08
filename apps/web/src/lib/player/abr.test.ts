import { describe, expect, it } from 'vitest';
import { decideLevel, startLevel } from './abr';

// fora de ordem de propósito: o índice não é a altura
const levels = [{ height: 720, bitrate: 2_600_000 }, { height: 1080, bitrate: 5_100_000 }, { height: 360, bitrate: 800_000 }];
const base = { levels, current: 0, bufferAhead: 6, stalledMs: 0, seeking: false, bandwidthEstimate: 8_000_000, msSinceDown: Infinity, pinned: null };

describe('decideLevel', () => {
  it('começa no mais alto', () => expect(decideLevel({ ...base, current: -1 })).toBe(1));
  it('nível fixado vale sempre', () => expect(decideLevel({ ...base, pinned: 2, stalledMs: 5000, bufferAhead: 0 })).toBe(2));
  it('desce um nível com trava persistente e buffer quase vazio', () => expect(decideLevel({ ...base, current: 0, stalledMs: 2000, bufferAhead: 2 })).toBe(2));
  it('trava curta não desce', () => expect(decideLevel({ ...base, current: 0, stalledMs: 400, bufferAhead: 2 })).toBe(0));
  it('seek não desce', () => expect(decideLevel({ ...base, current: 1, seeking: true, stalledMs: 3000, bufferAhead: 0 })).toBe(1));
  it('buffer baixo sem trava não desce', () => expect(decideLevel({ ...base, current: 0, bufferAhead: 2 })).toBe(0));
  it('sobe com buffer recuperado e banda suficiente', () => expect(decideLevel({ ...base, current: 0, bufferAhead: 14 })).toBe(1));
  it('não sobe com banda insuficiente e buffer 14', () => expect(decideLevel({ ...base, current: 0, bufferAhead: 14, bandwidthEstimate: 3_000_000 })).toBe(0));
  it('sobe com buffer 30 mesmo com banda baixa', () => expect(decideLevel({ ...base, current: 0, bufferAhead: 30, bandwidthEstimate: 3_000_000 })).toBe(1));
  it('buffer 30 sem banda não sobe por 5 min depois de uma descida', () => {
    expect(decideLevel({ ...base, current: 0, bufferAhead: 30, bandwidthEstimate: 3_000_000, msSinceDown: 60_000 })).toBe(0);
    expect(decideLevel({ ...base, current: 0, bufferAhead: 30, bandwidthEstimate: 3_000_000, msSinceDown: 300_000 })).toBe(1);
  });
  it('não sobe 5 s após descer', () => expect(decideLevel({ ...base, current: 0, bufferAhead: 30, msSinceDown: 5000 })).toBe(0));
  it('no topo com buffer alto fica no topo', () => expect(decideLevel({ ...base, current: 1, bufferAhead: 14 })).toBe(1));
  it('no fundo com buffer vazio fica no fundo', () => expect(decideLevel({ ...base, current: 2, stalledMs: 3000, bufferAhead: 0 })).toBe(2));
});

describe('startLevel', () => {
  it('sem banda medida, o mais alto', () => expect(startLevel(levels, 0)).toBe(1));
  it('o mais alto que cabe na banda com folga', () => {
    expect(startLevel(levels, 8_000_000)).toBe(1);
    expect(startLevel(levels, 5_500_000)).toBe(0); // 1080p a 5,1 não cabe em 80% de 5,5
    expect(startLevel(levels, 1_200_000)).toBe(2);
  });
  it('nenhum cabe: o mais baixo', () => expect(startLevel(levels, 300_000)).toBe(2));
});
