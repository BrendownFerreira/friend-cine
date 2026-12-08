import type { NextEpisode, VersionState } from '@friend-cine/shared';
import { missingEpisodeLabel, watchState } from '../titulo/playable-state';
import { formatClock, localToday } from '../ui/format';
import type { Progress } from './progress';

export interface MainAction {
  kind: 'play' | 'resume' | 'again' | 'blocked';
  playableId: number | null; // nulo só em 'blocked'
  label: string;
  code: string | null;
  reason?: string; // só em 'blocked'
}

/**
 * O botão principal. Filme: `start.code` é nulo. Série: `start` é o primeiro episódio que dá para assistir
 * (code "T1:E1") e `progressCode` o rótulo do episódio do registro. `null`: nada para tocar (a página mostra o motivo).
 * Série vista até o fim segue `next` (o episódio seguinte); `undefined` é a resposta que ainda não veio.
 */
export function mainAction(i: {
  kind: 'movie' | 'series';
  progress: Progress | null;
  start: { playableId: number; code: string | null } | null;
  progressCode: string | null;
  next?: NextEpisode | null;
  airDateOf?: (episodeId: number) => string | null;
  today?: string;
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
  if (progress?.finished && i.next !== undefined) {
    const { next } = i;
    if (next === null) return start && { kind: 'again', playableId: start.playableId, label: `Assistir de novo, ${start.code}`, code: start.code };
    const label = `Assistir, ${next.label}`;
    if (next.playableId !== null && next.ready) return { kind: 'play', playableId: next.playableId, label, code: next.label };
    const reason = next.playableId !== null ? 'Versões em preparo' : missingEpisodeLabel(i.airDateOf?.(next.episodeId) ?? null, i.today ?? localToday());
    return { kind: 'blocked', playableId: null, label, code: next.label, reason };
  }
  if (progress && !progress.finished && i.progressCode) {
    return { kind: 'resume', playableId: progress.playableId, label: `Continuar, ${i.progressCode}`, code: i.progressCode };
  }
  return start && { kind: 'play', playableId: start.playableId, label: `Assistir, ${start.code}`, code: start.code };
}

/**
 * O registro só vale se o vídeo dele ainda é do título e, sendo episódio, ainda dá para assistir (em preparo ou sem versão
 * pronta, "Continuar" levaria a um beco). Filme: a página já confere as versões dele ao montar o botão.
 */
export function usableProgress(
  saved: Progress | null,
  playables: { id: number; episodeId: number | null; originalState: VersionState | null }[],
): Progress | null {
  const p = saved && playables.find((x) => x.id === saved.playableId);
  return p && (p.episodeId === null || watchState({ originalState: p.originalState }).canWatch) ? saved : null;
}
