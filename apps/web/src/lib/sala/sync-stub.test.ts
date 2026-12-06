import { get } from 'svelte/store';
import { describe, expect, it } from 'vitest';
import type { Socket } from 'socket.io-client';
import { createRoomSync, type PlayerAdapter } from './sync';

function fakePlayer() {
  const listeners = new Map<string, Set<() => void>>();
  let paused = true;
  const emit = (e: string) => listeners.get(e)?.forEach((cb) => cb());
  const player: PlayerAdapter = {
    getTime: () => 12,
    isPaused: () => paused,
    play: () => {
      paused = false;
      emit('play');
    },
    pause: () => {
      paused = true;
      emit('pause');
    },
    seek: () => emit('seeked'),
    setRate: () => {},
    on: (e, cb) => {
      const set = listeners.get(e) ?? new Set();
      listeners.set(e, set.add(cb));
      return () => set.delete(cb);
    },
  };
  return { player, count: () => [...listeners.values()].reduce((n, s) => n + s.size, 0) };
}

const socket = {} as Socket;

// Deixa de valer quando sync.ts passar a re-exportar a biblioteca real (lib/sync).
describe('sincronia local (stub)', () => {
  it('play() toca o player e o estado passa a playing', () => {
    const { player } = fakePlayer();
    const sync = createRoomSync({ socket, roomId: 'r1', nickname: 'Ana', player });
    expect(get(sync.state).playing).toBe(false);
    sync.play();
    expect(player.isPaused()).toBe(false);
    expect(get(sync.state).playing).toBe(true);
  });

  it('sendChat() aparece no chat com o apelido', () => {
    const { player } = fakePlayer();
    const sync = createRoomSync({ socket, roomId: 'r1', nickname: 'Ana', player });
    sync.sendChat('oi');
    expect(get(sync.chat)).toMatchObject([{ nickname: 'Ana', text: 'oi' }]);
  });

  it('destroy() remove os ouvintes do player', () => {
    const { player, count } = fakePlayer();
    const sync = createRoomSync({ socket, roomId: 'r1', nickname: 'Ana', player });
    expect(count()).toBeGreaterThan(0);
    sync.destroy();
    expect(count()).toBe(0);
  });
});
