import { get } from 'svelte/store';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { changes } from './changes';
import { MAX_CARDS, hideFromContinue, listContinue, markSeen, markUnseen, movieCard, parseEpisodeLabel, remainingText, seriesCard } from './continue';
import { readHidden, readProgress, readVideoProgress, readVideoRecord, saveProgress, setProgressOwner } from './progress';

function store(initial: Record<string, string> = {}) {
  const m = new Map(Object.entries(initial));
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => void m.set(k, v),
    removeItem: (k: string) => void m.delete(k),
    key: (i: number) => [...m.keys()][i] ?? null,
    get length() {
      return m.size;
    },
  });
  return m;
}
beforeEach(() => setProgressOwner(1));
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
  setProgressOwner(null);
});

const rec = (playableId: number, position: number, updatedAt: number, extra: object = {}) => ({ playableId, position, duration: 7200, updatedAt, finished: false, changedAt: updatedAt, ...extra });
const put = (m: Map<string, string>, titleId: number, r: object) => void m.set(`friend-cine:conta:1:progresso:${titleId}`, JSON.stringify(r));

const movie = { id: 1, name: 'Rua das Acácias', kind: 'movie' as const, quality: '1080p', posterUrl: '/p.jpg', backdropUrl: '/b.jpg' };
const series = { id: 3, name: 'Noites de Cobre', kind: 'series' as const, quality: '1080p', posterUrl: '/p3.jpg', backdropUrl: '/b3.jpg' };

describe('listar o que continuar', () => {
  it('do mais recente para o mais antigo, só registros de título e válidos', () => {
    const m = store();
    put(m, 1, rec(10, 100, 1000));
    put(m, 2, rec(20, 100, 3000));
    put(m, 3, rec(30, 100, 2000));
    m.set('friend-cine:conta:1:progresso:4', '{lixo');
    m.set('friend-cine:conta:1:progresso:x', JSON.stringify(rec(40, 100, 9000)));
    m.set('friend-cine:conta:1:progresso-video:10', JSON.stringify(rec(10, 100, 9000)));
    m.set('friend-cine:conta:2:progresso:5', JSON.stringify(rec(50, 100, 9000)));
    m.set('friend-cine:progresso:6', JSON.stringify(rec(60, 100, 9000)));
    m.set('outra-coisa', 'x');
    expect(listContinue().map((e) => e.titleId)).toEqual([2, 3, 1]);
  });

  it('sem localStorage, ou com ele lançando, a lista é vazia e nada quebra', () => {
    vi.stubGlobal('localStorage', undefined);
    expect(listContinue()).toEqual([]);
    const boom = () => {
      throw new DOMException('bloqueado', 'SecurityError');
    };
    vi.stubGlobal('localStorage', { getItem: boom, setItem: boom, removeItem: boom, key: boom, length: 3 });
    expect(listContinue()).toEqual([]);
    expect(() => hideFromContinue(1)()).not.toThrow();
    expect(() => markSeen(1, [10])()).not.toThrow();
    expect(() => markUnseen(1, [10])()).not.toThrow();
  });
});

describe('tirar da lista', () => {
  it('some da lista sem apagar a posição, e volta sozinho quando a pessoa assiste de novo', () => {
    const m = store();
    put(m, 1, rec(10, 100, 1000));
    hideFromContinue(1, 2000);
    expect(listContinue()).toEqual([]);
    expect(readProgress(1)).toMatchObject({ playableId: 10, position: 100 });
    saveProgress(1, { playableId: 10, position: 130, duration: 7200 }, 3000);
    expect(listContinue().map((e) => e.titleId)).toEqual([1]);
  });

  it('Desfazer devolve o cartão com uma gravação nova', () => {
    vi.useFakeTimers();
    const m = store();
    put(m, 1, rec(10, 100, 1000));
    const undo = hideFromContinue(1, 2000);
    expect(readHidden(1)).toEqual({ hiddenAt: 2000, changedAt: 2000 });
    vi.setSystemTime(6000);
    undo();
    expect(listContinue().map((e) => e.titleId)).toEqual([1]);
    expect(readHidden(1)).toEqual({ hiddenAt: null, changedAt: 6000 });
  });

  it('o Desfazer de outra conta não grava na conta que está ativa', () => {
    const m = store();
    put(m, 1, rec(10, 100, 1000));
    const undo = hideFromContinue(1, 2000);
    setProgressOwner(2);
    undo();
    expect([...m.keys()].filter((k) => k.includes(':conta:2:'))).toEqual([]);
  });

  it('avisa quem escuta as mudanças', () => {
    store();
    const antes = get(changes);
    hideFromContinue(1, 2000);
    expect(get(changes)).toBe(antes + 1);
  });
});

describe('marcar como visto e não visto', () => {
  it('filme: vira visto no título e no vídeo, mantém a duração e sai da lista de cartões', () => {
    const m = store();
    put(m, 1, rec(10, 4000, 1000));
    markSeen(1, [10], 5000);
    expect(readProgress(1)).toMatchObject({ playableId: 10, finished: true, duration: 7200, position: 7200 });
    expect(readVideoProgress(10)).toMatchObject({ finished: true });
    expect(movieCard(listContinue()[0]!, movie)).toBeNull();
  });

  it('sem registro antes, grava um visto sem duração', () => {
    store();
    markSeen(1, [10], 5000);
    expect(readProgress(1)).toEqual({ playableId: 10, position: 0, duration: null, updatedAt: 5000, finished: true, changedAt: 5000 });
  });

  it('marcar como visto não puxa o título para o topo: a data do registro que já existe fica', () => {
    const m = store();
    put(m, 1, rec(10, 100, 1000));
    markSeen(1, [10], 9000);
    expect(readProgress(1)?.updatedAt).toBe(1000);
  });

  it('Desfazer devolve o registro como estava, com hora nova, e zera o que não existia', () => {
    vi.useFakeTimers();
    vi.setSystemTime(5000);
    const m = store();
    put(m, 1, rec(10, 100, 1000));
    markSeen(1, [10], 5000)();
    expect(readProgress(1)).toEqual({ playableId: 10, position: 100, duration: 7200, updatedAt: 1000, finished: false, changedAt: 5000 });
    vi.setSystemTime(6000);
    markSeen(2, [20], 6000)();
    expect(readProgress(2)).toBeNull();
    expect(readVideoProgress(20)).toBeNull();
    expect(readVideoRecord(20)).toMatchObject({ position: 0, finished: false, changedAt: 6000 });
  });

  it('episódio visto passa o registro do título para ele, mas não atropela um episódio que está no meio', () => {
    const m = store();
    saveProgress(3, { playableId: 31, position: 600, duration: 1500 }, 1000);
    markSeen(3, [30], 2000);
    expect(readProgress(3)).toMatchObject({ playableId: 31, finished: false });
    expect(readVideoProgress(30)).toMatchObject({ finished: true });
    put(m, 3, rec(31, 1490, 1000, { finished: true }));
    markSeen(3, [32], 3000);
    expect(readProgress(3)).toMatchObject({ playableId: 32, finished: true });
  });

  it('temporada inteira: todos ficam vistos e o título aponta para o último', () => {
    store();
    markSeen(3, [30, 31, 32], 4000);
    expect([30, 31, 32].map((id) => readVideoProgress(id)?.finished)).toEqual([true, true, true]);
    expect(readProgress(3)).toMatchObject({ playableId: 32, finished: true });
  });

  it('não visto: zera o vídeo com a hora de agora, e o título se era dele; Desfazer devolve', () => {
    store();
    saveProgress(3, { playableId: 30, position: 1490, duration: 1500 }, 1000);
    saveProgress(3, { playableId: 31, position: 1490, duration: 1500 }, 2000);
    const undo = markUnseen(3, [30], 5000);
    expect(readVideoRecord(30)).toEqual({ playableId: 30, position: 0, duration: 1500, updatedAt: 1000, finished: false, changedAt: 5000 });
    expect(readVideoProgress(30)).toBeNull();
    expect(readProgress(3)).toMatchObject({ playableId: 31 });
    markUnseen(3, [31], 5001);
    expect(readProgress(3)).toBeNull();
    undo();
    expect(readVideoProgress(30)).toMatchObject({ finished: true });
  });

  it('um registro antigo, só do título, também sai ao marcar como não visto', () => {
    const m = store();
    put(m, 1, rec(10, 7100, 1000, { finished: true }));
    markUnseen(1, [10]);
    expect(readProgress(1)).toBeNull();
  });
});

describe('o cartão do filme', () => {
  const entry = (r: object) => ({ titleId: 1, progress: r as ReturnType<typeof rec> });

  it('parado no meio: retoma do vídeo do registro, com barra e quanto falta', () => {
    const c = movieCard(entry(rec(10, 4360, 1000)), movie);
    expect(c).toMatchObject({ titleId: 1, name: 'Rua das Acácias', playableId: 10, mode: 'resume', code: null, episodeName: null, image: '/b.jpg', remaining: 'restam 48 min' });
    expect(c?.ratio).toBeCloseTo(4360 / 7200);
  });

  it('visto, sem versão pronta ou sem imagem de fundo: sem fundo cai no pôster; os dois primeiros saem', () => {
    expect(movieCard(entry(rec(10, 7100, 1000, { finished: true })), movie)).toBeNull();
    expect(movieCard(entry(rec(10, 100, 1000)), { ...movie, quality: null })).toBeNull();
    expect(movieCard(entry(rec(10, 100, 1000)), { ...movie, backdropUrl: null })?.image).toBe('/p.jpg');
    expect(movieCard(entry(rec(10, 100, 1000)), { ...movie, backdropUrl: null, posterUrl: null })?.image).toBeNull();
  });

  it('série não é cartão de filme', () => {
    expect(movieCard({ titleId: 3, progress: rec(30, 100, 1) }, series)).toBeNull();
  });

  it('sem duração conhecida: sem barra e sem "restam"', () => {
    const c = movieCard(entry(rec(10, 100, 1000, { duration: null })), movie);
    expect(c).toMatchObject({ ratio: null, remaining: null });
  });
});

describe('o cartão da série', () => {
  const entry = (r: object) => ({ titleId: 3, progress: r as ReturnType<typeof rec> });
  const ep = { code: 'T1:E4', name: 'A balsa', canWatch: true };
  const next = { episodeId: 5, label: 'T1:E5', name: 'O porto', playableId: 35, ready: true };

  it('episódio no meio: retoma nele, com o código e o nome', () => {
    expect(seriesCard(entry(rec(34, 600, 1, { duration: 1500 })), series, { playable: ep, still: '/still.jpg' })).toMatchObject({
      playableId: 34, mode: 'resume', code: 'T1:E4', episodeName: 'A balsa', image: '/still.jpg', remaining: 'restam 15 min',
    });
  });

  it('sem imagem do episódio, cai no fundo do título e depois no pôster', () => {
    expect(seriesCard(entry(rec(34, 600, 1)), series, { playable: ep })?.image).toBe('/b3.jpg');
    expect(seriesCard(entry(rec(34, 600, 1)), { ...series, backdropUrl: null }, { playable: ep })?.image).toBe('/p3.jpg');
  });

  it('episódio visto: o cartão é o próximo, sem barra', () => {
    expect(seriesCard(entry(rec(34, 1490, 1, { finished: true })), series, { next })).toMatchObject({
      playableId: 35, mode: 'next', code: 'T1:E5', episodeName: 'O porto', ratio: null, remaining: null,
    });
  });

  it('visto sem próximo pronto, sem próximo, ou sem resposta: o título sai', () => {
    const done = entry(rec(34, 1490, 1, { finished: true }));
    expect(seriesCard(done, series, { next: { ...next, ready: false } })).toBeNull();
    expect(seriesCard(done, series, { next: { ...next, playableId: null, ready: false } })).toBeNull();
    expect(seriesCard(done, series, { next: null })).toBeNull();
    expect(seriesCard(done, series, {})).toBeNull();
  });

  it('episódio do registro que não dá mais para assistir, ou cujo código não veio: sai', () => {
    expect(seriesCard(entry(rec(34, 600, 1)), series, { playable: { ...ep, canWatch: false } })).toBeNull();
    expect(seriesCard(entry(rec(34, 600, 1)), series, { playable: { ...ep, code: null } })).toBeNull();
  });
});

describe('textos', () => {
  it('quanto falta', () => {
    expect(remainingText(rec(1, 4360, 1))).toBe('restam 48 min');
    expect(remainingText(rec(1, 100, 1, { duration: 3700 }))).toBe('restam 1 h');
    expect(remainingText(rec(1, 220, 1, { duration: 7300 }))).toBe('restam 1 h 58 min');
    expect(remainingText(rec(1, 7190, 1))).toBe('resta menos de 1 min');
    expect(remainingText(rec(1, 100, 1, { duration: null }))).toBeNull();
    expect(remainingText(rec(1, 7200, 1, { finished: true }))).toBeNull();
  });

  it('o código do episódio vira temporada e número', () => {
    expect(parseEpisodeLabel('T2:E13')).toEqual({ season: 2, number: 13 });
    expect(parseEpisodeLabel('Especial')).toBeNull();
  });

  it('o limite de cartões é razoável', () => {
    expect(MAX_CARDS).toBe(12);
  });
});
