import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { hideFromContinue, markSeen, markUnseen } from './continue';
import {
  CLOCK_KEY, FINISHED_RATIO, MIN_SAVE_S, isCleared, isFinished, learnServerTime, progressRatio, readHidden, readProgress, readVideoProgress, readVideoRecord, resumeFrom,
  saveProgress, serverNow, setProgressOwner,
} from './progress';

function store(initial: Record<string, string> = {}) {
  const m = new Map(Object.entries(initial));
  vi.stubGlobal('localStorage', { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) });
  return m;
}
beforeEach(() => setProgressOwner(1));
afterEach(() => {
  vi.unstubAllGlobals();
  setProgressOwner(null);
});

const KEY = 'friend-cine:conta:1:progresso:7';
const rec = { playableId: 12, position: 4360, duration: 7200, updatedAt: 1000, finished: false, changedAt: 1000 };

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

describe('progresso por conta', () => {
  it('duas contas no mesmo navegador não se enxergam: o que a conta 1 grava a conta 2 não lê, e volta ao trocar de novo', () => {
    store();
    saveProgress(7, { playableId: 12, position: 600, duration: 7200 }, 1000);
    setProgressOwner(2);
    expect([readProgress(7), readVideoProgress(12)]).toEqual([null, null]);
    saveProgress(7, { playableId: 12, position: 30, duration: 7200 }, 2000);
    setProgressOwner(1);
    expect(readProgress(7)?.position).toBe(600);
  });

  it('sem conta, ler dá nulo e gravar não grava nada', () => {
    const m = store();
    setProgressOwner(null);
    saveProgress(7, { playableId: 12, position: 600, duration: 7200 }, 1000);
    expect(m.size).toBe(0);
    expect(readProgress(7)).toBeNull();
  });

  it('gravar põe o vídeo na fila pendente da conta, sem repetir', () => {
    const m = store();
    saveProgress(7, { playableId: 12, position: 600, duration: 7200 }, 1000);
    saveProgress(7, { playableId: 12, position: 610, duration: 7200 }, 2000);
    expect(JSON.parse(m.get('friend-cine:conta:1:progresso-pendente')!)).toEqual({ videos: [12], hidden: [] });
  });

  it('registro gravado antes, sem changedAt, lê com changedAt igual ao updatedAt', () => {
    const old: Record<string, unknown> = { ...rec };
    delete old.changedAt;
    store({ [KEY]: JSON.stringify(old) });
    expect(readProgress(7)).toEqual(rec);
  });

  it('registro zerado (não visto) lê como sem registro, e o vídeo dele não cai no registro do título', () => {
    const zero = { ...rec, position: 0, changedAt: 5000 };
    store({ [KEY]: JSON.stringify(zero), 'friend-cine:conta:1:progresso-video:12': JSON.stringify(zero) });
    expect(isCleared(zero)).toBe(true);
    expect(isCleared({ ...zero, finished: true })).toBe(false);
    expect(isCleared({ ...zero, position: MIN_SAVE_S })).toBe(false);
    expect([readProgress(7), readVideoProgress(12, 7)]).toEqual([null, null]);
    // o do vídeo existe (zerado): não cai no registro do título, mesmo que ele esteja no meio
    store({ [KEY]: JSON.stringify(rec), 'friend-cine:conta:1:progresso-video:12': JSON.stringify(zero) });
    expect(readVideoProgress(12, 7)).toBeNull();
  });
});

describe('relógio do servidor', () => {
  const H = 3_600_000;
  const real = 1_000_000_000;
  afterEach(() => vi.useRealTimers());

  it.each([
    ['adiantado', H],
    ['atrasado', -H],
  ])('aparelho %s uma hora: todo carimbo novo sai na hora do servidor', (_, desvio) => {
    vi.useFakeTimers();
    const m = store();
    vi.setSystemTime(real + desvio);
    learnServerTime(new Date(real).toISOString());
    expect(m.get(CLOCK_KEY)).toBe(String(-desvio));
    saveProgress(7, { playableId: 12, position: 600, duration: 7200 });
    expect(readVideoRecord(12)).toMatchObject({ updatedAt: real, changedAt: real });
    const desfazer = markSeen(7, [12]);
    expect(readVideoRecord(12)).toMatchObject({ finished: true, changedAt: real });
    markUnseen(7, [12]);
    expect(readVideoRecord(12)).toMatchObject({ position: 0, changedAt: real });
    hideFromContinue(7);
    expect(readHidden(7)).toEqual({ hiddenAt: real, changedAt: real });
    vi.setSystemTime(real + desvio + 5000); // passou um tempo: o desfazer carimba de novo, também na hora do servidor
    desfazer();
    expect(readVideoRecord(12)).toMatchObject({ position: 600, changedAt: real + 5000 });
    expect(serverNow()).toBe(real + 5000);
  });

  it('a diferença é do navegador (não por conta) e é lida de volta ao carregar; valor inválido vale 0', () => {
    vi.useFakeTimers();
    vi.setSystemTime(real);
    setProgressOwner(null);
    const m = store();
    learnServerTime(new Date(real + 2000).toISOString());
    expect([...m.keys()]).toEqual([CLOCK_KEY]);
    expect(CLOCK_KEY).not.toContain('conta');
    expect(serverNow()).toBe(real + 2000);
    for (const ruim of ['lixo', '', 'Infinity', 'NaN']) {
      store({ [CLOCK_KEY]: ruim });
      expect(serverNow(), ruim).toBe(real);
    }
    store({ [CLOCK_KEY]: '-60000' });
    expect(serverNow()).toBe(real - 60_000);
  });

  it('sem armazenamento a diferença vale 0 e nada lança', () => {
    const boom = () => {
      throw new DOMException('bloqueado', 'SecurityError');
    };
    vi.stubGlobal('localStorage', { getItem: boom, setItem: boom });
    expect(() => learnServerTime(new Date().toISOString())).not.toThrow();
    expect(Math.abs(serverNow() - Date.now())).toBeLessThan(5);
  });
});
