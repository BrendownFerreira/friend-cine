import { describe, expect, it } from 'vitest';
import { initialSubtitle } from './subtitle-default';

describe('initialSubtitle', () => {
  it('prefere a forçada à padrão', () => expect(initialSubtitle([{ default: true }, { forced: true }, {}])).toBe(1));
  it('sem forçada, usa a padrão', () => expect(initialSubtitle([{}, { default: true }])).toBe(1));
  it('sem nenhuma marcada, fica desligada', () => expect(initialSubtitle([{}, {}])).toBe(-1));
  it('sem faixas, fica desligada', () => expect(initialSubtitle([])).toBe(-1));
});
