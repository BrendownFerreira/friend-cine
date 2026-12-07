import { get } from 'svelte/store';
import { describe, expect, it } from 'vitest';
import type { Socket } from 'socket.io-client';
import { createRoomSync, type PlayerAdapter } from './sync-stub';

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

  it('/espera e /atraso simulam quem está travado e o desvio', () => {
    const { player } = fakePlayer();
    const sync = createRoomSync({ socket, roomId: 'r1', nickname: 'Ana', player });
    sync.sendChat('/espera Beto');
    expect(get(sync.state).waitingFor).toEqual(['sim-espera']);
    expect(get(sync.members).map((m) => m.nickname)).toEqual(['Ana', 'Beto']);
    sync.sendChat('/atraso 1.2');
    expect(get(sync.state).drift).toBe(1.2);
    sync.sendChat('/espera');
    expect(get(sync.state).waitingFor).toEqual([]);
    expect(get(sync.chat)).toEqual([]);
  });

  it('sala trancada do simulado pede a senha e confere', () => {
    const { player } = fakePlayer();
    const errorOf = (o: { password?: string; ownerKey?: string }) => get(createRoomSync({ socket, roomId: 'sala-trancada', nickname: 'Ana', player, ...o }).error);
    expect(errorOf({})).toEqual({ code: 'PASSWORD_REQUIRED', message: 'Esta sala tem senha' });
    expect(errorOf({ password: '1111' })).toEqual({ code: 'PASSWORD_WRONG', message: 'Senha errada' });
    expect(errorOf({ password: '2468' })).toBeNull();
    expect(errorOf({ ownerKey: 'dono' })).toBeNull();
    expect(get(createRoomSync({ socket, roomId: 'r1', nickname: 'Ana', player }).error)).toBeNull();
  });

  it('destroy() remove os ouvintes do player', () => {
    const { player, count } = fakePlayer();
    const sync = createRoomSync({ socket, roomId: 'r1', nickname: 'Ana', player });
    expect(count()).toBeGreaterThan(0);
    sync.destroy();
    expect(count()).toBe(0);
  });
});
