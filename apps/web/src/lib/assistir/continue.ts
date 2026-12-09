import type { NextEpisode, TitleListItem } from '@friend-cine/shared';
import { formatDuration } from '../ui/format';
import { notifyChange } from './changes';
import { mainAction } from './main-action';
import { TITLE_KEY_PREFIX, type Progress, key, progressRatio, readProgress, readVideoProgress, videoKey } from './progress';

/** O que a faixa "Continue assistindo" mostra, no máximo. */
export const MAX_CARDS = 12;

export type Undo = () => void;
export type Entry = { titleId: number; progress: Progress };

// "tirar da lista" guarda a hora; o título volta sozinho quando o registro dele fica mais novo que isso
const hiddenKey = (titleId: number) => `friend-cine:continuar-oculto:${titleId}`;

function hiddenAt(titleId: number): number {
  try {
    const n = Number(localStorage.getItem(hiddenKey(titleId)));
    return Number.isFinite(n) ? n : 0;
  } catch {
    return 0;
  }
}

/** Registros de título válidos e não ocultos, do mais recente para o mais antigo; sem armazenamento, vazio. */
export function listContinue(): Entry[] {
  try {
    const out: Entry[] = [];
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      const id = k?.startsWith(TITLE_KEY_PREFIX) ? k.slice(TITLE_KEY_PREFIX.length) : '';
      if (!/^\d+$/.test(id)) continue;
      const titleId = Number(id);
      const progress = readProgress(titleId);
      if (progress && progress.updatedAt > hiddenAt(titleId)) out.push({ titleId, progress });
    }
    return out.sort((a, b) => b.progress.updatedAt - a.progress.updatedAt);
  } catch {
    return [];
  }
}

/** Guarda o que as chaves tinham e devolve a função que o repõe (ausente volta a ausente); nunca lança. */
function snapshot(keys: string[]): Undo {
  let before: [string, string | null][] = [];
  try {
    before = keys.map((k) => [k, localStorage.getItem(k)]);
  } catch {
    /* sem armazenamento: o desfazer não tem o que repor */
  }
  return () => {
    try {
      for (const [k, v] of before) {
        if (v === null) localStorage.removeItem(k);
        else localStorage.setItem(k, v);
      }
    } catch {
      /* idem */
    }
    notifyChange();
  };
}

function write(k: string, value: string | Progress) {
  try {
    localStorage.setItem(k, typeof value === 'string' ? value : JSON.stringify(value));
  } catch {
    /* sem armazenamento */
  }
}
function remove(k: string) {
  try {
    localStorage.removeItem(k);
  } catch {
    /* sem armazenamento */
  }
}

/** Tira o título da faixa sem apagar a posição; ele volta quando a pessoa assistir de novo. */
export function hideFromContinue(titleId: number, now: number = Date.now()): Undo {
  const undo = snapshot([hiddenKey(titleId)]);
  write(hiddenKey(titleId), String(now));
  notifyChange();
  return undo;
}

/**
 * Marca estes vídeos como vistos (a temporada inteira é uma chamada só). O registro do título passa ao último, salvo
 * se estiver no meio de outro episódio, que continua sendo onde a pessoa está. A data do registro que já existe fica:
 * marcar não é assistir, e o cartão não pula para o começo da faixa.
 */
export function markSeen(titleId: number, playableIds: number[], now: number = Date.now()): Undo {
  const undo = snapshot([key(titleId), ...playableIds.map(videoKey)]);
  const current = readProgress(titleId);
  let last: Progress | null = null;
  for (const id of playableIds) {
    const old = readVideoProgress(id, titleId);
    last = { playableId: id, position: old?.duration ?? old?.position ?? 0, duration: old?.duration ?? null, updatedAt: old?.updatedAt ?? current?.updatedAt ?? now, finished: true };
    write(videoKey(id), last);
  }
  const inTheMiddle = current && !current.finished && !playableIds.includes(current.playableId);
  if (last && !inTheMiddle) write(key(titleId), { ...last, updatedAt: current?.updatedAt ?? now });
  notifyChange();
  return undo;
}

/** Apaga o registro destes vídeos, e o do título se ele aponta para um deles. */
export function markUnseen(titleId: number, playableIds: number[]): Undo {
  const undo = snapshot([key(titleId), ...playableIds.map(videoKey)]);
  for (const id of playableIds) remove(videoKey(id));
  const current = readProgress(titleId);
  if (current && playableIds.includes(current.playableId)) remove(key(titleId));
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
