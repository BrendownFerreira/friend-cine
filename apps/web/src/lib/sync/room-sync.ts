import { writable, type Readable } from 'svelte/store';
import type { Socket } from 'socket.io-client';
import { reportAuthFailure } from '../api';
import {
  RoomServerEvents,
  canControl,
  decideCorrection,
  estimateClockOffset,
  mergeSuggestion,
  roomPosition,
  type ChatMessage,
  type ClockSample,
  type Member,
  type OpenSuggestion,
  type Room,
  type RoomState,
} from '@friend-cine/shared';

export interface PlayerAdapter {
  getTime(): number;
  isPaused(): boolean;
  isEnded(): boolean;
  play(): void | Promise<void>;
  pause(): void;
  seek(t: number): void;
  setRate(r: number): void;
  on(event: 'play' | 'pause' | 'seeked' | 'waiting' | 'playing' | 'ended' | 'canplay', cb: () => void): () => void;
}

export type SyncState = RoomState & { offsetMs: number; drift: number };
export type SyncError = { code: string; message: string };

export interface RoomSync {
  state: Readable<SyncState>;
  members: Readable<Member[]>;
  chat: Readable<ChatMessage[]>;
  me: Readable<Member | null>;
  room: Readable<Room | null>;
  suggestions: Readable<OpenSuggestion[]>;
  error: Readable<SyncError | null>;
  play(): void;
  pause(): void;
  seek(t: number): void;
  sendChat(text: string): void;
  /** só o dono: libera (true) ou trava (false) os controles para os outros */
  setControls(open: boolean): void;
  /** troca o vídeo da sala (quem controla) */
  switchTo(playableId: number): void;
  /** qualquer membro sugere um vídeo no chat */
  suggest(playableId: number): void;
  /** cancela a contagem para o próximo episódio (quem controla) */
  cancelUpNext(): void;
  /** Desconecta o socket recebido: depois de createRoomSync ele passa a ser da sync. */
  destroy(): void;
}

const PING_COUNT = 5;
const PING_SPACING_MS = 200;
const PING_BATCH_MS = 30_000;
const CORRECTION_MS = 500;
const CHAT_LIMIT = 100;
const CLOSED_MESSAGES = {
  closed: 'A sala foi encerrada',
  video_deleted: 'O vídeo da sala foi apagado',
  empty: 'A sala ficou vazia',
} as const;

type ServerEvent = keyof typeof RoomServerEvents;
type Payload<E extends ServerEvent> = ReturnType<(typeof RoomServerEvents)[E]['parse']>;

/** `nickname` só serve ao simulado (o "você" da lista); a versão real não o manda: o servidor nomeia o membro pela conta da sessão. */
export function createRoomSync(opts: { socket: Socket; roomId: string; nickname: string; player: PlayerAdapter; ownerKey?: string; password?: string }): RoomSync {
  const { socket, roomId, player, ownerKey, password } = opts;
  let cur: SyncState = { playing: false, position: 0, at: 0, rate: 1, waitingFor: [], controlsOpen: true, finished: false, upNext: null, offsetMs: 0, drift: 0 };
  let memberList: Member[] = [];
  const state = writable(cur);
  const members = writable<Member[]>([]);
  const chat = writable<ChatMessage[]>([]);
  const me = writable<Member | null>(null);
  const room = writable<Room | null>(null);
  const suggestions = writable<OpenSuggestion[]>([]);
  const error = writable<SyncError | null>(null);

  let closed = false; // encerrada ou destruída: nada mais é emitido nem aplicado
  let pendingSeek: number | null = null; // destino do último salto da própria lib, para ignorar o seeked dele
  let currentError: SyncError | null = null;
  let stalled = false; // o player travou (waiting) e já avisou o servidor
  let arriving = true; // acabou de entrar (ou reconectar): a carga inicial não é trava da sala, ninguém para por ela
  let curRoom: Room | null = null;
  let switching = false; // vídeo novo carregando: os eventos do player são da troca de fonte, não do usuário
  let endedSent = false; // room:ended já saiu para este fim
  let playerRate = 1;
  let samples: ClockSample[] = [];
  let pingTimers: ReturnType<typeof setTimeout>[] = [];

  const setState = (patch: Partial<SyncState>) => state.set((cur = { ...cur, ...patch }));
  const fail = (code: string, message: string) => error.set((currentError = { code, message }));
  const clearError = (keep?: string) => {
    if (currentError && currentError.code !== keep) error.set((currentError = null));
  };
  const clearAutoplayError = () => {
    if (currentError?.code === 'AUTOPLAY_BLOCKED') clearError();
  };
  const seekTo = (t: number) => {
    pendingSeek = t;
    player.seek(t);
  };
  const roomPos = () => roomPosition(cur, Date.now() + cur.offsetMs);
  const send = (evt: string, payload: object = {}) => {
    // desconectado, o socket.io guardaria o emit e o despacharia antes do room:join da reconexão
    if (!closed && socket.connected) socket.emit(evt, payload);
  };
  const setRate = (r: number) => {
    if (r === playerRate) return;
    playerRate = r;
    player.setRate(r);
  };

  function startPings() {
    pingTimers.forEach(clearTimeout);
    samples = [];
    pingTimers = Array.from({ length: PING_COUNT }, (_, i) => setTimeout(() => send('time:ping', { sentAt: Date.now() }), i * PING_SPACING_MS));
  }

  function join() {
    send('room:join', { roomId, ...(ownerKey && { ownerKey }), ...(password && { password }) });
    startPings();
  }

  function apply() {
    if (closed) return;
    if (cur.playing) {
      const target = roomPos();
      if (Math.abs(player.getTime() - target) > 2) seekTo(target);
      if (player.isPaused()) {
        // o navegador pode recusar play sem gesto do usuário
        void (async () => player.play())().catch((e: unknown) => {
          if ((e as { name?: string } | null)?.name === 'NotAllowedError') fail('AUTOPLAY_BLOCKED', 'O navegador bloqueou a reprodução automática. Clique em play para acompanhar a sala.');
        });
      }
    } else {
      if (switching) return; // o player ainda mostra o vídeo antigo
      // quem travou precisa continuar carregando para disparar `playing` e avisar room:ready;
      // `stalled` cobre o estado que chega antes do servidor registrar a nossa trava
      if (stalled || (socket.id !== undefined && cur.waitingFor.includes(socket.id))) return;
      if (!player.isPaused()) {
        player.pause();
        playerRate = 1;
        player.setRate(1);
      }
      if (Math.abs(player.getTime() - cur.position) > 0.25) seekTo(cur.position);
    }
  }

  function correct() {
    if (closed || !cur.playing || player.isPaused() || stalled) return;
    const err = player.getTime() - roomPos();
    if (err !== cur.drift) setState({ drift: err });
    const c = decideCorrection(err);
    if (c.action === 'none') setRate(1);
    else if (c.action === 'rate') setRate(c.rate);
    else {
      setRate(1);
      seekTo(roomPos());
    }
  }

  // todo evento do servidor passa pelo schema do shared e nada lança dentro do handler do socket
  const listeners: [string, (...a: unknown[]) => void][] = [];
  function listen<E extends ServerEvent>(evt: E, fn: (data: Payload<E>) => void) {
    const handler = (raw: unknown) => {
      const parsed = RoomServerEvents[evt].safeParse(raw);
      if (!parsed.success) return;
      try {
        fn(parsed.data as Payload<E>);
      } catch {
        fail('INTERNAL', 'Erro ao processar a sincronia da sala');
      }
    };
    socket.on(evt as string, handler);
    listeners.push([evt, handler]);
  }
  const listenRaw = (evt: string, handler: (arg?: unknown) => void) => {
    socket.on(evt, handler);
    listeners.push([evt, handler]);
  };

  const setMembers = (list: Member[]) => {
    memberList = list;
    members.set(list);
    me.set(list.find((m) => m.id === socket.id) ?? null);
    if (currentError?.code === 'FORBIDDEN' && allowed()) clearError();
  };

  // controles travados pelo dono: o gesto local volta ao estado da sala em vez de ir ao servidor
  const allowed = () => canControl(cur, memberList, socket.id ?? null);
  const FORBIDDEN = 'Só o dono da sala controla o vídeo agora';
  function refuse() {
    if (cur.playing && Math.abs(player.getTime() - roomPos()) >= 0.5) seekTo(roomPos());
    apply();
    fail('FORBIDDEN', FORBIDDEN);
  }

  listen('room:welcome', (d) => {
    curRoom = d.room;
    room.set(d.room);
    suggestions.set(d.suggestions);
    switching = false;
    endedSent = false;
    arriving = true;
    setMembers(d.members);
    chat.set(d.history.slice(-CHAT_LIMIT));
    clearError('ROOM_CLOSED');
    setState({ ...d.state, drift: 0 });
    apply();
  });
  listen('room:switched', (d) => {
    const sameVideo = curRoom?.playableId === d.room.playableId;
    curRoom = d.room;
    room.set(d.room);
    suggestions.set([]);
    if (currentError?.code === 'VIDEO_NOT_FOUND' || currentError?.code === 'VIDEO_NOT_READY') clearError();
    stalled = false;
    pendingSeek = null;
    endedSent = false;
    switching = !sameVideo;
    setState({ finished: false, upNext: null });
    if (sameVideo) send('room:ready');
  });
  listen('room:state', (s) => {
    if (s.playing) switching = false;
    if (!s.finished) endedSent = false;
    setState({ ...s, ...(s.playing ? {} : { drift: 0 }) });
    if (currentError?.code === 'FORBIDDEN' && allowed()) clearError();
    apply();
  });
  listen('room:members', (d) => setMembers(d.members));
  listen('room:chat', (m) => {
    chat.update((l) => [...l, m].slice(-CHAT_LIMIT));
    const sg = m.suggestion;
    if (sg) suggestions.update((l) => mergeSuggestion(l, { ...sg, nickname: m.nickname }));
  });
  listen('time:pong', (p) => {
    samples.push({ sentAt: p.sentAt, serverAt: p.serverAt, receivedAt: Date.now() });
    setState({ offsetMs: estimateClockOffset(samples) });
  });
  listen('room:error', (e) => fail(e.code, e.message));
  listen('room:closed', (c) => {
    closed = true;
    fail('ROOM_CLOSED', CLOSED_MESSAGES[c.reason]);
    player.pause();
  });
  listenRaw('connect', join);
  // o aperto de mão recusa sem sessão (401) ou com a troca de senha pendente (403): quem cuida da sessão leva ao login ou à troca
  listenRaw('connect_error', (err) => {
    const code = (err as { data?: { code?: unknown } } | undefined)?.data?.code;
    if (code === 'UNAUTHORIZED') reportAuthFailure(401);
    else if (code === 'FORBIDDEN') reportAuthFailure(403);
  });
  // o servidor derruba a conexão que deixou de valer (sessão encerrada), e o socket.io não volta sozinho depois disso: reconectar
  // faz a conferência da entrada, que recusa com o motivo acima
  listenRaw('disconnect', (reason) => {
    if (reason === 'io server disconnect' && !closed) socket.connect();
  });

  const offPlayer = [
    // sem eco: só reenvia o que diverge do estado da sala
    player.on('play', () => {
      clearAutoplayError();
      if (switching) return;
      // sala no fim: o play é o navegador recomeçando o vídeo; a sala segue parada
      if (cur.finished) return apply();
      // eventos de mídia chegam depois: se o player já mudou de novo, o evento é velho
      if (!cur.playing && !player.isPaused()) {
        if (allowed()) send('room:play');
        else refuse();
      }
    }),
    player.on('pause', () => {
      // o navegador pausa sozinho no fim do vídeo
      if (switching || player.isEnded() || !cur.playing || !player.isPaused()) return;
      if (allowed()) send('room:pause');
      else refuse();
    }),
    player.on('seeked', () => {
      if (switching) return;
      if (pendingSeek !== null && Math.abs(player.getTime() - pendingSeek) < 0.5) {
        pendingSeek = null;
        return;
      }
      // sala no fim: o 0:00 é o navegador recomeçando o vídeo; recuar a barra de verdade segue a regra de sempre
      if (cur.finished && player.getTime() < 0.5) return apply();
      if (Math.abs(player.getTime() - roomPos()) < 0.5) return;
      if (allowed()) send('room:seek', { position: Math.max(0, player.getTime()) });
      else refuse();
    }),
    player.on('waiting', () => {
      if (switching || stalled || arriving) return;
      stalled = true;
      send('room:buffering');
    }),
    player.on('ended', () => {
      if (switching || cur.finished || endedSent) return;
      endedSent = true;
      send('room:ended');
    }),
    // o vídeo novo carregou desde o início: avisa o servidor, que espera todos antes de tocar
    player.on('canplay', () => {
      if (!switching || player.getTime() >= 0.5) return;
      switching = false;
      send('room:ready');
    }),
    player.on('playing', () => {
      clearAutoplayError();
      arriving = false;
      if (!stalled) return;
      stalled = false;
      send('room:ready');
      apply(); // sala pausada à mão não manda estado novo depois do ready
    }),
  ];

  const correctionTimer = setInterval(correct, CORRECTION_MS);
  const pingTimer = setInterval(startPings, PING_BATCH_MS);
  if (socket.connected) join(); // se já conectado, o evento connect inicial já passou

  return {
    state: { subscribe: state.subscribe },
    members: { subscribe: members.subscribe },
    chat: { subscribe: chat.subscribe },
    me: { subscribe: me.subscribe },
    room: { subscribe: room.subscribe },
    suggestions: { subscribe: suggestions.subscribe },
    error: { subscribe: error.subscribe },
    play: () => (allowed() ? send('room:play') : refuse()),
    pause: () => (allowed() ? send('room:pause') : refuse()),
    seek: (t) => (allowed() ? send('room:seek', { position: Math.max(0, t) }) : refuse()),
    setControls: (open) => send('room:controls', { open }),
    switchTo: (playableId) => (allowed() ? send('room:switch', { playableId }) : refuse()),
    suggest: (playableId) => send('room:suggest', { playableId }),
    cancelUpNext: () => (allowed() ? send('room:upnext-cancel') : refuse()),
    sendChat(text) {
      const t = text.trim().slice(0, 500);
      if (t) send('room:chat', { text: t });
    },
    destroy() {
      if (closed && !listeners.length) return;
      closed = true;
      clearInterval(correctionTimer);
      clearInterval(pingTimer);
      pingTimers.forEach(clearTimeout);
      for (const [evt, h] of listeners.splice(0)) socket.off(evt, h);
      offPlayer.forEach((off) => off());
      socket.disconnect();
    },
  };
}
