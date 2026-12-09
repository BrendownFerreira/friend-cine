import { z } from 'zod';

export interface Progress {
  playableId: number;
  position: number;
  duration: number | null;
  /** quando a pessoa assistiu (ordena a faixa "continuar assistindo") */
  updatedAt: number;
  finished: boolean;
  /** quando o registro mudou (decide qual lado vence na junção com a conta) */
  changedAt: number;
}

/** O título tirado da faixa; `hiddenAt` nulo: devolvido à lista. */
export type HiddenRecord = { hiddenAt: number | null; changedAt: number };

export const FINISHED_RATIO = 0.95;
export const MIN_SAVE_S = 5;

// as horas viram ISO no envio, que a API só aceita até o ano 9999: fora disso, o registro não vale
const time = z.number().min(0).max(253_402_300_799_999);

const ProgressSchema = z
  .object({
    playableId: z.number().int().positive(),
    position: z.number().finite().min(0),
    duration: z.number().positive().nullable(),
    updatedAt: time,
    finished: z.boolean(),
    changedAt: time.optional(),
  })
  // gravado antes de existir a conta: sem changedAt, vale a hora em que foi assistido
  .transform((p): Progress => ({ ...p, changedAt: p.changedAt ?? p.updatedAt }));
const HiddenSchema = z.object({ hiddenAt: time.nullable(), changedAt: time });
const PendingSchema = z.object({ videos: z.array(z.number().int().positive()), hidden: z.array(z.number().int().positive()) });

/** Os registros de hoje, sem dono: só a adoção os lê, e os apaga depois de copiar. */
export const LEGACY_PREFIXES = {
  title: 'friend-cine:progresso:',
  video: 'friend-cine:progresso-video:',
  hidden: 'friend-cine:continuar-oculto:',
} as const;

/**
 * Relógio do servidor: a diferença `servidor - aparelho`, medida na resposta de cada pedido, vale para o navegador todo (não é por conta).
 * Todo carimbo de `changedAt`, `updatedAt`, `watchedAt` e `hiddenAt` sai de `serverNow()`: com o relógio do aparelho errado, o mais recente ainda vence.
 */
export const CLOCK_KEY = 'friend-cine:relogio-do-servidor';
function clockOffset(): number {
  try {
    const n = Number(localStorage.getItem(CLOCK_KEY));
    return Number.isFinite(n) ? n : 0; // ausente, ilegível ou sem armazenamento: o relógio do aparelho
  } catch {
    return 0;
  }
}
export const serverNow = (): number => Date.now() + clockOffset();
/** Guarda a diferença entre a hora que o servidor mandou (`now`, ISO) e a do aparelho. */
export const learnServerTime = (serverIso: string): void => writeKey(CLOCK_KEY, Date.parse(serverIso) - Date.now());

// de quem é a cópia que as telas leem: sem conta, nada se lê nem se grava
let owner: number | null = null;
export const setProgressOwner = (accountId: number | null): void => void (owner = accountId);
export const progressOwner = (): number | null => owner;
export const accountKey = (suffix: string): string | null => (owner === null ? null : `friend-cine:conta:${owner}:${suffix}`);

export const titleKeyPrefix = () => accountKey('progresso:');
export const hiddenKeyPrefix = () => accountKey('continuar-oculto:');
const videoKeyPrefix = () => accountKey('progresso-video:');
export const key = (titleId: number) => accountKey(`progresso:${titleId}`);
// cópia por vídeo: o registro do título guarda só o último episódio, e a lista de episódios mostra cada um
export const videoKey = (playableId: number) => accountKey(`progresso-video:${playableId}`);
const hiddenKey = (titleId: number) => accountKey(`continuar-oculto:${titleId}`);
const pendingKey = () => accountKey('progresso-pendente');

/** Visto: a partir de 95% da duração; sem duração (nula ou 0), nunca pela posição. */
export function isFinished(position: number, duration: number | null): boolean {
  return duration != null && duration > 0 && position >= duration * FINISHED_RATIO;
}

/** "Não visto": o registro zerado que atravessa aparelhos no lugar de um apagar. As telas o leem como sem registro. */
export const isCleared = (p: Progress): boolean => !p.finished && p.position < MIN_SAVE_S;

const live = (p: Progress | null) => (p && !isCleared(p) ? p : null);

/** Valida com Zod; ausente, corrompido, fora da faixa, zerado ou armazenamento que lança: null. */
export function readProgress(titleId: number): Progress | null {
  return live(readTitleRecord(titleId));
}

/** O registro deste vídeo; sem ele (gravado antes da cópia por vídeo), o do título se for deste vídeo. Zerado vale como nenhum. */
export function readVideoProgress(playableId: number, titleId?: number): Progress | null {
  const own = readVideoRecord(playableId);
  if (own) return live(own);
  const t = titleId == null ? null : readProgress(titleId);
  return t?.playableId === playableId ? t : null;
}

/** Fração vista para a barra do card: visto vale 1; sem duração, null. */
export function progressRatio(p: Progress | null): number | null {
  if (!p) return null;
  if (p.finished) return 1;
  return p.duration ? Math.min(1, p.position / p.duration) : null;
}

/** Valida o que está na chave; ausente, inválido ou armazenamento que lança: null. */
export function readKey(k: string | null): Progress | null {
  try {
    const raw = k === null ? null : localStorage.getItem(k);
    if (raw == null) return null;
    const parsed = ProgressSchema.safeParse(JSON.parse(raw));
    return parsed.success ? parsed.data : null;
  } catch {
    return null; // sem armazenamento ou JSON inválido: vale como sem registro
  }
}

function writeKey(k: string | null, value: unknown) {
  try {
    if (k !== null) localStorage.setItem(k, JSON.stringify(value));
  } catch {
    /* sem armazenamento: não persiste */
  }
}
function removeKey(k: string | null) {
  try {
    if (k !== null) localStorage.removeItem(k);
  } catch {
    /* sem armazenamento */
  }
}
/** Ids que vêm depois do prefixo, nas chaves do armazenamento; sem armazenamento, vazio. */
function idsOf(prefix: string | null): number[] {
  const out: number[] = [];
  try {
    for (let i = 0; prefix !== null && i < localStorage.length; i++) {
      const k = localStorage.key(i);
      const id = k?.startsWith(prefix) ? k.slice(prefix.length) : '';
      if (/^\d+$/.test(id)) out.push(Number(id));
    }
  } catch {
    /* sem armazenamento */
  }
  return out;
}

// os crus, para a sincronia e para o desfazer: o zerado vem como está
export const readVideoRecord = (playableId: number): Progress | null => readKey(videoKey(playableId));
export const readTitleRecord = (titleId: number): Progress | null => readKey(key(titleId));
export const writeVideoRecord = (p: Progress): void => writeKey(videoKey(p.playableId), p);
export const writeTitleRecord = (titleId: number, p: Progress): void => writeKey(key(titleId), p);
export const removeVideoRecord = (playableId: number): void => removeKey(videoKey(playableId));
export const removeTitleRecord = (titleId: number): void => removeKey(key(titleId));
export const listVideoIds = (): number[] => idsOf(videoKeyPrefix());
export const listTitleIds = (): number[] => idsOf(titleKeyPrefix());
export const listHiddenIds = (): number[] => idsOf(hiddenKeyPrefix());

export function readHidden(titleId: number): HiddenRecord | null {
  try {
    const k = hiddenKey(titleId);
    const raw = k === null ? null : localStorage.getItem(k);
    const parsed = raw == null ? null : HiddenSchema.safeParse(JSON.parse(raw));
    return parsed?.success ? parsed.data : null;
  } catch {
    return null;
  }
}
export const writeHidden = (titleId: number, r: HiddenRecord): void => writeKey(hiddenKey(titleId), r);
export const removeHidden = (titleId: number): void => removeKey(hiddenKey(titleId));

/** Os ids que esperam envio à conta (só os ids: o envio lê o registro atual na hora de mandar). */
export function readPending(): { videos: number[]; hidden: number[] } {
  try {
    const k = pendingKey();
    const raw = k === null ? null : localStorage.getItem(k);
    const parsed = raw == null ? null : PendingSchema.safeParse(JSON.parse(raw));
    if (parsed?.success) return parsed.data;
  } catch {
    /* sem armazenamento ou JSON inválido: fila vazia */
  }
  return { videos: [], hidden: [] };
}

let onPendingFn: ((urgent: boolean) => void) | null = null;
/** Quem manda a fila (a sincronia) se registra aqui; `urgent` pede o envio na hora. */
export const onPending = (fn: ((urgent: boolean) => void) | null): void => void (onPendingFn = fn);
/** Pede o envio na hora do que já está na fila (sair da página, esconder a aba). */
export const requestFlush = (): void => onPendingFn?.(true);

/** Põe ids na fila, sem repetir. Sem conta, nada. */
export function markPending(p: { videos?: number[]; hidden?: number[] }, urgent = false): void {
  const k = pendingKey();
  if (k === null || !(p.videos?.length || p.hidden?.length)) return;
  const now = readPending();
  const videos = [...new Set([...now.videos, ...(p.videos ?? [])])];
  const hidden = [...new Set([...now.hidden, ...(p.hidden ?? [])])];
  writeKey(k, { videos, hidden });
  onPendingFn?.(urgent);
}

/** Tira da fila só estes ids. */
export function dropPending(p: { videos: number[]; hidden: number[] }): void {
  const k = pendingKey();
  const now = readPending();
  const left = { videos: now.videos.filter((id) => !p.videos.includes(id)), hidden: now.hidden.filter((id) => !p.hidden.includes(id)) };
  if (left.videos.length || left.hidden.length) writeKey(k, left);
  else removeKey(k);
}

/** Não grava abaixo de MIN_SAVE_S (salvo `finished: true`); `finished` omitido vale `isFinished(position, duration)`; nunca lança. */
export function saveProgress(
  titleId: number,
  p: { playableId: number; position: number; duration: number | null; finished?: boolean },
  now: number = serverNow(),
): void {
  const finished = p.finished ?? isFinished(p.position, p.duration);
  if (p.position < MIN_SAVE_S && !finished) return;
  // duração 0 vale como desconhecida: o schema exige positiva, e `isFinished` já a trata assim
  const record: Progress = { playableId: p.playableId, position: p.position, duration: p.duration || null, updatedAt: now, finished, changedAt: now };
  writeTitleRecord(titleId, record);
  writeVideoRecord(record);
  markPending({ videos: [p.playableId] });
}

/** Posição em que `playableId` retoma: a salva se o registro é desse vídeo e não está visto; senão 0. */
export function resumeFrom(progress: Progress | null, playableId: number): number {
  return progress && progress.playableId === playableId && !progress.finished ? progress.position : 0;
}
