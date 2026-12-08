import { AgeRating } from '@friend-cine/shared';
import { describe, expect, it } from 'vitest';
import { RATING_COLORS, ratingHint, ratingLabel, ratingShort } from './badges';

// luminância relativa e razão de contraste da WCAG 2.x
const channel = (v: number) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
const luminance = (hex: string) => {
  const [r, g, b] = [1, 3, 5].map((i) => channel(parseInt(hex.slice(i, i + 2), 16) / 255)) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrast = (a: string, b: string) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
};

describe('cores da classificação', () => {
  it('a fórmula confere com valores conhecidos', () => {
    expect(contrast('#000000', '#ffffff')).toBeCloseTo(21, 5);
    expect(contrast('#777777', '#ffffff')).toBeCloseTo(4.48, 2);
  });

  it.each(AgeRating.options)('a faixa %s passa 4,5:1 entre o fundo e o texto', (r) => {
    const { bg, fg } = RATING_COLORS[r];
    expect(contrast(bg, fg)).toBeGreaterThanOrEqual(4.5);
  });

  it('segue o padrão brasileiro: tons distintos para as seis faixas', () => {
    expect(new Set(AgeRating.options.map((r) => RATING_COLORS[r].bg)).size).toBe(6);
  });
});

describe('textos da classificação', () => {
  it('Livre por extenso; número com "Classificação"', () => {
    expect(ratingLabel('L', 'br')).toBe('Classificação Livre');
    expect(ratingLabel('14', 'manual')).toBe('Classificação 14');
    expect(ratingLabel('18', null)).toBe('Classificação 18');
  });

  it('a convertida dos EUA avisa que é aproximada, no rótulo e na dica', () => {
    expect(ratingLabel('14', 'us')).toBe('Classificação 14, aproximada, pela classificação dos EUA');
    expect(ratingHint('us')).toBe('Aproximada, pela classificação dos EUA');
    expect(ratingHint('br')).toBeNull();
    expect(ratingHint('manual')).toBeNull();
  });

  it('versão curta para o nome do card', () => {
    expect(ratingShort('L', 'br')).toBe('classificação livre');
    expect(ratingShort('16', 'us')).toBe('classificação 16 aproximada');
  });
});
