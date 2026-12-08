import type { AgeRating, AgeRatingSource } from '@friend-cine/shared';

/**
 * Cores do padrão brasileiro de classificação indicativa, em tons escolhidos para o texto passar 4,5:1 (conferido em
 * badges.test.ts). No 12 e no 14 o texto é escuro: branco sobre amarelo ou laranja não chega a 4,5:1.
 */
export const RATING_COLORS: Record<AgeRating, { bg: string; fg: string }> = {
  L: { bg: '#1b7f3b', fg: '#ffffff' },
  '10': { bg: '#0b6bb8', fg: '#ffffff' },
  '12': { bg: '#f5c400', fg: '#111111' },
  '14': { bg: '#f07f13', fg: '#111111' },
  '16': { bg: '#c8102e', fg: '#ffffff' },
  '18': { bg: '#0a0a0a', fg: '#ffffff' },
};

const APPROX = 'Aproximada, pela classificação dos EUA';

/** Dica de passar o mouse: só a convertida dos EUA precisa. */
export const ratingHint = (source: AgeRatingSource | null): string | null => (source === 'us' ? APPROX : null);

/** Nome para leitor de tela: "Classificação Livre", "Classificação 14, aproximada, pela classificação dos EUA". */
export const ratingLabel = (rating: AgeRating, source: AgeRatingSource | null): string =>
  `Classificação ${rating === 'L' ? 'Livre' : rating}${source === 'us' ? ', aproximada, pela classificação dos EUA' : ''}`;

/** Forma curta, dentro do nome do card: "classificação livre", "classificação 16 aproximada". */
export const ratingShort = (rating: AgeRating, source: AgeRatingSource | null): string =>
  `classificação ${rating === 'L' ? 'livre' : rating}${source === 'us' ? ' aproximada' : ''}`;
