import { PROGRESS_BATCH_MAX, type ProgressState } from '@friend-cine/shared';
import { ApiClientError, apiCall } from '../api';
import { account } from '../auth/actor';
import { loadSession } from '../auth/session';
import { notifyChange } from './changes';
import {
  LEGACY_PREFIXES, type HiddenRecord, type Progress, dropPending, isCleared, learnServerTime, listHiddenIds, listTitleIds, listVideoIds, markPending,
  onPending, progressOwner, readHidden, readKey, readPending, readTitleRecord, readVideoRecord, removeHidden, removeTitleRecord, removeVideoRecord,
  setProgressOwner, writeHidden, writeTitleRecord, writeVideoRecord,
} from './progress';

/** Atraso da fila: contado da primeira gravação que entra na fila vazia; as seguintes não o adiam. */
export const FLUSH_DELAY_MS = 10_000;

/** O que foi mandado: id → o `changedAt` que saiu. A resposta só corrige o que não mudou no navegador desde o envio. */
type Sent = { videos: Map<number, number>; hidden: Map<number, number> };

const ms = (iso: string) => Date.parse(iso);
const iso = (at: number) => new Date(at).toISOString();
const sameProgress = (a: Progress | null, b: Progress) =>
  !!a && a.position === b.position && a.duration === b.duration && a.finished === b.finished && a.updatedAt === b.updatedAt && a.changedAt === b.changedAt;

/**
 * Junta o que a conta tem com a cópia deste navegador (a conta da sessão é a dona dela). Sem `sent`: vale o mais novo por registro,
 * e igual ou mais velho que o local é ignorado. Com `sent` (a resposta de um envio): onde o local não mudou desde o envio, o que voltou
 * o substitui, inclusive mais velho e com a hora cortada, e o que o servidor ignorou (vídeo ou título apagado) sai do navegador.
 * Sem `sent`, o registro local com hora depois da do servidor (`state.now`) veio de um relógio adiantado: vale a hora do servidor, na
 * comparação e regravado assim. Devolve se algo mudou.
 */
export function applyRemote(state: ProgressState, sent?: Sent): boolean {
  if (!sent) clampLocal(ms(state.now));
  const applied: { titleId: number; rec: Progress }[] = [];
  const returned = new Set<number>();
  const returnedHidden = new Set<number>();
  for (const i of state.items) {
    returned.add(i.playableId);
    const rec: Progress = { playableId: i.playableId, position: i.position, duration: i.duration, updatedAt: ms(i.watchedAt), finished: i.finished, changedAt: ms(i.changedAt) };
    const local = readVideoRecord(i.playableId);
    const mine = sent?.videos.get(i.playableId);
    const take = mine === undefined ? !local || rec.changedAt > local.changedAt : local?.changedAt === mine && !sameProgress(local, rec);
    if (take) applied.push({ titleId: i.titleId, rec });
  }
  for (const { rec } of applied) writeVideoRecord(rec);
  // o registro do título (o "último episódio") se refaz com o que desceu, do mais velho ao mais novo
  applied.sort((a, b) => a.rec.updatedAt - b.rec.updatedAt || a.rec.playableId - b.rec.playableId);
  for (const { titleId, rec } of applied) {
    const t = readTitleRecord(titleId);
    const ofVideo = t?.playableId === rec.playableId;
    // de hora igual (marcar como visto não muda a data), o episódio no meio vence o visto, e o visto mais tarde vence o visto
    const wins = isCleared(rec) ? ofVideo : !t || ofVideo || rec.updatedAt > t.updatedAt || (rec.updatedAt === t.updatedAt && t.finished);
    if (wins) writeTitleRecord(titleId, rec);
  }
  let changed = applied.length > 0;
  if (sent) {
    for (const [id, at] of sent.videos) {
      if (returned.has(id) || readVideoRecord(id)?.changedAt !== at) continue;
      removeVideoRecord(id);
      for (const titleId of listTitleIds()) if (readTitleRecord(titleId)?.playableId === id) removeTitleRecord(titleId);
      changed = true;
    }
  }
  for (const h of state.hidden) {
    returnedHidden.add(h.titleId);
    const rec: HiddenRecord = { hiddenAt: h.hiddenAt === null ? null : ms(h.hiddenAt), changedAt: ms(h.changedAt) };
    const local = readHidden(h.titleId);
    const mine = sent?.hidden.get(h.titleId);
    const take = mine === undefined ? !local || rec.changedAt > local.changedAt : local?.changedAt === mine && !(local.hiddenAt === rec.hiddenAt && local.changedAt === rec.changedAt);
    if (take) {
      writeHidden(h.titleId, rec);
      changed = true;
    }
  }
  if (sent) {
    for (const [id, at] of sent.hidden) {
      if (returnedHidden.has(id) || readHidden(id)?.changedAt !== at) continue;
      removeHidden(id);
      changed = true;
    }
  }
  return changed;
}

function clampLocal(now: number): void {
  for (const id of listVideoIds()) {
    const r = readVideoRecord(id);
    if (r && r.changedAt > now) writeVideoRecord({ ...r, changedAt: now });
  }
  for (const id of listHiddenIds()) {
    const h = readHidden(id);
    if (h && h.changedAt > now) writeHidden(id, { ...h, changedAt: now });
  }
}

/** Copia o que não tinha dono (as chaves de antes das contas) para a conta que está entrando, onde o da conta não é mais novo, e apaga as chaves. */
export function adoptUnowned(): void {
  try {
    const keys: string[] = [];
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k && Object.values(LEGACY_PREFIXES).some((p) => k.startsWith(p))) keys.push(k);
    }
    const idOf = (k: string, prefix: string) => (/^\d+$/.test(k.slice(prefix.length)) ? Number(k.slice(prefix.length)) : 0);
    const withVideo = new Set(keys.filter((k) => k.startsWith(LEGACY_PREFIXES.video)).map((k) => idOf(k, LEGACY_PREFIXES.video)));
    const videos: number[] = [];
    const hidden: number[] = [];
    const copyVideo = (rec: Progress) => {
      const mine = readVideoRecord(rec.playableId);
      if (mine && mine.changedAt >= rec.changedAt) return;
      writeVideoRecord(rec);
      videos.push(rec.playableId);
    };
    for (const k of keys) {
      if (k.startsWith(LEGACY_PREFIXES.hidden)) {
        const titleId = idOf(k, LEGACY_PREFIXES.hidden);
        const at = Number(localStorage.getItem(k));
        const mine = readHidden(titleId);
        if (titleId && Number.isFinite(at) && at > 0 && (!mine || mine.changedAt < at)) {
          writeHidden(titleId, { hiddenAt: at, changedAt: at });
          hidden.push(titleId);
        }
      } else if (k.startsWith(LEGACY_PREFIXES.video)) {
        const rec = readKey(k);
        if (rec && idOf(k, LEGACY_PREFIXES.video)) copyVideo(rec);
      } else {
        const rec = readKey(k);
        const titleId = idOf(k, LEGACY_PREFIXES.title);
        if (!rec || !titleId) continue;
        const mine = readTitleRecord(titleId);
        if (!mine || mine.changedAt < rec.changedAt) writeTitleRecord(titleId, rec);
        if (!withVideo.has(rec.playableId)) copyVideo(rec); // título sem o registro do vídeo dele: o vídeo ganha o mesmo
      }
    }
    for (const k of keys) localStorage.removeItem(k);
    markPending({ videos, hidden });
  } catch {
    /* sem armazenamento: nada a adotar */
  }
}

/**
 * O cookie da sessão é do navegador todo: outra aba pode ter trocado de conta. O servidor recusa o pedido (409 ACCOUNT_MISMATCH, sem ler nem gravar)
 * e aqui se relê a sessão: se a conta mudou, a assinatura de `startProgressSync` troca o dono e puxa a conta certa; se não mudou, nada se repete.
 */
const recusada = async (e: unknown): Promise<void> => {
  if (e instanceof ApiClientError && e.code === 'ACCOUNT_MISMATCH') await loadSession();
};

/** Pede a conta, junta com a cópia deste navegador (o mais novo vence) e sobe o que o navegador tem de mais novo ou que a conta não tem. Falha: nada muda. */
export async function pullProgress(): Promise<void> {
  const owner = progressOwner();
  if (owner === null) return;
  let state: ProgressState;
  try {
    state = await apiCall('getProgress', { query: { account: owner } });
  } catch (e) {
    await recusada(e);
    return;
  }
  learnServerTime(state.now); // do navegador todo: vale mesmo que a conta tenha mudado no meio do pedido
  if (progressOwner() !== owner) return; // outra conta entrou no meio do pedido: a resposta não é desta cópia
  try {
    const changed = applyRemote(state);
    const remote = new Map(state.items.map((i) => [i.playableId, ms(i.changedAt)]));
    const remoteHidden = new Map(state.hidden.map((h) => [h.titleId, ms(h.changedAt)]));
    markPending({
      videos: listVideoIds().filter((id) => (readVideoRecord(id)?.changedAt ?? 0) > (remote.get(id) ?? -1)),
      hidden: listHiddenIds().filter((id) => (readHidden(id)?.changedAt ?? 0) > (remoteHidden.get(id) ?? -1)),
    });
    void flushProgress();
    if (changed) notifyChange();
  } catch {
    /* a cópia fica como estava */
  }
}

let sending: Promise<void> | null = null;

/** Um lote (até PROGRESS_BATCH_MAX de cada lista) com os registros de agora; devolve se mandou e ainda sobra fila. */
async function sendBatch(keepalive: boolean): Promise<boolean> {
  const owner = progressOwner();
  if (owner === null) return false;
  const queue = readPending();
  const sent: Sent = { videos: new Map(), hidden: new Map() };
  const items: { playableId: number; position: number; duration: number | null; finished: boolean; watchedAt: string; changedAt: string }[] = [];
  const hidden: { titleId: number; hiddenAt: string | null; changedAt: string }[] = [];
  const orphans: { videos: number[]; hidden: number[] } = { videos: [], hidden: [] };
  for (const id of queue.videos) {
    const r = readVideoRecord(id);
    if (!r) orphans.videos.push(id); // sem registro, não há o que mandar
    else if (items.length < PROGRESS_BATCH_MAX) {
      sent.videos.set(id, r.changedAt);
      items.push({ playableId: id, position: r.position, duration: r.duration, finished: r.finished, watchedAt: iso(r.updatedAt), changedAt: iso(r.changedAt) });
    }
  }
  for (const id of queue.hidden) {
    const h = readHidden(id);
    if (!h) orphans.hidden.push(id);
    else if (hidden.length < PROGRESS_BATCH_MAX) {
      sent.hidden.set(id, h.changedAt);
      hidden.push({ titleId: id, hiddenAt: h.hiddenAt === null ? null : iso(h.hiddenAt), changedAt: iso(h.changedAt) });
    }
  }
  dropPending(orphans);
  if (!items.length && !hidden.length) return false;
  let state: ProgressState;
  try {
    state = await apiCall('syncProgress', { query: { account: owner }, body: { items, hidden } }, keepalive ? { keepalive } : undefined);
  } catch (e) {
    await recusada(e); // recusada por ser de outra conta: a fila fica na chave da conta antiga
    return false; // a fila fica para a próxima vez
  }
  learnServerTime(state.now);
  if (progressOwner() !== owner) return false;
  try {
    // o que não mudou no navegador desde o envio sai da fila (a resposta, depois, o corrige); o que mudou segue no lote seguinte
    const intact = {
      videos: [...sent.videos].filter(([id, at]) => readVideoRecord(id)?.changedAt === at).map(([id]) => id),
      hidden: [...sent.hidden].filter(([id, at]) => readHidden(id)?.changedAt === at).map(([id]) => id),
    };
    const changed = applyRemote(state, sent);
    dropPending(intact);
    if (changed) notifyChange();
  } catch {
    return false;
  }
  const left = readPending();
  return left.videos.length > 0 || left.hidden.length > 0;
}

/**
 * Manda a fila em lotes. Um envio de cada vez: o que entra na fila durante o envio sai no lote seguinte. Com `keepalive` (a página vai
 * fechar) manda só o primeiro lote, na hora, sem esperar outro envio. Falha: a fila fica. Nunca lança.
 */
export function flushProgress(o?: { keepalive?: boolean }): Promise<void> {
  if (o?.keepalive) return sendBatch(true).then(() => undefined);
  if (sending) return sending;
  sending = (async () => {
    try {
      while (await sendBatch(false));
    } finally {
      sending = null;
    }
  })();
  return sending;
}

/**
 * Liga a sincronia: a fila de envio, a junção ao abrir e ao a aba voltar a ficar visível, e o envio ao esconder a aba, sair da página
 * ou voltar a rede. Devolve a função que solta tudo.
 */
export function startProgressSync(): () => void {
  let timer: ReturnType<typeof setTimeout> | null = null;
  const disarm = () => {
    if (timer !== null) clearTimeout(timer);
    timer = null;
  };
  onPending((urgent) => {
    if (urgent) {
      void flushProgress({ keepalive: true });
      return;
    }
    timer ??= setTimeout(() => {
      timer = null;
      void flushProgress();
    }, FLUSH_DELAY_MS);
  });

  let last: number | undefined; // a conta que esta assinatura viu por último
  const unsubscribe = account.subscribe((a) => {
    if (a === undefined) return;
    if (a === null) {
      setProgressOwner(null);
      disarm();
      last = undefined;
      return;
    }
    if (a.id === last) return; // o mesmo id de novo (trocar a senha) não repete
    last = a.id;
    setProgressOwner(a.id);
    adoptUnowned();
    void pullProgress();
  });

  const onVisibility = () => {
    if (document.visibilityState === 'hidden') void flushProgress({ keepalive: true });
    else {
      notifyChange();
      void pullProgress();
    }
  };
  const onLeave = () => void flushProgress({ keepalive: true });
  const onOnline = () => void flushProgress();
  window.addEventListener('pagehide', onLeave);
  window.addEventListener('online', onOnline);
  document.addEventListener('visibilitychange', onVisibility);

  return () => {
    unsubscribe();
    onPending(null);
    disarm();
    sending = null;
    window.removeEventListener('pagehide', onLeave);
    window.removeEventListener('online', onOnline);
    document.removeEventListener('visibilitychange', onVisibility);
  };
}
