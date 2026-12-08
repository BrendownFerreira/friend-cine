import { formatClock } from '../ui/format';
import type { Progress } from './progress';

export interface MainAction {
  kind: 'play' | 'resume' | 'again';
  playableId: number;
  label: string;
  code: string | null;
}

/**
 * O botão principal. Filme: `start.code` é nulo. Série: `start` é o primeiro episódio que dá para assistir
 * (code "T1:E1") e `progressCode` o rótulo do episódio do registro. `null`: nada para tocar (a página mostra o motivo).
 */
export function mainAction(i: {
  kind: 'movie' | 'series';
  progress: Progress | null;
  start: { playableId: number; code: string | null } | null;
  progressCode: string | null;
}): MainAction | null {
  const { progress, start } = i;
  if (i.kind === 'movie') {
    if (!start) return null;
    if (progress?.playableId === start.playableId) {
      return progress.finished
        ? { kind: 'again', playableId: start.playableId, label: 'Assistir de novo', code: null }
        : { kind: 'resume', playableId: start.playableId, label: `Continuar (${formatClock(progress.position)})`, code: null };
    }
    return { kind: 'play', playableId: start.playableId, label: 'Assistir', code: null };
  }
  if (progress && !progress.finished && i.progressCode) {
    return { kind: 'resume', playableId: progress.playableId, label: `Continuar, ${i.progressCode}`, code: i.progressCode };
  }
  return start && { kind: 'play', playableId: start.playableId, label: `Assistir, ${start.code}`, code: start.code };
}
