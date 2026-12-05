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
  return (
    ORDER.find((s) => width >= SLOT_BOX[s].width || height >= SLOT_BOX[s].height) ?? '360p'
  );
}

/** Posições estritamente abaixo da classe da fonte, da maior para a menor. */
export function generatableSlots(width: number, height: number): BoxSlot[] {
  return ORDER.slice(ORDER.indexOf(classifySource(width, height)) + 1);
}

/** A própria classe da fonte e as de cima: só aceitam arquivo próprio. */
export function uploadOnlySlots(width: number, height: number): BoxSlot[] {
  return ORDER.slice(0, ORDER.indexOf(classifySource(width, height)) + 1);
}
