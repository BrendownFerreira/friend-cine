// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { onPending, readProgress, saveProgress, setProgressOwner } from './progress';
import { SAVE_EVERY_MS, trackProgress } from './track';

function fakePlayer() {
  const on = new Map<string, Set<() => void>>();
  const s = { time: 0, paused: true };
  const emit = (e: string) => on.get(e)?.forEach((cb) => cb());
  const player = {
    getTime: () => s.time,
    isPaused: () => s.paused,
    on: (e: string, cb: () => void) => {
      const set = on.get(e) ?? new Set();
      on.set(e, set.add(cb));
      return () => set.delete(cb);
    },
  };
  return { s, player, emit, listeners: () => [...on.values()].reduce((n, set) => n + set.size, 0) };
}

const O = { titleId: 7, playableId: 12, duration: 100 };
// Os ouvintes de window/document sobrevivem ao teste: cada rastreio é solto no afterEach.
const stops: Array<() => void> = [];
const track = (player: Parameters<typeof trackProgress>[0]) => {
  const stop = trackProgress(player, O);
  stops.push(stop);
  return stop;
};
beforeEach(() => {
  setProgressOwner(1);
  const m = new Map<string, string>();
  vi.stubGlobal('localStorage', { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) });
  vi.useFakeTimers();
});
afterEach(() => {
  stops.splice(0).forEach((stop) => stop());
  onPending(null);
  setProgressOwner(null);
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('gravar o progresso enquanto assiste', () => {
  it('tocando grava a cada 5 s com a posição do momento; parado não grava sozinho', () => {
    const f = fakePlayer();
    track(f.player);
    vi.advanceTimersByTime(SAVE_EVERY_MS * 2);
    expect(readProgress(7)).toBeNull();
    f.s.paused = false;
    f.s.time = 20;
    f.emit('play');
    vi.advanceTimersByTime(SAVE_EVERY_MS);
    expect(readProgress(7)?.position).toBe(20);
    f.s.time = 30;
    vi.advanceTimersByTime(SAVE_EVERY_MS);
    expect(readProgress(7)?.position).toBe(30);
  });

  it('a pausa grava na hora e para o relógio', () => {
    const f = fakePlayer();
    track(f.player);
    f.s.paused = false;
    f.emit('play');
    f.s.time = 40;
    f.s.paused = true;
    f.emit('pause');
    expect(readProgress(7)?.position).toBe(40);
    f.s.time = 50;
    vi.advanceTimersByTime(SAVE_EVERY_MS * 3);
    expect(readProgress(7)?.position).toBe(40);
  });

  it('pausar a 96% da duração marca como visto', () => {
    const f = fakePlayer();
    track(f.player);
    f.s.time = 96;
    f.emit('pause');
    expect(readProgress(7)).toMatchObject({ position: 96, finished: true });
  });

  it('sair da página (pagehide) e esconder a aba gravam', () => {
    const f = fakePlayer();
    track(f.player);
    f.s.time = 33;
    window.dispatchEvent(new Event('pagehide'));
    expect(readProgress(7)?.position).toBe(33);
    f.s.time = 44;
    Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true });
    document.dispatchEvent(new Event('visibilitychange'));
    expect(readProgress(7)?.position).toBe(44);
    Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true });
  });

  it('sair da página e esconder a aba pedem o envio na hora, com pressa', () => {
    const f = fakePlayer();
    const pedidos: boolean[] = [];
    onPending((urgent) => pedidos.push(urgent));
    track(f.player);
    f.s.time = 33;
    window.dispatchEvent(new Event('pagehide'));
    expect(pedidos).toEqual([false, true]); // a gravação entra na fila; depois o pedido de envio
    Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true });
    document.dispatchEvent(new Event('visibilitychange'));
    Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true });
    expect(pedidos.at(-1)).toBe(true);
    expect(pedidos).toHaveLength(3); // a posição não mudou: não grava de novo, mas o envio é pedido
  });

  it('parar grava uma última vez, solta tudo e não grava mais', () => {
    const f = fakePlayer();
    const stop = track(f.player);
    f.s.paused = false;
    f.emit('play');
    f.s.time = 77;
    stop();
    expect(readProgress(7)?.position).toBe(77);
    expect(f.listeners()).toBe(0);
    expect(vi.getTimerCount()).toBe(0);
    f.s.time = 99;
    window.dispatchEvent(new Event('pagehide'));
    expect(readProgress(7)?.position).toBe(77);
  });

  it('posição que não mudou não regrava: um registro mais novo de outra aba não é pisado', () => {
    const f = fakePlayer();
    track(f.player);
    f.s.time = 10;
    f.emit('pause');
    expect(readProgress(7)).toMatchObject({ playableId: 12, position: 10 });
    saveProgress(7, { playableId: 99, position: 1800, duration: 3000 }); // a outra aba viu outro episódio
    Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true });
    document.dispatchEvent(new Event('visibilitychange'));
    window.dispatchEvent(new Event('pagehide'));
    f.emit('pause');
    Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true });
    expect(readProgress(7)).toMatchObject({ playableId: 99, position: 1800 });
    f.s.time = 11; // andou: grava de novo
    f.emit('pause');
    expect(readProgress(7)).toMatchObject({ playableId: 12, position: 11 });
  });

  it('parar sem a posição ter mudado também não regrava', () => {
    const f = fakePlayer();
    const stop = track(f.player);
    f.s.time = 10;
    f.emit('pause');
    saveProgress(7, { playableId: 99, position: 1800, duration: 3000 });
    stop();
    expect(readProgress(7)).toMatchObject({ playableId: 99, position: 1800 });
  });

  it('tempo inválido não grava nem sobrescreve o progresso já gravado', () => {
    const f = fakePlayer();
    track(f.player);
    f.s.time = 30;
    f.emit('pause');
    f.s.time = Number.NaN;
    f.emit('pause');
    expect(readProgress(7)?.position).toBe(30);
  });
});
