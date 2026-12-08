import { afterEach, describe, expect, it, vi } from 'vitest';
import { FINISHED_RATIO, MIN_SAVE_S, isFinished, progressRatio, readProgress, readVideoProgress, resumeFrom, saveProgress } from './progress';

function store(initial: Record<string, string> = {}) {
  const m = new Map(Object.entries(initial));
  vi.stubGlobal('localStorage', { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) });
  return m;
}
afterEach(() => vi.unstubAllGlobals());

const KEY = 'friend-cine:progresso:7';
const rec = { playableId: 12, position: 4360, duration: 7200, updatedAt: 1000, finished: false };

describe('progresso no navegador', () => {
  it('grava e lê um registro por título', () => {
    const m = store();
    saveProgress(7, { playableId: 12, position: 4360, duration: 7200 }, 1000);
    expect(JSON.parse(m.get(KEY)!)).toEqual(rec);
    expect(readProgress(7)).toEqual(rec);
    expect(readProgress(8)).toBeNull();
  });

  it('a partir de 95% da duração conta como visto; sem duração, nunca pela posição', () => {
    expect(FINISHED_RATIO).toBe(0.95);
    expect([isFinished(94, 100), isFinished(95, 100), isFinished(100, 100)]).toEqual([false, true, true]);
    expect([isFinished(5000, null), isFinished(10, 0)]).toEqual([false, false]);
    store();
    saveProgress(7, { playableId: 12, position: 96, duration: 100 }, 1);
    expect(readProgress(7)?.finished).toBe(true);
  });

  it('duração 0 (o probe pode devolver) grava como sem duração e o registro continua legível', () => {
    store();
    saveProgress(7, { playableId: 12, position: 60, duration: 0 }, 1);
    expect(readProgress(7)).toMatchObject({ playableId: 12, position: 60, duration: null, finished: false });
    expect(resumeFrom(readProgress(7), 12)).toBe(60);
  });

  it('menos de 5 s não grava e não apaga o registro de outro episódio', () => {
    expect(MIN_SAVE_S).toBe(5);
    const m = store({ [KEY]: JSON.stringify(rec) });
    saveProgress(7, { playableId: 13, position: 4.9, duration: 100 });
    expect(JSON.parse(m.get(KEY)!)).toEqual(rec);
    saveProgress(7, { playableId: 13, position: 5, duration: 100 }, 2000);
    expect(readProgress(7)).toMatchObject({ playableId: 13, position: 5 });
    saveProgress(7, { playableId: 14, position: 3, duration: 3, finished: true }, 3000);
    expect(readProgress(7)).toMatchObject({ playableId: 14, finished: true });
  });

  it('registro corrompido, de outro formato ou fora da faixa vale como sem registro', () => {
    const bad = [
      '{',
      '[]',
      JSON.stringify({ ...rec, playableId: 0 }),
      JSON.stringify({ ...rec, position: -1 }),
      JSON.stringify({ ...rec, finished: 'sim' }),
    ];
    for (const raw of bad) {
      store({ [KEY]: raw });
      expect(readProgress(7)).toBeNull();
    }
  });

  it('sem localStorage nada quebra', () => {
    const boom = () => {
      throw new DOMException('bloqueado', 'SecurityError');
    };
    vi.stubGlobal('localStorage', { getItem: boom, setItem: boom });
    expect(readProgress(7)).toBeNull();
    expect(() => saveProgress(7, { playableId: 12, position: 60, duration: 100 })).not.toThrow();
  });

  it('resumeFrom: só o vídeo do registro e só se não foi visto', () => {
    expect(resumeFrom(rec, 12)).toBe(4360);
    expect(resumeFrom(rec, 13)).toBe(0);
    expect(resumeFrom({ ...rec, finished: true }, 12)).toBe(0);
    expect(resumeFrom(null, 12)).toBe(0);
  });
});

describe('progresso por vídeo', () => {
  it('cada episódio guarda o seu, e o título fica com o último', () => {
    store();
    saveProgress(7, { playableId: 12, position: 96, duration: 100 }, 1);
    saveProgress(7, { playableId: 13, position: 30, duration: 100 }, 2);
    expect(readVideoProgress(12)).toMatchObject({ playableId: 12, finished: true });
    expect(readVideoProgress(13)).toMatchObject({ playableId: 13, position: 30 });
    expect(readProgress(7)).toMatchObject({ playableId: 13 });
    expect(readVideoProgress(14)).toBeNull();
  });

  it('registro antigo, só do título: vale para o vídeo dele', () => {
    store({ [KEY]: JSON.stringify(rec) });
    expect(readVideoProgress(12, 7)).toEqual(rec);
    expect(readVideoProgress(13, 7)).toBeNull();
    expect(readVideoProgress(12)).toBeNull();
  });

  it('progressRatio: visto é 1, sem duração é null', () => {
    expect(progressRatio(rec)).toBeCloseTo(4360 / 7200);
    expect(progressRatio({ ...rec, finished: true })).toBe(1);
    expect(progressRatio({ ...rec, duration: null })).toBeNull();
    expect(progressRatio(null)).toBeNull();
  });
});
