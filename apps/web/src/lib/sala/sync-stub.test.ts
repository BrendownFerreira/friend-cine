import { get } from 'svelte/store';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Socket } from 'socket.io-client';
import { mockRoomStart } from '../../mocks/room-start';
import { createRoomSync, type PlayerAdapter } from './sync-stub';

function fakePlayer() {
  const listeners = new Map<string, Set<() => void>>();
  let paused = true;
  let time = 12;
  const fire = (e: string) => listeners.get(e)?.forEach((cb) => cb());
  const player: PlayerAdapter = {
    getTime: () => time,
    isPaused: () => paused,
    isEnded: () => false,
    play: () => {
      paused = false;
      fire('play');
    },
    pause: () => {
      paused = true;
      fire('pause');
    },
    seek: (t) => {
      time = t;
      fire('seeked');
    },
    setRate: () => {},
    on: (e, cb) => {
      const set = listeners.get(e) ?? new Set();
      listeners.set(e, set.add(cb));
      return () => set.delete(cb);
    },
  };
  return { player, fire, count: () => [...listeners.values()].reduce((n, s) => n + s.size, 0) };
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

  it('sala criada com startAt nasce pausada na posição; sem startAt o player fica como está', () => {
    mockRoomStart.set('sala-do-meio', 90);
    const a = fakePlayer();
    a.player.play(); // o player já tocava: a sala com posição inicial o pausa
    const sync = createRoomSync({ socket, roomId: 'sala-do-meio', nickname: 'Ana', player: a.player });
    expect(a.player.getTime()).toBe(90);
    expect(a.player.isPaused()).toBe(true);
    expect(get(sync.state)).toMatchObject({ playing: false, position: 90 });
    sync.destroy();
    mockRoomStart.delete('sala-do-meio');
    const b = fakePlayer();
    const plain = createRoomSync({ socket, roomId: 'sala-do-meio', nickname: 'Ana', player: b.player });
    expect(b.player.getTime()).toBe(12);
    plain.destroy();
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

describe('sala que continua no simulado', () => {
  afterEach(() => vi.useRealTimers());

  it('troca: a sala muda de vídeo, as sugestões zeram e o player toca depois do prazo', () => {
    vi.useFakeTimers();
    const { player } = fakePlayer();
    const sync = createRoomSync({ socket, roomId: 'sala-serie', nickname: 'Ana', player });
    expect(get(sync.room)?.playableId).toBe(10);
    sync.suggest(13);
    expect(get(sync.chat).at(-1)).toMatchObject({ nickname: 'Ana', suggestion: { playableId: 13, episodeLabel: 'T2:E1' } });
    expect(get(sync.suggestions)).toHaveLength(1);
    sync.switchTo(9999);
    expect(get(sync.error)).toEqual({ code: 'VIDEO_NOT_FOUND', message: 'Vídeo não encontrado' });
    sync.switchTo(11);
    expect(get(sync.error)?.code).toBe('VIDEO_NOT_READY');
    sync.switchTo(13);
    expect(get(sync.room)).toMatchObject({ playableId: 13, titleName: 'Noites de Cobre (SIMULADO)', episodeLabel: 'T2:E1' });
    expect(get(sync.suggestions)).toEqual([]);
    expect(player.isPaused()).toBe(true);
    vi.advanceTimersByTime(1_000);
    expect(player.isPaused()).toBe(false);
  });

  it('fim: com o próximo pronto conta 10 s e troca sozinho; sem ele, só o fim', () => {
    vi.useFakeTimers();
    const { player, fire } = fakePlayer();
    const sync = createRoomSync({ socket, roomId: 'sala-serie', nickname: 'Ana', player });
    sync.switchTo(9);
    vi.advanceTimersByTime(1_000);
    fire('ended');
    expect(get(sync.state)).toMatchObject({ finished: true, upNext: { playableId: 10, label: 'T1:E2', at: Date.now() + 10_000 } });
    vi.advanceTimersByTime(10_000);
    expect(get(sync.room)?.playableId).toBe(10);
    expect(get(sync.state)).toMatchObject({ finished: false, upNext: null });
    sync.sendChat('/fim'); // T1:E3 está processando: sem contagem
    expect(get(sync.state)).toMatchObject({ finished: true, upNext: null });
  });

  it('"/fim" durante a troca cancela a espera; "/fim" repetido arma uma contagem só', () => {
    vi.useFakeTimers();
    const { player } = fakePlayer();
    const sync = createRoomSync({ socket, roomId: 'sala-serie', nickname: 'Ana', player });
    sync.switchTo(9);
    sync.sendChat('/fim');
    vi.advanceTimersByTime(1_000);
    expect(player.isPaused()).toBe(true);
    sync.sendChat('/fim');
    vi.advanceTimersByTime(10_000);
    expect(get(sync.room)?.playableId).toBe(10);
    sync.destroy();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('cancelar desarma a contagem e mantém o fim; recuar a barra desfaz o fim', () => {
    vi.useFakeTimers();
    const { player } = fakePlayer();
    const sync = createRoomSync({ socket, roomId: 'sala-serie', nickname: 'Ana', player });
    sync.switchTo(9);
    sync.sendChat('/fim');
    sync.cancelUpNext();
    expect(get(sync.state)).toMatchObject({ finished: true, upNext: null });
    vi.advanceTimersByTime(10_000);
    expect(get(sync.room)?.playableId).toBe(9);
    sync.seek(30);
    expect(get(sync.state).finished).toBe(false);
  });

  it('/sugestao e /convidado simulam outra pessoa sugerindo e você sem o controle', () => {
    const { player } = fakePlayer();
    const sync = createRoomSync({ socket, roomId: 'sala-serie', nickname: 'Ana', player });
    sync.sendChat('/sugestao 2 Caio');
    expect(get(sync.suggestions)).toEqual([{ playableId: 2, titleName: 'Nave Mãe (SIMULADO)', episodeLabel: null, posterUrl: '/images/poster-02.jpg', nickname: 'Caio' }]);
    sync.sendChat('/convidado');
    expect(get(sync.me)?.owner).toBe(false);
    expect(get(sync.state).controlsOpen).toBe(false);
  });

  it.each([
    ['cancelUpNext', (s: ReturnType<typeof createRoomSync>) => s.cancelUpNext()],
    ['seek', (s: ReturnType<typeof createRoomSync>) => s.seek(30)],
    ['switchTo', (s: ReturnType<typeof createRoomSync>) => s.switchTo(13)],
  ])('convidado (/convidado): %s volta FORBIDDEN e nada muda', (_nome, agir) => {
    vi.useFakeTimers();
    const { player } = fakePlayer();
    const sync = createRoomSync({ socket, roomId: 'sala-serie', nickname: 'Ana', player });
    sync.switchTo(9);
    sync.sendChat('/fim'); // T1:E1 acabou, o próximo está pronto: contagem armada
    sync.sendChat('/convidado');
    const before = get(sync.state);
    agir(sync);
    expect(get(sync.error)).toEqual({ code: 'FORBIDDEN', message: 'Só o dono da sala controla o vídeo agora' });
    expect(get(sync.state)).toMatchObject({ finished: true, position: before.position, upNext: before.upNext });
    expect(get(sync.room)?.playableId).toBe(9);
    vi.advanceTimersByTime(10_000); // a contagem é do servidor: segue valendo
    expect(get(sync.room)?.playableId).toBe(10);
    sync.destroy();
  });
});
