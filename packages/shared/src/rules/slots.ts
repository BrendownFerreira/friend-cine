import type { Slot } from '../domain/enums.js';

type BoxSlot = Exclude<Slot, 'original'>;

export const SLOT_BOX: Record<BoxSlot, { width: number; height: number }> = {
  '2160p': { width: 3840, height: 2160 },
  '1080p': { width: 1920, height: 1080 },
  '720p': { width: 1280, height: 720 },
  '360p': { width: 640, height: 360 },
};

const ORDER: BoxSlot[] = ['2160p', '1080p', '720p', '360p'];

/** Largura OU altura atingir a caixa basta (filmes em scope têm altura menor que a nominal). */
export function classifySource(width: number, height: number): BoxSlot {
  return ORDER.find((s) => width >= SLOT_BOX[s].width || height >= SLOT_BOX[s].height) ?? '360p';
}

/** Gerável: a caixa da posição é excedida pela fonte (a posição igual à fonte é a própria `original`). */
export function generatableSlots(width: number, height: number): BoxSlot[] {
  return ORDER.filter((s) => width > SLOT_BOX[s].width || height > SLOT_BOX[s].height);
}

/**
 * Complemento das geráveis: as posições cuja caixa a fonte não excede só aceitam arquivo próprio.
 * Inclui as de cima e a própria classe quando a fonte cabe justo nela (1920×1080); uma fonte 1920×1200,
 * por exemplo, excede a caixa de 1080p, então 1080p é gerável mesmo sendo a classe da fonte.
 */
export function uploadOnlySlots(width: number, height: number): BoxSlot[] {
  const gen = generatableSlots(width, height);
  return ORDER.filter((s) => !gen.includes(s));
}
