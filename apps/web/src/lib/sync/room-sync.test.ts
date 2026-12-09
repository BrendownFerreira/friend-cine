import { EventEmitter } from 'node:events';
import { get } from 'svelte/store';
import type { Socket } from 'socket.io-client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ChatMessage, Member, RoomState } from '@friend-cine/shared';
import { onAuthFailure } from '../api';
import { createRoomSync } from './room-sync';

const SKEW = 5000; // o relógio do servidor está 5 s à frente
const RTTS = [150, 40, 120, 90, 60];

function fakeSocket() {
  const ee = new EventEmitter();
  const s = {
    id: 'me',
    connected: true,
    emit: vi.fn(),
    disconnect: vi.fn(),
    connect: vi.fn(),
    on: (e: string, cb: (...a: unknown[]) => void) => (ee.on(e, cb), s),
    off: (e: string, cb: (...a: unknown[]) => void) => (ee.off(e, cb), s),
    fromServer: (e: string, data?: unknown) => ee.emit(e, data),
    listeners: () => ee.eventNames().length,
  };
  // servidor simulado: responde time:ping com relógio deslocado e latência assimétrica (só a menor RTT é simétrica)
  s.emit.mockImplementation((evt: string, p: { sentAt: number }) => {
    if (evt !== 'time:ping') return;
    const rtt = RTTS[pingCount++ % 5]!;
    const serverAt = p.sentAt + (rtt === 40 ? 20 : rtt * 0.9) + SKEW;
    setTimeout(() => ee.emit('time:pong', { sentAt: p.sentAt, serverAt }), rtt);
  });
  let pingCount = 0;
  return s;
}
type FakeSocket = ReturnType<typeof fakeSocket>;

function fakePlayer() {
  const l = new Map<string, Set<() => void>>();
  // modela o <video>: `playing` só dispara com o player tocando
  const fire = (e: string) => {
    if (e === 'playing' && p.paused) return;
    l.get(e)?.forEach((cb) => cb());
  };
  const p = {
    time: 0,
    paused: true,
    ended: false,
    asyncSeek: false, // true: o seeked é disparado à mão, como no <video>/hls.js
    rate: 1,
    fire,
    count: () => [...l.values()].reduce((n, set) => n + set.size, 0),
    getTime: () => p.time,
    isPaused: () => p.paused,
    isEnded: () => p.ended,
    play: vi.fn((): void | Promise<void> => {
      p.paused = false;
      fire('play');
    }),
    pause: vi.fn(() => {
      p.paused = true;
      fire('pause');
    }),
    seek: vi.fn((t: number) => {
      p.time = t;
      if (!p.asyncSeek) fire('seeked');
    }),
    setRate: vi.fn((r: number) => void (p.rate = r)),
    on: (e: string, cb: () => void) => {
      if (!l.has(e)) l.set(e, new Set());
      l.get(e)!.add(cb);
      return () => void l.get(e)!.delete(cb);
    },
  };
  return p;
}
type FakePlayer = ReturnType<typeof fakePlayer>;

const room = { id: 'r1', name: 'Sala', playableId: 1, titleName: 'Filme', episodeLabel: null, posterUrl: null, memberCount: 1, createdAt: '2026-12-05T00:00:00.000Z', hasPassword: false };
const state = (over: Partial<RoomState>): RoomState => ({ playing: false, position: 0, at: 0, rate: 1, waitingFor: [], controlsOpen: true, finished: false, upNext: null, ...over });
const members: Member[] = [
  { id: 'other', nickname: 'Bia', buffering: false, owner: false },
  { id: 'me', nickname: 'Ana', buffering: false, owner: false },
];
const msg = (i: number): ChatMessage => ({ id: `m${i}`, memberId: 'other', nickname: 'Bia', text: `oi ${i}`, at: i });
const sentEvents = (s: FakeSocket, evt: string) => s.emit.mock.calls.filter((c) => c[0] === evt);

let socket: FakeSocket;
let player: FakePlayer;

// avança exatamente 1000 ms: ticks de 500 ms alinhados e os 5 pings concluídos
async function start(playing = false, time = 0) {
  socket = fakeSocket();
  player = fakePlayer();
  player.paused = !playing;
  player.time = time;
  const sync = createRoomSync({ socket: socket as unknown as Socket, roomId: 'r1', nickname: 'Ana', player });
  await vi.advanceTimersByTimeAsync(1000);
  return sync;
}
const serverNow = () => Date.now() + SKEW;
const welcome = (st: Partial<RoomState>) => socket.fromServer('room:welcome', { room, members, history: [msg(1), msg(2)], state: state({ at: serverNow(), ...st }), suggestions: [] });

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe('createRoomSync', () => {
  it('entra, mede o relógio com 5 pings pela menor RTT e refaz a cada 30 s', async () => {
    const sync = await start();
    expect(socket.emit).toHaveBeenCalledWith('room:join', { roomId: 'r1' });
    expect(sentEvents(socket, 'time:ping')).toHaveLength(5);
    expect(get(sync.state).offsetMs).toBeCloseTo(SKEW, 5);
    await vi.advanceTimersByTimeAsync(30_000);
    expect(sentEvents(socket, 'time:ping')).toHaveLength(10);
    sync.destroy();
  });

  it('room:join leva a senha quando há', async () => {
    socket = fakeSocket();
    player = fakePlayer();
    const sync = createRoomSync({ socket: socket as unknown as Socket, roomId: 'r1', nickname: 'Ana', player, password: '007' });
    expect(socket.emit).toHaveBeenCalledWith('room:join', { roomId: 'r1', password: '007' });
    sync.destroy();
  });

  it('entrar no meio salta para a posição atual e toca', async () => {
    const sync = await start();
    welcome({ playing: true, position: 100, at: serverNow() - 10_000 }); // 10 s atrás no servidor
    expect(player.seek).toHaveBeenCalledTimes(1);
    expect(player.seek.mock.calls[0]![0]).toBeCloseTo(110, 3);
    expect(player.play).toHaveBeenCalledTimes(1);
    expect(sentEvents(socket, 'room:play')).toHaveLength(0);
    expect(sentEvents(socket, 'room:seek')).toHaveLength(0);
    sync.destroy();
  });

  it('room:state pausado pausa o player e volta a taxa 1, sem eco', async () => {
    const sync = await start(true, 50);
    socket.fromServer('room:state', state({ playing: false, position: 50, at: serverNow() }));
    expect(player.pause).toHaveBeenCalled();
    expect(player.setRate).toHaveBeenCalledWith(1);
    expect(sentEvents(socket, 'room:pause')).toHaveLength(0);
    // pausada e longe: salta para a posição da sala
    socket.fromServer('room:state', state({ playing: false, position: 80, at: serverNow() }));
    expect(player.seek).toHaveBeenCalledWith(80);
    expect(sentEvents(socket, 'room:seek')).toHaveLength(0);
    sync.destroy();
  });

  it('eventos do usuário viram room:play, room:pause e room:seek; ecos não saem', async () => {
    const sync = await start();
    socket.fromServer('room:state', state({ playing: false, position: 10, at: serverNow() }));
    player.paused = false;
    player.fire('play'); // sala pausada → o usuário deu play
    expect(sentEvents(socket, 'room:play')).toHaveLength(1);
    player.time = 60;
    player.fire('seeked');
    expect(socket.emit).toHaveBeenCalledWith('room:seek', { position: 60 });
    player.time = 10.3;
    player.fire('seeked'); // a < 0,5 s da sala
    expect(sentEvents(socket, 'room:seek')).toHaveLength(1);
    player.fire('pause'); // sala pausada → eco
    expect(sentEvents(socket, 'room:pause')).toHaveLength(0);

    socket.fromServer('room:state', state({ playing: true, position: 10, at: serverNow() }));
    player.fire('play'); // sala tocando → eco
    expect(sentEvents(socket, 'room:play')).toHaveLength(1);
    player.paused = true;
    player.fire('pause');
    expect(sentEvents(socket, 'room:pause')).toHaveLength(1);
    sync.destroy();
  });

  it('seek negativo do player sai como 0', async () => {
    const sync = await start();
    socket.fromServer('room:state', state({ position: 30, at: serverNow() }));
    player.time = -1;
    player.fire('seeked');
    expect(socket.emit).toHaveBeenCalledWith('room:seek', { position: 0 });
    sync.destroy();
  });

  it('correção a cada 500 ms: rate 1,05, seek, e volta a 1 dentro de 0,25 s', async () => {
    const sync = await start(true, 100);
    welcome({ playing: true, position: 100 });
    expect(player.seek).not.toHaveBeenCalled();
    // no próximo tick a sala está em 100,5
    player.time = 99.5; // 1 s atrasado
    await vi.advanceTimersByTimeAsync(500);
    expect(player.setRate).toHaveBeenLastCalledWith(1.05);
    expect(get(sync.state).drift).toBeCloseTo(-1, 3);
    player.time = 100.9; // sala em 101,0: 0,1 s adiantado
    await vi.advanceTimersByTimeAsync(500);
    expect(player.setRate).toHaveBeenLastCalledWith(1);
    const calls = player.setRate.mock.calls.length;
    player.time = 101.5; // sala em 101,5: sem erro e taxa já 1 → não repete
    await vi.advanceTimersByTimeAsync(500);
    expect(player.setRate.mock.calls.length).toBe(calls);
    player.time = 102 - 3; // 3 s atrasado (sala em 102,0)
    await vi.advanceTimersByTimeAsync(500);
    expect(player.seek).toHaveBeenCalledTimes(1);
    expect(player.seek.mock.calls[0]![0]).toBeCloseTo(102, 3);
    expect(sentEvents(socket, 'room:seek')).toHaveLength(0);
    player.time = 102.5 + 1; // 1 s adiantado
    await vi.advanceTimersByTimeAsync(500);
    expect(player.setRate).toHaveBeenLastCalledWith(0.95);
    sync.destroy();
  });

  it('quem acabou de entrar não pausa a sala enquanto carrega; depois do primeiro playing, trava avisa', async () => {
    const sync = await start(true, 100);
    welcome({ playing: true, position: 100 });
    player.fire('waiting'); // carga inicial
    expect(sentEvents(socket, 'room:buffering')).toHaveLength(0);
    player.fire('playing');
    expect(sentEvents(socket, 'room:ready')).toHaveLength(0);
    player.fire('waiting');
    expect(sentEvents(socket, 'room:buffering')).toHaveLength(1);
    welcome({ playing: true, position: 100 }); // reconectou: carrega de novo sem pausar ninguém
    player.fire('playing');
    player.fire('waiting');
    expect(sentEvents(socket, 'room:buffering')).toHaveLength(2);
    sync.destroy();
  });

  it('waiting avisa buffering uma vez; playing avisa ready; sem correção enquanto trava', async () => {
    const sync = await start(true, 100);
    welcome({ playing: true, position: 100 });
    player.fire('playing'); // sem travamento antes: nada
    expect(sentEvents(socket, 'room:ready')).toHaveLength(0);
    player.fire('waiting');
    player.fire('waiting');
    expect(sentEvents(socket, 'room:buffering')).toHaveLength(1);
    player.time = 0;
    await vi.advanceTimersByTimeAsync(1000);
    expect(player.seek).not.toHaveBeenCalled();
    player.fire('playing');
    expect(sentEvents(socket, 'room:ready')).toHaveLength(1);
    sync.destroy();
  });

  it('chat, membros e me', async () => {
    const sync = await start();
    welcome({});
    expect(get(sync.members)).toEqual(members);
    expect(get(sync.me)).toEqual(members[1]);
    expect(get(sync.chat)).toHaveLength(2);
    socket.fromServer('room:members', { members: [members[0]] });
    expect(get(sync.me)).toBeNull();
    for (let i = 3; i < 120; i++) socket.fromServer('room:chat', msg(i));
    const chat = get(sync.chat);
    expect(chat).toHaveLength(100);
    expect(chat[99]?.id).toBe('m119');
    sync.destroy();
  });

  it('sendChat faz trim e ignora vazio; play/pause/seek só emitem', async () => {
    const sync = await start();
    sync.sendChat('   ');
    sync.sendChat('  oi  ');
    expect(sentEvents(socket, 'room:chat')).toEqual([['room:chat', { text: 'oi' }]]);
    sync.play();
    sync.pause();
    sync.seek(-5);
    expect(socket.emit).toHaveBeenCalledWith('room:play', {});
    expect(socket.emit).toHaveBeenCalledWith('room:pause', {});
    expect(socket.emit).toHaveBeenCalledWith('room:seek', { position: 0 });
    expect(player.play).not.toHaveBeenCalled();
    sync.destroy();
  });

  it.each([
    ['closed', 'A sala foi encerrada'],
    ['video_deleted', 'O vídeo da sala foi apagado'],
    ['empty', 'A sala ficou vazia'],
  ])('room:closed (%s) vira erro e pausa o player sem eco', async (reason, message) => {
    const sync = await start(true, 5);
    welcome({ playing: true, position: 5 });
    socket.fromServer('room:closed', { reason });
    expect(get(sync.error)).toEqual({ code: 'ROOM_CLOSED', message });
    expect(player.pause).toHaveBeenCalled();
    expect(sentEvents(socket, 'room:pause')).toHaveLength(0);
    sync.destroy();
  });

  it('room:error vai para error e carga inválida é ignorada', async () => {
    const sync = await start();
    socket.fromServer('room:error', { code: 'RATE_LIMIT', message: 'devagar' });
    expect(get(sync.error)).toEqual({ code: 'RATE_LIMIT', message: 'devagar' });
    const before = get(sync.state);
    socket.fromServer('room:state', { playing: 'sim' });
    socket.fromServer('room:chat', null);
    expect(get(sync.state)).toEqual(before);
    expect(get(sync.chat)).toHaveLength(0);
    sync.destroy();
  });

  it('autoplay bloqueado vira erro AUTOPLAY_BLOCKED sem quebrar', async () => {
    const sync = await start();
    player.play.mockImplementationOnce(() => Promise.reject(new DOMException('bloqueado', 'NotAllowedError')));
    welcome({ playing: true, position: 0 });
    await vi.advanceTimersByTimeAsync(0);
    expect(get(sync.error)?.code).toBe('AUTOPLAY_BLOCKED');
    expect(get(sync.error)?.message).toMatch(/reprodução automática/);
    sync.destroy();
  });

  it('reconexão refaz join e pings', async () => {
    const sync = await start();
    socket.connected = false;
    socket.fromServer('disconnect');
    socket.connected = true;
    socket.fromServer('connect');
    expect(sentEvents(socket, 'room:join')).toHaveLength(2);
    await vi.advanceTimersByTimeAsync(1000);
    expect(sentEvents(socket, 'time:ping')).toHaveLength(10);
    sync.destroy();
  });

  it('quem travou continua tocando quando a sala pausa esperando por ele e avisa ready', async () => {
    const sync = await start(true, 100);
    welcome({ playing: true, position: 100 });
    player.fire('playing'); // já carregou: daqui em diante trava é trava
    player.fire('waiting');
    expect(sentEvents(socket, 'room:buffering')).toHaveLength(1);
    player.time = 105;
    socket.fromServer('room:state', state({ playing: false, position: 100, at: serverNow(), waitingFor: ['me'] }));
    expect(player.pause).not.toHaveBeenCalled();
    expect(player.seek).not.toHaveBeenCalled();
    player.fire('playing');
    expect(sentEvents(socket, 'room:ready')).toHaveLength(1);
    // a sala segue pausada sem esperar por mim: agora pausa
    socket.fromServer('room:state', state({ playing: false, position: 100, at: serverNow() }));
    expect(player.pause).toHaveBeenCalled();
    sync.destroy();
  });

  it('só NotAllowedError vira AUTOPLAY_BLOCKED', async () => {
    const sync = await start();
    player.play.mockImplementationOnce(() => Promise.reject(new DOMException('interrompido', 'AbortError')));
    welcome({ playing: true, position: 0 });
    await vi.advanceTimersByTimeAsync(0);
    expect(get(sync.error)).toBeNull();
    player.paused = true;
    player.play.mockImplementationOnce(() => Promise.reject(new Error('outro')));
    socket.fromServer('room:state', state({ playing: true, position: 0, at: serverNow() }));
    await vi.advanceTimersByTimeAsync(0);
    expect(get(sync.error)).toBeNull();
    sync.destroy();
  });

  it('seeked tardio de um salto da própria lib não vira room:seek; o do usuário vira', async () => {
    const sync = await start(true, 0);
    player.asyncSeek = true;
    welcome({ playing: true, position: 100 });
    expect(player.seek).toHaveBeenCalledTimes(1);
    player.fire('waiting'); // sem correção enquanto a sala anda
    await vi.advanceTimersByTimeAsync(2000);
    player.fire('seeked'); // chega com a sala 2 s adiante
    expect(sentEvents(socket, 'room:seek')).toHaveLength(0);
    player.time = 300;
    player.fire('seeked');
    expect(socket.emit).toHaveBeenCalledWith('room:seek', { position: 300 });
    sync.destroy();
  });

  it('desconectado nada é emitido; ao conectar o room:join sai primeiro', async () => {
    const sync = await start();
    socket.fromServer('room:state', state({ playing: true, position: 10, at: serverNow() }));
    socket.connected = false;
    socket.fromServer('disconnect');
    socket.emit.mockClear();
    player.paused = true;
    player.fire('pause');
    sync.sendChat('oi');
    expect(socket.emit).not.toHaveBeenCalled();
    socket.connected = true;
    socket.fromServer('connect');
    expect(socket.emit.mock.calls[0]![0]).toBe('room:join');
    sync.destroy();
  });

  it('room:join não leva apelido: o nome é o da conta da sessão', async () => {
    await start();
    const [, payload] = socket.emit.mock.calls.find((c) => c[0] === 'room:join')!;
    expect(payload).not.toHaveProperty('nickname');
  });

  it('recusa do aperto de mão: sem sessão avisa a sessão (401); com troca de senha pendente, 403; outro erro não avisa', async () => {
    const avisos: number[] = [];
    onAuthFailure((status) => avisos.push(status));
    const sync = await start();
    socket.fromServer('connect_error', Object.assign(new Error('Entre com a sua conta'), { data: { code: 'UNAUTHORIZED', status: 401 } }));
    socket.fromServer('connect_error', Object.assign(new Error('Troque a senha antes de continuar'), { data: { code: 'FORBIDDEN', status: 403 } }));
    socket.fromServer('connect_error', Object.assign(new Error('Erro interno'), { data: { code: 'INTERNAL', status: 500 } }));
    socket.fromServer('connect_error', new Error('xhr poll error'));
    expect(avisos).toEqual([401, 403]);
    sync.destroy();
    onAuthFailure(() => {});
  });

  it('o servidor derrubou a conexão (sessão que não vale mais): reconecta para passar pela conferência; queda de rede o socket.io refaz sozinho', async () => {
    const sync = await start();
    socket.fromServer('disconnect', 'transport close');
    expect(socket.connect).not.toHaveBeenCalled();
    socket.fromServer('disconnect', 'io server disconnect');
    expect(socket.connect).toHaveBeenCalledOnce();
    sync.destroy();
  });

  it('AUTOPLAY_BLOCKED some no play/playing e o welcome limpa erros menos ROOM_CLOSED', async () => {
    const sync = await start(true, 0);
    socket.fromServer('room:error', { code: 'AUTOPLAY_BLOCKED', message: 'x' });
    player.fire('play');
    expect(get(sync.error)).toBeNull();
    socket.fromServer('room:error', { code: 'AUTOPLAY_BLOCKED', message: 'x' });
    player.fire('playing');
    expect(get(sync.error)).toBeNull();
    socket.fromServer('room:error', { code: 'RATE_LIMIT', message: 'devagar' });
    welcome({});
    expect(get(sync.error)).toBeNull();
    socket.fromServer('room:closed', { reason: 'closed' });
    welcome({});
    expect(get(sync.error)?.code).toBe('ROOM_CLOSED');
    sync.destroy();
  });

  it('travado, não pausa com estado de espera de outro que chegou antes do nosso; ready reaplica o estado', async () => {
    const sync = await start(true);
    welcome({ playing: true, position: 0 });
    player.fire('playing'); // já carregou: daqui em diante trava é trava
    player.fire('waiting');
    socket.fromServer('room:state', state({ at: serverNow(), position: 0, waitingFor: ['other'] }));
    expect(player.pause).not.toHaveBeenCalled();
    player.fire('playing');
    expect(sentEvents(socket, 'room:ready')).toHaveLength(1);
    expect(player.pause).toHaveBeenCalledTimes(1); // sala segue pausada esperando o outro
    expect(sentEvents(socket, 'room:pause')).toHaveLength(0);
    sync.destroy();
  });

  it('evento de mídia velho (o player já mudou de novo) não vira room:play nem room:pause', async () => {
    const sync = await start(true);
    welcome({ playing: true, position: 0 });
    player.paused = true; // pausado pela lib; o evento pause chega depois de um novo estado tocando
    player.paused = false;
    player.fire('pause');
    expect(sentEvents(socket, 'room:pause')).toHaveLength(0);
    socket.fromServer('room:state', state({ at: serverNow(), position: 0 }));
    player.paused = true;
    player.fire('play');
    expect(sentEvents(socket, 'room:play')).toHaveLength(0);
    sync.destroy();
  });

  it('destroy limpa timers e ouvintes e desconecta o socket', async () => {
    const sync = await start();
    sync.destroy();
    expect(socket.disconnect).toHaveBeenCalledTimes(1);
    expect(socket.listeners()).toBe(0);
    expect(player.count()).toBe(0);
    expect(vi.getTimerCount()).toBe(0);
    const n = socket.emit.mock.calls.length;
    await vi.advanceTimersByTimeAsync(60_000);
    expect(socket.emit.mock.calls.length).toBe(n);
  });
});

describe('controles travados pelo dono', () => {
  const owned: Member[] = [
    { id: 'other', nickname: 'Bia', buffering: false, owner: true },
    { id: 'me', nickname: 'Ana', buffering: false, owner: false },
  ];
  const enter = (list: Member[], controlsOpen: boolean) =>
    socket.fromServer('room:welcome', { room, members: list, history: [], state: state({ at: serverNow(), position: 10, controlsOpen }), suggestions: [] });

  it('quem não é dono: play, pausa e salto voltam ao estado da sala, nada sai e aparece FORBIDDEN', async () => {
    const sync = await start();
    enter(owned, false);
    player.paused = false;
    player.fire('play');
    expect(sentEvents(socket, 'room:play')).toHaveLength(0);
    expect(player.paused).toBe(true);
    expect(get(sync.error)?.code).toBe('FORBIDDEN');
    player.time = 60;
    player.fire('seeked');
    expect(sentEvents(socket, 'room:seek')).toHaveLength(0);
    expect(player.time).toBe(10);
    sync.play();
    sync.seek(30);
    expect(sentEvents(socket, 'room:play')).toHaveLength(0);
    expect(sentEvents(socket, 'room:seek')).toHaveLength(0);
    // o dono liberou: o aviso some e o gesto volta a valer
    socket.fromServer('room:state', state({ at: serverNow(), position: 10, controlsOpen: true }));
    expect(get(sync.error)).toBeNull();
    player.paused = false;
    player.fire('play');
    expect(sentEvents(socket, 'room:play')).toHaveLength(1);
    sync.destroy();
  });

  it('sem o dono na sala, a trava não vale; o dono controla e manda room:controls', async () => {
    const sync = await start();
    enter([{ id: 'me', nickname: 'Ana', buffering: false, owner: false }], false);
    player.paused = false;
    player.fire('play');
    expect(sentEvents(socket, 'room:play')).toHaveLength(1);
    sync.destroy();

    const dono = await start();
    enter([{ id: 'me', nickname: 'Ana', buffering: false, owner: true }, { id: 'other', nickname: 'Bia', buffering: false, owner: false }], false);
    player.paused = false;
    player.fire('play');
    expect(sentEvents(socket, 'room:play')).toHaveLength(1);
    dono.setControls(true);
    expect(socket.emit).toHaveBeenCalledWith('room:controls', { open: true });
    dono.destroy();
  });

  it('a chave de dono vai no room:join', async () => {
    socket = fakeSocket();
    player = fakePlayer();
    const sync = createRoomSync({ socket: socket as unknown as Socket, roomId: 'r1', nickname: 'Ana', player, ownerKey: 'k123' });
    expect(socket.emit).toHaveBeenCalledWith('room:join', { roomId: 'r1', ownerKey: 'k123' });
    sync.destroy();
  });
});

describe('sala que continua', () => {
  const owned: Member[] = [
    { id: 'other', nickname: 'Bia', buffering: false, owner: true },
    { id: 'me', nickname: 'Ana', buffering: false, owner: false },
  ];
  const sug = { playableId: 7, titleName: 'Duna', episodeLabel: null, posterUrl: null };
  const enter = (list: Member[], st: Partial<RoomState>, suggestions: unknown[] = []) =>
    socket.fromServer('room:welcome', { room, members: list, history: [], suggestions, state: state({ at: serverNow(), ...st }) });

  it('a pausa do fim não vira room:pause, nem com os controles travados; o fim manda room:ended uma vez', async () => {
    const sync = await start(true, 99.9);
    enter(owned, { playing: true, position: 99.9, controlsOpen: false });
    player.ended = true;
    player.paused = true;
    player.fire('pause');
    player.fire('ended');
    expect(sentEvents(socket, 'room:pause')).toHaveLength(0);
    expect(get(sync.error)).toBeNull();
    expect(sentEvents(socket, 'room:ended')).toEqual([['room:ended', {}]]);
    socket.fromServer('room:state', state({ at: serverNow(), position: 100, finished: true, controlsOpen: false }));
    player.fire('ended');
    expect(sentEvents(socket, 'room:ended')).toHaveLength(1);
    sync.destroy();
  });

  it('com a sala no fim, o recomeço do navegador não vira room:play nem room:seek, e ninguém vê FORBIDDEN', async () => {
    const sync = await start(false, 100);
    enter(owned, { position: 100, finished: true, controlsOpen: false });
    // play num vídeo terminado: o navegador volta ao 0:00 e toca
    player.ended = false;
    player.time = 0;
    player.fire('seeked');
    player.paused = false;
    player.fire('play');
    expect(sentEvents(socket, 'room:play')).toHaveLength(0);
    expect(sentEvents(socket, 'room:seek')).toHaveLength(0);
    expect(get(sync.error)).toBeNull();
    expect(player.paused).toBe(true);
    expect(player.time).toBe(100);
    sync.destroy();
  });

  it('quem controla recua a barra no fim: room:seek normal', async () => {
    const sync = await start(false, 100);
    enter(members, { position: 100, finished: true });
    player.time = 80;
    player.fire('seeked');
    expect(sentEvents(socket, 'room:seek')).toEqual([['room:seek', { position: 80 }]]);
    sync.destroy();
  });

  it('troca: room:switched atualiza a sala, zera as sugestões e avisa room:ready no canplay do vídeo novo', async () => {
    const sync = await start(true, 40);
    enter(members, { playing: true, position: 40 }, [{ ...sug, nickname: 'Bia' }]);
    expect(get(sync.room)?.playableId).toBe(1);
    expect(get(sync.suggestions)).toHaveLength(1);
    socket.fromServer('room:error', { code: 'VIDEO_NOT_FOUND', message: 'Vídeo não encontrado' });
    socket.fromServer('room:switched', { room: { ...room, playableId: 2, titleName: 'Duna' } });
    expect(get(sync.room)).toMatchObject({ playableId: 2, titleName: 'Duna' });
    expect(get(sync.suggestions)).toEqual([]);
    expect(get(sync.error)).toBeNull();
    // a troca de fonte dispara eventos do player antes do estado novo chegar: nenhum vai ao servidor
    player.paused = true;
    player.fire('pause');
    player.fire('waiting');
    player.time = 0;
    player.fire('seeked');
    player.fire('ended');
    socket.fromServer('room:state', state({ at: serverNow(), position: 0, waitingFor: ['other', 'me'] }));
    for (const evt of ['room:pause', 'room:buffering', 'room:seek', 'room:ended', 'room:ready']) expect(sentEvents(socket, evt)).toHaveLength(0);
    player.fire('canplay');
    player.fire('canplay');
    expect(sentEvents(socket, 'room:ready')).toHaveLength(1);
    socket.fromServer('room:state', state({ at: serverNow(), playing: true, position: 0 }));
    expect(player.paused).toBe(false);
    sync.destroy();
  });

  it('troca para o mesmo vídeo: room:ready na hora, sem esperar canplay', async () => {
    const sync = await start(false, 100);
    enter(members, { position: 100, finished: true });
    socket.fromServer('room:switched', { room });
    expect(sentEvents(socket, 'room:ready')).toHaveLength(1);
    sync.destroy();
  });

  it('troca: room:switched zera o fim e a contagem antes de qualquer room:state', async () => {
    const sync = await start(false, 100);
    enter(members, { position: 100, finished: true, upNext: { playableId: 2, label: 'T1:E2', at: serverNow() + 10_000 } });
    expect(get(sync.state)).toMatchObject({ finished: true, upNext: { playableId: 2 } });
    socket.fromServer('room:switched', { room: { ...room, playableId: 2 } });
    expect(get(sync.state)).toMatchObject({ finished: false, upNext: null });
    sync.destroy();
  });

  it('sugestão: o cartão do chat entra na lista aberta sem repetir', async () => {
    const sync = await start();
    enter(members, {});
    socket.fromServer('room:chat', { ...msg(3), text: 'sugeriu Duna', suggestion: sug });
    socket.fromServer('room:chat', { ...msg(4), nickname: 'Caio', text: 'sugeriu Duna', suggestion: sug });
    expect(get(sync.suggestions)).toEqual([{ ...sug, nickname: 'Caio' }]);
    expect(get(sync.chat)).toHaveLength(2);
    sync.destroy();
  });

  it('switchTo e cancelUpNext pedem o controle; suggest não', async () => {
    const sync = await start();
    enter(owned, { controlsOpen: false });
    sync.switchTo(5);
    sync.cancelUpNext();
    expect(sentEvents(socket, 'room:switch')).toHaveLength(0);
    expect(sentEvents(socket, 'room:upnext-cancel')).toHaveLength(0);
    expect(get(sync.error)?.code).toBe('FORBIDDEN');
    sync.suggest(5);
    expect(sentEvents(socket, 'room:suggest')).toEqual([['room:suggest', { playableId: 5 }]]);
    socket.fromServer('room:state', state({ at: serverNow(), controlsOpen: true }));
    sync.switchTo(5);
    sync.cancelUpNext();
    expect(sentEvents(socket, 'room:switch')).toEqual([['room:switch', { playableId: 5 }]]);
    expect(sentEvents(socket, 'room:upnext-cancel')).toEqual([['room:upnext-cancel', {}]]);
    sync.destroy();
  });
});
