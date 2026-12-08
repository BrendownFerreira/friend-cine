// Stand-in local da biblioteca de sincronia da Sala (mesma assinatura): sem rede, só o próprio player.
// Senha: a sala "sala-trancada" (senha 2468, em mocks/room-passwords) recusa como a API — sem senha
// PASSWORD_REQUIRED, senha diferente PASSWORD_WRONG; o dono (ownerKey) entra sem senha.
import { writable, type Readable } from 'svelte/store';
import type { Socket } from 'socket.io-client';
import type { ChatMessage, Member, RoomState } from '@friend-cine/shared';
import { mockRoomPasswords } from '../../mocks/room-passwords';

export interface PlayerAdapter {
  getTime(): number;
  isPaused(): boolean;
  play(): void | Promise<void>;
  pause(): void;
  seek(t: number): void;
  setRate(r: number): void;
  on(event: 'play' | 'pause' | 'seeked' | 'waiting' | 'playing', cb: () => void): () => void;
}

export type SyncState = RoomState & { offsetMs: number; drift: number };
export type SyncError = { code: string; message: string };

export interface RoomSync {
  state: Readable<SyncState>;
  members: Readable<Member[]>;
  chat: Readable<ChatMessage[]>;
  me: Readable<Member | null>;
  error: Readable<SyncError | null>;
  play(): void;
  pause(): void;
  seek(t: number): void;
  sendChat(text: string): void;
  setControls(open: boolean): void;
  destroy(): void;
}

export function createRoomSync(opts: { socket: Socket; roomId: string; nickname: string; player: PlayerAdapter; ownerKey?: string; password?: string }): RoomSync {
  const { player, nickname } = opts;
  const required = mockRoomPasswords.get(opts.roomId);
  const refused: SyncError | null =
    required === undefined || opts.ownerKey || opts.password === required
      ? null
      : opts.password
        ? { code: 'PASSWORD_WRONG', message: 'Senha errada' }
        : { code: 'PASSWORD_REQUIRED', message: 'Esta sala tem senha' };
  // no modo simulado quem está na sala é sempre o dono, para o interruptor aparecer
  const self: Member = { id: 'local', nickname, buffering: false, owner: true };
  let controlsOpen = true;
  let waitingFor: string[] = [];
  const snapshot = (): SyncState => ({ playing: !player.isPaused(), position: player.getTime(), at: Date.now(), rate: 1, waitingFor, controlsOpen, finished: false, upNext: null, offsetMs: 0, drift: 0 });
  const state = writable(snapshot());
  const members = writable<Member[]>([self]);
  const chat = writable<ChatMessage[]>([]);
  const error = writable<SyncError | null>(refused);
  const offs = (['play', 'pause', 'seeked'] as const).map((e) => player.on(e, () => state.set(snapshot())));
  // como na biblioteca real, tocar de verdade limpa o aviso de autoplay bloqueado
  offs.push(player.on('playing', () => error.update((e) => (e?.code === 'AUTOPLAY_BLOCKED' ? null : e))));
  return {
    state,
    members,
    chat,
    me: writable(self),
    error,
    // autoplay bloqueado vira erro visível, como na biblioteca real
    play: () =>
      void (async () => player.play())().catch((e: unknown) => {
        if ((e as { name?: string } | null)?.name === 'NotAllowedError') error.set({ code: 'AUTOPLAY_BLOCKED', message: 'O navegador bloqueou a reprodução automática. Clique em play para acompanhar a sala.' });
      }),
    pause: () => player.pause(),
    seek: (t) => player.seek(t),
    // roteiro de testes: "/erro CODIGO mensagem" emite um erro de sala; "/espera Ana" põe Ana travada (sem nome, solta);
    // "/atraso 1.2" simula o desvio em segundos
    setControls: (open) => {
      controlsOpen = open;
      state.update((s) => ({ ...s, controlsOpen }));
    },
    sendChat: (text) => {
      const sim = /^\/erro (\S+) (.+)$/.exec(text);
      if (sim) return error.set({ code: sim[1]!, message: sim[2]! });
      const wait = /^\/espera(?: (.+))?$/.exec(text);
      if (wait) {
        const who = wait[1]?.trim();
        waitingFor = who ? ['sim-espera'] : [];
        members.set(who ? [self, { id: 'sim-espera', nickname: who, buffering: true, owner: false }] : [self]);
        return state.update((s) => ({ ...s, waitingFor }));
      }
      const lag = /^\/atraso (-?[\d.]+)$/.exec(text);
      if (lag) return state.update((s) => ({ ...s, drift: Number(lag[1]) }));
      chat.update((m) => [...m, { id: `${Date.now()}-${m.length}`, memberId: self.id, nickname, text, at: Date.now() }]);
    },
    destroy: () => offs.forEach((off) => off()),
  };
}
