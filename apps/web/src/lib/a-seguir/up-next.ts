import type { CollectionDetail, EpisodeListItem, NextEpisode, Title, TitleCollectionRef, TitleDetail, TitleListItem } from '@friend-cine/shared';
import { apiCall } from '../api';

export interface UpNextData {
  next: NextEpisode | null;
  sequel: TitleListItem | null;
  others: TitleListItem[];
  similar: TitleListItem[];
}

const SEQUENTIAL = new Set(['saga', 'franchise']);

/** Só saga e franchise, na ordem de `refs`; continuação = título seguinte ao atual na primeira coleção que tem um; os outros sem repetir, sem o atual nem a continuação. */
export function collectionPicks(titleId: number, refs: TitleCollectionRef[], details: CollectionDetail[]): { sequel: TitleListItem | null; others: TitleListItem[] } {
  let sequel: TitleListItem | null = null;
  const seen = new Map<number, TitleListItem>();
  for (const ref of refs) {
    const detail = details.find((d) => d.id === ref.id);
    if (!detail || !SEQUENTIAL.has(detail.kind)) continue;
    const titles = detail.items.flatMap((i) => (i.type === 'title' ? [i.title] : []));
    const at = titles.findIndex((x) => x.id === titleId);
    if (!sequel && at >= 0) sequel = titles[at + 1] ?? null;
    for (const x of titles) seen.set(x.id, seen.get(x.id) ?? x);
  }
  seen.delete(titleId);
  if (sequel) seen.delete(sequel.id);
  return { sequel, others: [...seen.values()] };
}

/** "T1:E4 ainda não está pronto" / "T1:E4 ainda não está no acervo" / null (pronto ou sem próximo). */
export function nextNotice(next: NextEpisode | null): string | null {
  if (!next || next.ready) return null;
  return `${next.label} ${next.playableId === null ? 'ainda não está no acervo' : 'ainda não está pronto'}`;
}

/** Filme: o playable sem episódio; sem vídeo ou sem versão pronta, o motivo. */
export function playableChoice(detail: TitleDetail): { playableId: number } | { reason: string } {
  const p = detail.playables.find((x) => x.episodeId === null);
  if (!p) return { reason: 'Este título ainda não tem vídeo' };
  return p.originalState === 'ready' ? { playableId: p.id } : { reason: 'Este vídeo ainda não tem uma versão pronta' };
}

export function episodeChoice(ep: EpisodeListItem): { playableId: number } | { reason: string } {
  if (ep.playableId === null) return { reason: 'Ainda não está no acervo' };
  return ep.state === 'ready' ? { playableId: ep.playableId } : { reason: 'Ainda não está pronto' };
}

/** Segundos inteiros que faltam, arredondados para cima, nunca negativos. */
export function secondsLeft(at: number, serverNow: number): number {
  return Math.max(0, Math.ceil((at - serverNow) / 1000));
}

/** Busca tudo em paralelo; o que falhar vira vazio. */
export async function loadUpNext(playableId: number, title: Title): Promise<UpNextData> {
  const refs = title.collections.filter((c) => SEQUENTIAL.has(c.kind));
  const [next, similar, details] = await Promise.all([
    apiCall('getNextEpisode', { params: { id: playableId } }).then((r) => r.next, () => null),
    apiCall('getSimilar', { params: { id: title.id } }).then((r) => r.items, () => []),
    Promise.all(refs.map((c) => apiCall('getCollection', { params: { id: c.id } }).catch(() => null))),
  ]);
  const { sequel, others } = collectionPicks(title.id, refs, details.filter((d) => d !== null));
  return { next, sequel, others, similar };
}
