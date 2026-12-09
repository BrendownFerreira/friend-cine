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

export const TITLE_KEY_PREFIX = 'friend-cine:progresso:';
export const key = (titleId: number) => `${TITLE_KEY_PREFIX}${titleId}`;
// cópia por vídeo: o registro do título guarda só o último episódio, e a lista de episódios mostra cada um
export const videoKey = (playableId: number) => `friend-cine:progresso-video:${playableId}`;

/** Visto: a partir de 95% da duração; sem duração (nula ou 0), nunca pela posição. */
export function isFinished(position: number, duration: number | null): boolean {
  return duration != null && duration > 0 && position >= duration * FINISHED_RATIO;
}

/** Valida com Zod; ausente, corrompido, fora da faixa ou armazenamento que lança: null. */
export function readProgress(titleId: number): Progress | null {
  return readKey(key(titleId));
}

/** O registro deste vídeo; sem ele (gravado antes da cópia por vídeo), o do título se for deste vídeo. */
export function readVideoProgress(playableId: number, titleId?: number): Progress | null {
  const own = readKey(videoKey(playableId));
  if (own) return own;
  const t = titleId == null ? null : readProgress(titleId);
  return t?.playableId === playableId ? t : null;
}

/** Fração vista para a barra do card: visto vale 1; sem duração, null. */
export function progressRatio(p: Progress | null): number | null {
  if (!p) return null;
  if (p.finished) return 1;
  return p.duration ? Math.min(1, p.position / p.duration) : null;
}

function readKey(k: string): Progress | null {
  try {
    const raw = localStorage.getItem(k);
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
    const json = JSON.stringify(record);
    localStorage.setItem(key(titleId), json);
    localStorage.setItem(videoKey(p.playableId), json);
  } catch {
    /* sem armazenamento: o progresso não persiste */
  }
}

/** Posição em que `playableId` retoma: a salva se o registro é desse vídeo e não está visto; senão 0. */
export function resumeFrom(progress: Progress | null, playableId: number): number {
  return progress && progress.playableId === playableId && !progress.finished ? progress.position : 0;
}
