// Stand-in local da biblioteca de sincronia da Sala (mesma assinatura): sem rede, só o próprio player.
// Senha: a sala "sala-trancada" (senha 2468, em mocks/room-passwords) recusa como a API — sem senha
// PASSWORD_REQUIRED, senha diferente PASSWORD_WRONG; o dono (ownerKey) entra sem senha.
import { writable } from 'svelte/store';
import type { Socket } from 'socket.io-client';
import { RoomSuggestionSchema, mergeSuggestion, type ChatMessage, type Member, type OpenSuggestion, type Room, type RoomState } from '@friend-cine/shared';
import { fixtures } from '../../mocks/fixtures';
import { mockNextEpisode, mockRoomVideo } from '../../mocks/room-video';
import { mockRoomPasswords } from '../../mocks/room-passwords';
import { mockRoomStart } from '../../mocks/room-start';
import type { PlayerAdapter, RoomSync, SyncError, SyncState } from '../sync/room-sync';

export type { PlayerAdapter };

const UP_NEXT_MS = 10_000;
// o canplay do vídeo antigo (disparado pelo seek) chega antes de a fonte nova carregar, e no simulado a mídia nem sempre
// muda: a sala volta a tocar por prazo, não por evento
const SWITCH_MS = 1_000;

export function createRoomSync(opts: { socket: Socket; roomId: string; nickname: string; player: PlayerAdapter; ownerKey?: string; password?: string }): RoomSync {
  const { player, nickname } = opts;
  const required = mockRoomPasswords.get(opts.roomId);
  const refused: SyncError | null =
    required === undefined || opts.ownerKey || opts.password === required
      ? null
      : opts.password
        ? { code: 'PASSWORD_WRONG', message: 'Senha errada' }
        : { code: 'PASSWORD_REQUIRED', message: 'Esta sala tem senha' };
  // no modo simulado quem está na sala é o dono, para o interruptor aparecer; "/convidado" alterna
  const self = (owner: boolean): Member => ({ id: 'local', nickname, buffering: false, owner });
  const boss: Member = { id: 'sim-dono', nickname: 'Bia', buffering: false, owner: true };
  let guest = false;
  let waiter: Member | null = null;
  let controlsOpen = true;
  let finished = false;
  let upNext: RoomState['upNext'] = null;
  let upNextTimer: ReturnType<typeof setTimeout> | undefined;
  let switching = false; // vídeo novo carregando: o prazo acima é que põe a sala para tocar
  let switchTimer: ReturnType<typeof setTimeout> | undefined;
  let curRoom: Room | null = fixtures.rooms.find((r) => r.id === opts.roomId) ?? null;
  const snapshot = (): SyncState => ({
    playing: !player.isPaused(),
    position: player.getTime(),
    at: Date.now(),
    rate: 1,
    waitingFor: waiter ? [waiter.id] : [],
    controlsOpen,
    finished,
    upNext,
    offsetMs: 0,
    drift: 0,
  });
  // sala aberta com startAt (tela de assistir): começa dali, pausada; o onready chega com o vídeo montado, como o resumeFrom
  const startAt = mockRoomStart.get(opts.roomId);
  if (startAt !== undefined) {
    player.seek(startAt);
    player.pause();
  }
  const state = writable(snapshot());
  const members = writable<Member[]>([self(true)]);
  const me = writable<Member>(self(true));
  const chat = writable<ChatMessage[]>([]);
  const room = writable<Room | null>(curRoom);
  const suggestions = writable<OpenSuggestion[]>([]);
  const error = writable<SyncError | null>(refused);
  const publish = () => state.set(snapshot());
  const forbid = () => error.set({ code: 'FORBIDDEN', message: 'Só o dono da sala controla o vídeo agora' });
  const publishMembers = () => {
    me.set(self(!guest));
    members.set([...(guest ? [boss] : []), self(!guest), ...(waiter ? [waiter] : [])]);
  };
  const disarm = () => {
    clearTimeout(upNextTimer);
    upNext = null;
  };
  const start = () =>
    void (async () => player.play())().catch((e: unknown) => {
      // autoplay bloqueado vira erro visível, como na biblioteca real
      if ((e as { name?: string } | null)?.name === 'NotAllowedError') error.set({ code: 'AUTOPLAY_BLOCKED', message: 'O navegador bloqueou a reprodução automática. Clique em play para acompanhar a sala.' });
    });
  const say = (nick: string, memberId: string, text: string, suggestion?: ChatMessage['suggestion']) =>
    chat.update((m) => [...m, { id: `${Date.now()}-${m.length}`, memberId, nickname: nick, text, at: Date.now(), ...(suggestion && { suggestion }) }]);
  // mesmas regras e mensagens do servidor (rooms/socket.ts)
  const lookup = (playableId: number) => {
    const v = mockRoomVideo(playableId);
    if (!v) error.set({ code: 'VIDEO_NOT_FOUND', message: 'Vídeo não encontrado' });
    else if (!v.ready) error.set({ code: 'VIDEO_NOT_READY', message: 'Este vídeo ainda não tem uma versão pronta' });
    else return v;
    return null;
  };
  const endSwitch = () => {
    clearTimeout(switchTimer);
    if (!switching) return;
    switching = false;
    start();
  };
  const switchTo = (playableId: number) => {
    const v = lookup(playableId);
    if (!v || !curRoom) return;
    disarm();
    finished = false;
    curRoom = { ...curRoom, playableId, titleName: v.titleName, episodeLabel: v.episodeLabel, posterUrl: v.posterUrl };
    room.set(curRoom);
    suggestions.set([]);
    error.set(null);
    switching = true;
    clearTimeout(switchTimer);
    switchTimer = setTimeout(endSwitch, SWITCH_MS);
    player.pause();
    player.seek(0);
    publish();
  };
  const suggest = (playableId: number, nick: string, memberId: string) => {
    const v = lookup(playableId);
    if (!v) return;
    const s = RoomSuggestionSchema.parse(v);
    suggestions.update((l) => mergeSuggestion(l, { ...s, nickname: nick }));
    say(nick, memberId, `sugeriu ${s.titleName}${s.episodeLabel ? `, ${s.episodeLabel}` : ''}`, s);
  };
  const finish = () => {
    if (finished) return; // "/fim" repetido não arma outra contagem
    clearTimeout(switchTimer);
    switching = false;
    finished = true;
    if (!player.isPaused()) player.pause();
    const next = curRoom && mockNextEpisode(curRoom.playableId);
    const id = next?.ready ? next.playableId : null;
    if (next && id) {
      upNext = { playableId: id, label: next.label, at: Date.now() + UP_NEXT_MS };
      upNextTimer = setTimeout(() => switchTo(id), UP_NEXT_MS);
    }
    publish();
  };
  const offs = (['play', 'pause', 'seeked'] as const).map((e) => player.on(e, publish));
  // como na biblioteca real, tocar de verdade limpa o aviso de autoplay bloqueado
  offs.push(player.on('playing', () => error.update((e) => (e?.code === 'AUTOPLAY_BLOCKED' ? null : e))));
  offs.push(
    player.on('ended', () => {
      if (!switching && !finished) finish();
    }),
  );
  return {
    state,
    members,
    chat,
    me,
    room,
    suggestions,
    error,
    play: start,
    pause: () => player.pause(),
    seek: (t) => {
      if (guest) return forbid();
      // recuar a barra desfaz o fim, como no servidor
      finished = false;
      disarm();
      player.seek(t);
    },
    switchTo: (playableId) => (guest ? forbid() : switchTo(playableId)), // o timer da contagem chama o switchTo de dentro: é o servidor
    suggest: (playableId) => suggest(playableId, nickname, 'local'),
    cancelUpNext: () => {
      if (guest) return forbid();
      disarm();
      publish();
    },
    // roteiro de testes: "/erro CODIGO mensagem" emite um erro de sala; "/espera Ana" põe Ana travada (sem nome, solta);
    // "/atraso 1.2" simula o desvio em segundos; "/sugestao 2 Caio" faz outra pessoa sugerir (apelido padrão Bia);
    // "/fim" acaba o vídeo; "/convidado" alterna você entre dono e convidado sem o controle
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
        waiter = who ? { id: 'sim-espera', nickname: who, buffering: true, owner: false } : null;
        publishMembers();
        return state.update((s) => ({ ...s, waitingFor: waiter ? [waiter.id] : [] }));
      }
      const lag = /^\/atraso (-?[\d.]+)$/.exec(text);
      if (lag) return state.update((s) => ({ ...s, drift: Number(lag[1]) }));
      const sug = /^\/sugestao (\d+)(?: (.+))?$/.exec(text);
      if (sug) return suggest(Number(sug[1]), sug[2]?.trim() || 'Bia', 'sim-sugestao');
      if (text === '/fim') return finish();
      if (text === '/convidado') {
        guest = !guest;
        controlsOpen = !guest;
        publishMembers();
        return publish();
      }
      say(nickname, 'local', text);
    },
    destroy: () => {
      clearTimeout(upNextTimer);
      clearTimeout(switchTimer);
      offs.forEach((off) => off());
    },
  };
}
