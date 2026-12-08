import { z } from 'zod';

export interface Progress {
  playableId: number;
  position: number;
  duration: number | null;
  updatedAt: number;
  finished: boolean;
}

export const FINISHED_RATIO = 0.95;
export const MIN_SAVE_S = 5;

const ProgressSchema = z.object({
  playableId: z.number().int().positive(),
  position: z.number().finite().min(0),
  duration: z.number().positive().nullable(),
  updatedAt: z.number(),
  finished: z.boolean(),
});

const key = (titleId: number) => `friend-cine:progresso:${titleId}`;

/** Visto: a partir de 95% da duração; sem duração (nula ou 0), nunca pela posição. */
export function isFinished(position: number, duration: number | null): boolean {
  return duration != null && duration > 0 && position >= duration * FINISHED_RATIO;
}

/** Valida com Zod; ausente, corrompido, fora da faixa ou armazenamento que lança: null. */
export function readProgress(titleId: number): Progress | null {
  try {
    const raw = localStorage.getItem(key(titleId));
    if (raw == null) return null;
    const parsed = ProgressSchema.safeParse(JSON.parse(raw));
    return parsed.success ? parsed.data : null;
  } catch {
    return null; // sem armazenamento ou JSON inválido: vale como sem registro
  }
}

/** Não grava abaixo de MIN_SAVE_S (salvo `finished: true`); `finished` omitido vale `isFinished(position, duration)`; nunca lança. */
export function saveProgress(
  titleId: number,
  p: { playableId: number; position: number; duration: number | null; finished?: boolean },
  now: number = Date.now(),
): void {
  const finished = p.finished ?? isFinished(p.position, p.duration);
  if (p.position < MIN_SAVE_S && !finished) return;
  // duração 0 vale como desconhecida: o schema exige positiva, e `isFinished` já a trata assim
  const record: Progress = { playableId: p.playableId, position: p.position, duration: p.duration || null, updatedAt: now, finished };
  try {
    localStorage.setItem(key(titleId), JSON.stringify(record));
  } catch {
    /* sem armazenamento: o progresso não persiste */
  }
}

/** Posição em que `playableId` retoma: a salva se o registro é desse vídeo e não está visto; senão 0. */
export function resumeFrom(progress: Progress | null, playableId: number): number {
  return progress && progress.playableId === playableId && !progress.finished ? progress.position : 0;
}
