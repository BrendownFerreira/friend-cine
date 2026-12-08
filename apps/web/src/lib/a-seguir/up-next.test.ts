import type { CollectionDetail, EpisodeListItem, TitleCollectionRef, TitleDetail, TitleListItem } from '@friend-cine/shared';
import { describe, expect, it } from 'vitest';
import { collectionPicks, episodeChoice, nextNotice, playableChoice, secondsLeft } from './up-next';

const t = (id: number) => ({ id, name: `T${id}` }) as TitleListItem;
const col = (id: number, kind: TitleCollectionRef['kind'], items: (TitleListItem | 'sub')[]): CollectionDetail =>
  ({
    id, kind,
    items: items.map((x, position) =>
      x === 'sub' ? { type: 'collection', role: 'main', position, collection: { id: 99 } } : { type: 'title', role: 'main', position, title: x }),
  }) as CollectionDetail;
const ref = (c: CollectionDetail) => ({ id: c.id, name: `C${c.id}`, kind: c.kind, role: 'main', position: 0 }) as TitleCollectionRef;

describe('collectionPicks', () => {
  const saga = col(1, 'saga', [t(2), t(11)]);
  const franquia = col(3, 'franchise', [t(4), 'sub', t(7)]);
  const universo = col(2, 'universe', [t(4), t(1)]);

  it('continuação é o título seguinte na ordem da coleção; coleção filha não conta', () => {
    expect(collectionPicks(2, [ref(saga)], [saga])).toEqual({ sequel: t(11), others: [] });
    expect(collectionPicks(4, [ref(franquia)], [franquia])).toEqual({ sequel: t(7), others: [] });
  });

  it('só saga e franquia: universo, tema e estúdio ficam fora', () => {
    expect(collectionPicks(4, [ref(universo), ref(franquia)], [universo, franquia])).toEqual({ sequel: t(7), others: [] });
    expect(collectionPicks(1, [ref(universo)], [universo])).toEqual({ sequel: null, others: [] });
  });

  it('o último da coleção não tem continuação; os outros vêm na ordem, sem o atual', () => {
    expect(collectionPicks(11, [ref(saga)], [saga])).toEqual({ sequel: null, others: [t(2)] });
  });

  it('várias coleções: continuação da primeira que tem; os outros sem repetir', () => {
    const x = col(5, 'saga', [t(5), t(6), t(8)]);
    const y = col(6, 'franchise', [t(9), t(5), t(6)]);
    expect(collectionPicks(5, [ref(x), ref(y)], [x, y])).toEqual({ sequel: t(6), others: [t(8), t(9)] });
  });
});

describe('avisos e escolhas', () => {
  const next = { episodeId: 4, label: 'T1:E4', name: null, playableId: 12, ready: false };

  it('nextNotice: não pronto, fora do acervo e nada a dizer', () => {
    expect(nextNotice(next)).toBe('T1:E4 ainda não está pronto');
    expect(nextNotice({ ...next, playableId: null })).toBe('T1:E4 ainda não está no acervo');
    expect(nextNotice({ ...next, ready: true })).toBeNull();
    expect(nextNotice(null)).toBeNull();
  });

  it('playableChoice: filme pronto, sem vídeo e sem versão pronta', () => {
    const p = { id: 3, episodeId: null, originalState: 'ready' };
    const d = (playables: object[]) => ({ playables }) as TitleDetail;
    expect(playableChoice(d([p]))).toEqual({ playableId: 3 });
    expect(playableChoice(d([]))).toEqual({ reason: 'Este título ainda não tem vídeo' });
    expect(playableChoice(d([{ ...p, originalState: 'processing' }]))).toEqual({ reason: 'Este vídeo ainda não tem uma versão pronta' });
  });

  it('episodeChoice: pronto, sem vídeo e não pronto', () => {
    const e = (playableId: number | null, state: string | null) => ({ playableId, state }) as EpisodeListItem;
    expect(episodeChoice(e(9, 'ready'))).toEqual({ playableId: 9 });
    expect(episodeChoice(e(null, null))).toEqual({ reason: 'Ainda não está no acervo' });
    expect(episodeChoice(e(11, 'processing'))).toEqual({ reason: 'Ainda não está pronto' });
  });

  it('secondsLeft: arredonda para cima e para no zero (at = 10 000 ms)', () => {
    expect([0, 1, 9000, 9001, 10_000, 10_500].map((now) => secondsLeft(10_000, now))).toEqual([10, 10, 1, 1, 0, 0]);
  });
});
