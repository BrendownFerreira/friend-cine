import { describe, expect, it } from 'vitest';
import { completeSubtitle, initialSubtitle } from './subtitle-default';

describe('initialSubtitle', () => {
  it('Padrão vence a forçada', () => expect(initialSubtitle([{ forced: true }, { default: true }])).toBe(1));
  it('só forçada sem default fica desligada', () => expect(initialSubtitle([{ forced: true }, {}])).toBe(-1));
  it('sem forçada, usa a padrão', () => expect(initialSubtitle([{}, { default: true }])).toBe(1));
  it('sem nenhuma marcada, fica desligada', () => expect(initialSubtitle([{}, {}])).toBe(-1));
  it('sem faixas, fica desligada', () => expect(initialSubtitle([])).toBe(-1));
});

describe('completeSubtitle (tecla C)', () => {
  it('pula a forçada que vem antes e liga a completa', () => expect(completeSubtitle([{ forced: true }, {}])).toBe(1));
  it('sem forçada, a primeira', () => expect(completeSubtitle([{}, {}])).toBe(0));
  it('só forçada: ela mesma', () => expect(completeSubtitle([{ forced: true }, { forced: true }])).toBe(0));
  it('sem faixas: -1', () => expect(completeSubtitle([])).toBe(-1));
});
