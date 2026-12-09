import type { NextEpisode, TitleListItem } from '@friend-cine/shared';
import { formatDuration } from '../ui/format';
import { notifyChange } from './changes';
import { mainAction } from './main-action';
import {
  type Progress, listTitleIds, markPending, progressOwner, progressRatio, readHidden, readProgress, readTitleRecord, readVideoRecord,
  removeTitleRecord, serverNow, writeHidden, writeTitleRecord, writeVideoRecord,
} from './progress';

/** O que a faixa "Continue assistindo" mostra, no máximo. */
export const MAX_CARDS = 12;

export type Undo = () => void;
export type Entry = { titleId: number; progress: Progress };

/** Registros de título válidos e não ocultos, do mais recente para o mais antigo; sem conta ou sem armazenamento, vazio. */
export function listContinue(): Entry[] {
  const out: Entry[] = [];
  for (const titleId of listTitleIds()) {
    const progress = readProgress(titleId);
    // "tirar da lista" guarda a hora; o título volta sozinho quando a pessoa assiste de novo (a data de assistir passa dela) ou quando é devolvido
    const hiddenAt = readHidden(titleId)?.hiddenAt ?? null;
    if (progress && (hiddenAt === null || progress.updatedAt > hiddenAt)) out.push({ titleId, progress });
  }
  return out.sort((a, b) => b.progress.updatedAt - a.progress.updatedAt);
}

/** O que a conta tinha nestes vídeos, no título e na lista; ao desfazer, vira gravação nova (a hora de agora), que vence a de antes em todo aparelho. */
function snapshot(titleId: number, playableIds: number[], what: { hidden?: boolean }): Undo {
  const owner = progressOwner();
  const videos = playableIds.map((id) => [id, readVideoRecord(id)] as const);
  const title = readTitleRecord(titleId);
  const hidden = readHidden(titleId);
  return () => {
    if (owner === null || progressOwner() !== owner) return; // outra conta entrou: o desfazer não é dela
    const now = serverNow();
    if (what.hidden) writeHidden(titleId, { hiddenAt: hidden?.hiddenAt ?? null, changedAt: now });
    else {
      // vídeo que não existia volta zerado; o registro do título não sobe, então ausente volta a ausente
      for (const [id, r] of videos) writeVideoRecord({ ...(r ?? zeroed(id, null, now)), changedAt: now });
      if (title) writeTitleRecord(titleId, { ...title, changedAt: now });
      else removeTitleRecord(titleId);
    }
    markPending(what.hidden ? { hidden: [titleId] } : { videos: playableIds });
    notifyChange();
  };
}

const zeroed = (playableId: number, old: Progress | null, now: number): Progress => ({
  playableId, position: 0, duration: old?.duration ?? null, updatedAt: old?.updatedAt ?? now, finished: false, changedAt: now,
});

/** Tira o título da faixa sem apagar a posição; ele volta quando a pessoa assistir de novo. */
export function hideFromContinue(titleId: number, now: number = serverNow()): Undo {
  const undo = snapshot(titleId, [], { hidden: true });
  writeHidden(titleId, { hiddenAt: now, changedAt: now });
  markPending({ hidden: [titleId] });
  notifyChange();
  return undo;
}

/**
 * Marca estes vídeos como vistos (a temporada inteira é uma chamada só). O registro do título passa ao último, salvo
 * se estiver no meio de outro episódio, que continua sendo onde a pessoa está. A data do registro que já existe fica:
 * marcar não é assistir, e o cartão não pula para o começo da faixa.
 */
export function markSeen(titleId: number, playableIds: number[], now: number = serverNow()): Undo {
  const undo = snapshot(titleId, playableIds, {});
  const current = readTitleRecord(titleId);
  let last: Progress | null = null;
  for (const id of playableIds) {
    const old = readVideoRecord(id) ?? (current?.playableId === id ? current : null);
    last = { playableId: id, position: old?.duration ?? old?.position ?? 0, duration: old?.duration ?? null, updatedAt: old?.updatedAt ?? current?.updatedAt ?? now, finished: true, changedAt: now };
    writeVideoRecord(last);
  }
  const live = readProgress(titleId);
  const inTheMiddle = live && !live.finished && !playableIds.includes(live.playableId);
  if (last && !inTheMiddle) writeTitleRecord(titleId, { ...last, updatedAt: current?.updatedAt ?? now });
  markPending({ videos: playableIds });
  notifyChange();
  return undo;
}

/**
 * Zera o registro destes vídeos, e o do título se ele aponta para um deles, com a hora de agora: zerar atravessa aparelhos
 * (apagar não, o outro mandaria o registro velho de volta) e as telas leem o zerado como sem registro.
 */
export function markUnseen(titleId: number, playableIds: number[], now: number = serverNow()): Undo {
  const undo = snapshot(titleId, playableIds, {});
  const current = readTitleRecord(titleId);
  for (const id of playableIds) writeVideoRecord(zeroed(id, readVideoRecord(id) ?? (current?.playableId === id ? current : null), now));
  if (current && playableIds.includes(current.playableId)) writeTitleRecord(titleId, zeroed(current.playableId, current, now));
  markPending({ videos: playableIds });
  notifyChange();
  return undo;
}

/** "T2:E3" vira { season: 2, number: 3 }; outro formato, null. */
export function parseEpisodeLabel(label: string): { season: number; number: number } | null {
  const m = /^T(\d+):E(\d+)$/.exec(label);
  return m ? { season: Number(m[1]), number: Number(m[2]) } : null;
}

/** "restam 23 min", "restam 1 h 12 min"; visto ou sem duração, null. */
export function remainingText(p: Progress): string | null {
  if (p.finished || !p.duration) return null;
  const left = p.duration - p.position;
  if (left < 60) return 'resta menos de 1 min';
  return `restam ${formatDuration(Math.ceil(left / 60) * 60)}`;
}

export interface ContinueCard {
  titleId: number;
  name: string;
  playableId: number;
  /** retoma o vídeo parado no meio, ou abre o episódio seguinte ao que foi visto */
  mode: 'resume' | 'next';
  /** "T1:E4"; filme, nulo */
  code: string | null;
  episodeName: string | null;
  ratio: number | null;
  remaining: string | null;
  image: string | null;
}

export type TitleLite = Pick<TitleListItem, 'id' | 'name' | 'kind' | 'quality' | 'posterUrl' | 'backdropUrl'>;

/**
 * Filme (ou vídeo avulso) parado no meio. Só a lista de títulos basta: `quality` nulo é sem versão pronta.
 * Limite: o vídeo do registro não é conferido contra o título (isso pede um pedido por cartão).
 */
export function movieCard({ titleId, progress }: Entry, title: TitleLite): ContinueCard | null {
  if (title.kind === 'series' || progress.finished || title.quality === null) return null;
  return {
    titleId, name: title.name, playableId: progress.playableId, mode: 'resume', code: null, episodeName: null,
    ratio: progressRatio(progress), remaining: remainingText(progress), image: title.backdropUrl ?? title.posterUrl,
  };
}

export type SeriesData = {
  /** o episódio do registro (`getPlayable`): código, nome e se ainda dá para assistir */
  playable?: { code: string | null; name: string | null; canWatch: boolean };
  /** o seguinte ao episódio visto (`getNextEpisode`); nulo é o último, indefinido é "sem resposta" */
  next?: NextEpisode | null;
  /** imagem do episódio, quando se achou */
  still?: string | null;
};

/** Série: a mesma regra do botão principal da página do título (`mainAction`); sem episódio pronto para seguir, o título sai. */
export function seriesCard({ titleId, progress }: Entry, title: TitleLite, d: SeriesData): ContinueCard | null {
  const act = mainAction({ kind: 'series', progress, start: null, progressCode: d.playable?.code ?? null, next: d.next });
  if (!act || act.playableId === null || (act.kind !== 'resume' && act.kind !== 'play')) return null;
  const resume = act.kind === 'resume';
  if (resume && !d.playable?.canWatch) return null;
  return {
    titleId, name: title.name, playableId: act.playableId, mode: resume ? 'resume' : 'next', code: act.code,
    episodeName: (resume ? d.playable?.name : d.next?.name)?.trim() || null,
    ratio: resume ? progressRatio(progress) : null, remaining: resume ? remainingText(progress) : null,
    image: d.still ?? title.backdropUrl ?? title.posterUrl,
  };
}
