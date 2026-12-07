import { describe, expect, it } from 'vitest';
import { initialSubtitle } from './subtitle-default';

describe('initialSubtitle', () => {
  it('Padrão vence a forçada', () => expect(initialSubtitle([{ forced: true }, { default: true }])).toBe(1));
  it('só forçada sem default fica desligada', () => expect(initialSubtitle([{ forced: true }, {}])).toBe(-1));
  it('sem forçada, usa a padrão', () => expect(initialSubtitle([{}, { default: true }])).toBe(1));
  it('sem nenhuma marcada, fica desligada', () => expect(initialSubtitle([{}, {}])).toBe(-1));
  it('sem faixas, fica desligada', () => expect(initialSubtitle([])).toBe(-1));
});
