import { randomBytes, timingSafeEqual } from 'node:crypto';
import { canControl, mergeSuggestion, roomPosition, type ChatMessage, type CreatedRoom, type Member, type OpenSuggestion, type Room, type RoomClock, type RoomState, type RoomSuggestion } from '@friend-cine/shared';
import type { RoomVideo } from './video.js';

export const WAIT_TIMEOUT_MS = 15_000;
/** Membro que trava muito não segura a sala: STALL_LIMIT pausas em STALL_WINDOW_MS, ou uma espera estourada, e por SOLO_MS as travas dele não pausam ninguém. */
export const STALL_LIMIT = 3;
export const STALL_WINDOW_MS = 120_000;
export const SOLO_MS = 180_000;
export const EMPTY_GRACE_MS = 60_000;
export const UPNEXT_MS = 10_000;
/** O aviso de fim só vale a até esta folga da duração (relógios e players não batem ao segundo). */
export const ENDED_SLACK_S = 10;
const CHAT_KEEP = 100;
const CHAT_WELCOME = 20;
const CHAT_LIMIT = 5;
const CHAT_WINDOW_MS = 10_000;
export const PASSWORD_MAX_FAILS = 5;
export const PASSWORD_LOCK_MS = 5 * 60_000;

/** Comparação em tempo constante; chave ausente nunca confere. */
function sameKey(given: string | undefined, key: string): boolean {
  if (!given) return false;
  const a = Buffer.from(given);
  const b = Buffer.from(key);
  return a.length === b.length && timingSafeEqual(a, b);
}

export type CloseReason = 'closed' | 'video_deleted' | 'empty';
export type ActionError = 'INVALID' | 'RATE_LIMIT' | 'FORBIDDEN';

/** Saída do registro: o socket liga isto ao namespace; nos testes unitários basta um espião. */
export interface RoomSink {
  toRoom(roomId: string, event: string, payload: unknown): void;
  kick(memberId: string): void;
}

export interface Timers {
  set(fn: () => void, ms: number): unknown;
  clear(handle: unknown): void;
}

const realTimers: Timers = {
  set: (fn, ms) => setTimeout(fn, ms).unref(),
  clear: (h) => clearTimeout(h as NodeJS.Timeout),
};

export interface RoomRegistryOptions {
  now?: () => number;
  timers?: Timers;
}

export type RoomInfo = Pick<Room, 'name' | 'playableId' | 'titleName' | 'episodeLabel' | 'posterUrl'>;

interface MemberRec extends Member {
  chatAt: number[];
  /** quando as últimas travas deste membro pausaram a sala (janela de STALL_WINDOW_MS) */
  stallAt: number[];
  /** até quando a sala não para por ele: travou demais ou estourou a espera, segue sozinho e alcança depois */
  soloUntil: number;
}

type UpNext = NonNullable<RoomState['upNext']>;

interface RoomRec {
  info: RoomInfo & { id: string; createdAt: string };
  members: Map<string, MemberRec>;
  clock: RoomClock;
  /** a pausa veio da espera coletiva: quando todos ficarem prontos, volta a tocar */
  autoResume: boolean;
  waiting: Map<string, unknown>;
  chat: ChatMessage[];
  grace: unknown;
  /** segredo de quem criou a sala; só ele o recebe, e quem entra com ele vira dono */
  ownerKey: string;
  /** escolha do dono: todos controlam (padrão) ou só ele */
  controlsOpen: boolean;
  /** o vídeo acabou e a sala espera a próxima escolha */
  finished: boolean;
  /** contagem para o próximo episódio; `timer` e `video` nunca saem do servidor */
  upNext: (UpNext & { timer: unknown; video: RoomVideo }) | null;
  suggestions: OpenSuggestion[];
  /** duração do vídeo em segundos, quando a fonte original a tem */
  duration: number | null;
  /** fora de `info` para o `view()` nunca levar a senha */
  password: string | null;
  /** erros de senha por endereço de origem; `until` > 0 é a espera em curso */
  fails: Map<string, { count: number; until: number }>;
}

export interface Welcome {
  room: Room;
  members: Member[];
  history: ChatMessage[];
  state: RoomState;
  suggestions: OpenSuggestion[];
}

export interface JoinOptions {
  ownerKey?: string;
  password?: string;
  address: string;
}

export type JoinRefusal =
  | { code: 'ROOM_NOT_FOUND' | 'PASSWORD_REQUIRED' | 'PASSWORD_WRONG' }
  | { code: 'PASSWORD_LOCKED'; retryMs: number };

export class RoomRegistry {
  private readonly rooms = new Map<string, RoomRec>();
  private readonly memberRoom = new Map<string, string>();
  private sink: RoomSink = { toRoom: () => undefined, kick: () => undefined };
  private readonly timers: Timers;
  readonly now: () => number;
  private chatSeq = 0;

  constructor(opts: RoomRegistryOptions = {}) {
    this.now = opts.now ?? Date.now;
    this.timers = opts.timers ?? realTimers;
  }

  setSink(sink: RoomSink): void {
    this.sink = sink;
  }

  create(info: RoomInfo, password?: string, duration: number | null = null, startAt = 0): CreatedRoom {
    const id = randomBytes(4).toString('hex');
    const now = this.now();
    const rec: RoomRec = {
      info: { ...info, id, createdAt: new Date(now).toISOString() },
      members: new Map(),
      clock: { playing: false, position: duration === null ? startAt : Math.min(startAt, duration), at: now, rate: 1 },
      autoResume: false,
      waiting: new Map(),
      chat: [],
      grace: null,
      ownerKey: randomBytes(16).toString('hex'),
      controlsOpen: true,
      finished: false,
      upNext: null,
      suggestions: [],
      duration,
      password: password || null,
      fails: new Map(),
    };
    this.rooms.set(id, rec);
    this.startGrace(id, rec);
    return { ...this.view(rec), ownerKey: rec.ownerKey };
  }

  list(): Room[] {
    return [...this.rooms.values()].map((r) => this.view(r));
  }

  get(id: string): Room | undefined {
    const rec = this.rooms.get(id);
    return rec && this.view(rec);
  }

  roomOf(memberId: string): string | undefined {
    return this.memberRoom.get(memberId);
  }

  join(roomId: string, memberId: string, nickname: string, opts: JoinOptions): Welcome | JoinRefusal {
    const rec = this.rooms.get(roomId);
    if (!rec) return { code: 'ROOM_NOT_FOUND' };
    const { ownerKey } = opts;
    const refusal = sameKey(ownerKey, rec.ownerKey) ? null : this.checkPassword(rec, opts);
    if (refusal) return refusal;
    // entrar de novo não zera o limite do chat
    const prevRoom = this.memberRoom.get(memberId);
    const chatAt = (prevRoom === undefined ? undefined : this.rooms.get(prevRoom)?.members.get(memberId)?.chatAt) ?? [];
    this.leave(memberId);
    this.clearTimer(rec.grace);
    rec.grace = null;
    rec.members.set(memberId, { id: memberId, nickname, buffering: false, owner: sameKey(ownerKey, rec.ownerKey), chatAt, stallAt: [], soloUntil: 0 });
    this.memberRoom.set(memberId, roomId);
    this.emitMembers(rec);
    return {
      room: this.view(rec),
      members: this.members(rec),
      history: rec.chat.slice(-CHAT_WELCOME),
      state: this.state(rec),
      suggestions: rec.suggestions,
    };
  }

  leave(memberId: string): void {
    const roomId = this.memberRoom.get(memberId);
    const rec = roomId === undefined ? undefined : this.rooms.get(roomId);
    this.memberRoom.delete(memberId);
    if (!rec || !roomId || !rec.members.delete(memberId)) return;
    const wasWaiting = this.dropWait(rec, memberId);
    this.emitMembers(rec);
    if (wasWaiting) this.afterWaitChange(rec);
    if (rec.members.size === 0) this.startGrace(roomId, rec);
  }

  play(memberId: string): true | ActionError {
    return this.act(memberId, (rec) => {
      if (!this.allowed(rec, memberId)) return 'FORBIDDEN';
      if (rec.finished) return;
      for (const id of [...rec.waiting.keys()]) this.dropWait(rec, id);
      rec.autoResume = false;
      this.setClock(rec, true);
      this.emitState(rec);
    });
  }

  pause(memberId: string): true | ActionError {
    return this.act(memberId, (rec) => {
      if (!this.allowed(rec, memberId)) return 'FORBIDDEN';
      rec.autoResume = false;
      this.setClock(rec, false);
      this.emitState(rec);
    });
  }

  seek(memberId: string, position: number): true | ActionError {
    return this.act(memberId, (rec) => {
      if (!this.allowed(rec, memberId)) return 'FORBIDDEN';
      rec.clock = { ...rec.clock, position, at: this.now() };
      rec.finished = false;
      this.disarmUpNext(rec);
      this.emitState(rec);
    });
  }

  /** Só o dono libera ou trava os controles dos outros. */
  setControls(memberId: string, open: boolean): true | ActionError {
    return this.act(memberId, (rec) => {
      if (!rec.members.get(memberId)!.owner) return 'FORBIDDEN';
      rec.controlsOpen = open;
      this.emitState(rec);
    });
  }

  /**
   * Encerrar: com a chave do dono, sempre. Sem ela, só sala aberta sem o dono dentro (a sala não fica presa);
   * sala com senha nunca, senão quem não passou pela senha a encerraria.
   */
  canClose(roomId: string, ownerKey?: string): boolean {
    const rec = this.rooms.get(roomId);
    if (!rec) return true;
    if (sameKey(ownerKey, rec.ownerKey)) return true;
    return rec.password === null && ![...rec.members.values()].some((m) => m.owner);
  }

  buffering(memberId: string): true | ActionError {
    return this.act(memberId, (rec) => {
      const member = rec.members.get(memberId)!;
      member.buffering = true;
      const now = this.now();
      if ((rec.clock.playing || rec.autoResume) && !rec.waiting.has(memberId) && now >= member.soloUntil) {
        member.stallAt = [...member.stallAt.filter((t) => now - t < STALL_WINDOW_MS), now];
        // a trava que estoura a cota ainda pausa a sala; as seguintes, por SOLO_MS, não
        if (member.stallAt.length >= STALL_LIMIT) member.soloUntil = now + SOLO_MS;
        if (rec.clock.playing) {
          this.setClock(rec, false);
          rec.autoResume = true;
        }
        const roomId = rec.info.id;
        rec.waiting.set(
          memberId,
          this.timers.set(() => this.waitTimedOut(roomId, memberId), WAIT_TIMEOUT_MS),
        );
        this.emitState(rec);
      }
      this.emitMembers(rec);
    });
  }

  ready(memberId: string): true | ActionError {
    return this.act(memberId, (rec) => {
      rec.members.get(memberId)!.buffering = false;
      const wasWaiting = this.dropWait(rec, memberId);
      this.emitMembers(rec);
      if (wasWaiting) this.afterWaitChange(rec);
    });
  }

  chat(memberId: string, text: string): true | ActionError {
    return this.act(memberId, (rec) => {
      const trimmed = text.trim();
      if (!trimmed) return 'INVALID';
      return this.post(rec, memberId, trimmed);
    });
  }

  /** Confere o controle sem agir: o socket chama antes de ir ao banco buscar o vídeo. */
  controls(memberId: string): true | ActionError {
    return this.act(memberId, (rec) => (this.allowed(rec, memberId) ? undefined : 'FORBIDDEN'));
  }

  /** Quem controla troca o vídeo da sala: todos esperam carregar e recomeçam juntos do 0:00. */
  switchTo(memberId: string, video: RoomVideo): true | ActionError {
    return this.act(memberId, (rec) => {
      if (!this.allowed(rec, memberId)) return 'FORBIDDEN';
      this.applySwitch(rec, video);
    });
  }

  /** Qualquer membro sugere: vira cartão no chat (com o limite dele) e fica na lista aberta da sala. */
  suggest(memberId: string, video: RoomVideo): true | ActionError {
    return this.act(memberId, (rec) => {
      const { playableId, titleName, episodeLabel, posterUrl } = video;
      const suggestion: RoomSuggestion = { playableId, titleName, episodeLabel, posterUrl };
      const refused = this.post(rec, memberId, `sugeriu ${titleName}${episodeLabel ? `, ${episodeLabel}` : ''}`, suggestion);
      if (refused) return refused;
      rec.suggestions = mergeSuggestion(rec.suggestions, { ...suggestion, nickname: rec.members.get(memberId)!.nickname });
    });
  }

  /** Primeiro aviso aceito marca o fim; `forPlayableId` é o vídeo que o socket leu antes do banco. */
  ended(memberId: string, forPlayableId: number, upNext: { label: string; video: RoomVideo } | null): true | ActionError {
    return this.act(memberId, (rec) => {
      const now = this.now();
      if (rec.finished || rec.info.playableId !== forPlayableId) return;
      const position = roomPosition(rec.clock, now);
      // sem duração gravada o piso é fixo e só quem controla avisa: um aviso atrasado do vídeo antigo não marca o fim do novo
      if (rec.duration === null ? !this.allowed(rec, memberId) || position < ENDED_SLACK_S : position < rec.duration - ENDED_SLACK_S) return;
      rec.finished = true;
      rec.autoResume = false;
      for (const id of [...rec.waiting.keys()]) this.dropWait(rec, id);
      rec.clock = { playing: false, position: rec.duration ?? roomPosition(rec.clock, now), at: now, rate: 1 };
      if (upNext) {
        const entry = { playableId: upNext.video.playableId, label: upNext.label, at: now + UPNEXT_MS, video: upNext.video, timer: null as unknown };
        entry.timer = this.timers.set(() => {
          if (this.rooms.get(rec.info.id) === rec && rec.upNext === entry) this.applySwitch(rec, entry.video);
        }, UPNEXT_MS);
        rec.upNext = entry;
      }
      this.emitState(rec);
    });
  }

  /** Quem controla desiste da contagem; a sala continua no fim. */
  cancelUpNext(memberId: string): true | ActionError {
    return this.act(memberId, (rec) => {
      if (!this.allowed(rec, memberId)) return 'FORBIDDEN';
      this.disarmUpNext(rec);
      this.emitState(rec);
    });
  }

  close(id: string, reason: CloseReason): boolean {
    const rec = this.rooms.get(id);
    if (!rec) return false;
    this.rooms.delete(id);
    this.clearTimer(rec.grace);
    for (const h of rec.waiting.values()) this.clearTimer(h);
    this.disarmUpNext(rec);
    this.sink.toRoom(id, 'room:closed', { reason });
    for (const memberId of rec.members.keys()) {
      this.memberRoom.delete(memberId);
      this.sink.kick(memberId);
    }
    return true;
  }

  closeByPlayable(playableId: number): number {
    const ids = [...this.rooms].filter(([, r]) => r.info.playableId === playableId).map(([id]) => id);
    for (const id of ids) this.close(id, 'video_deleted');
    // o vídeo apagado era o próximo: a sala fica no fim, sem contagem
    for (const rec of this.rooms.values()) {
      if (rec.upNext?.playableId !== playableId) continue;
      this.disarmUpNext(rec);
      this.emitState(rec);
    }
    return ids.length;
  }

  /** Limpa todos os timers (onClose do app); não notifica ninguém. */
  dispose(): void {
    for (const rec of this.rooms.values()) {
      this.clearTimer(rec.grace);
      for (const h of rec.waiting.values()) this.clearTimer(h);
      this.disarmUpNext(rec);
    }
    this.rooms.clear();
    this.memberRoom.clear();
  }

  /** Confere a senha de quem não é dono; senha ausente não conta como erro. Sala aberta: null. */
  private checkPassword(rec: RoomRec, { password, address }: JoinOptions): JoinRefusal | null {
    if (rec.password === null) return null;
    const now = this.now();
    // shortcut: uma entrada por endereço até a sala fechar; limpar por idade se surgirem salas longas com muitos visitantes
    const entry = rec.fails.get(address);
    if (entry && entry.until > now) return { code: 'PASSWORD_LOCKED', retryMs: entry.until - now };
    if (entry && entry.until) rec.fails.delete(address);
    if (password === undefined) return { code: 'PASSWORD_REQUIRED' };
    if (sameKey(password, rec.password)) {
      rec.fails.delete(address);
      return null;
    }
    const count = (rec.fails.get(address)?.count ?? 0) + 1;
    if (count < PASSWORD_MAX_FAILS) {
      rec.fails.set(address, { count, until: 0 });
      return { code: 'PASSWORD_WRONG' };
    }
    rec.fails.set(address, { count: 0, until: now + PASSWORD_LOCK_MS });
    return { code: 'PASSWORD_LOCKED', retryMs: PASSWORD_LOCK_MS };
  }

  private allowed(rec: RoomRec, memberId: string): boolean {
    return canControl({ controlsOpen: rec.controlsOpen }, [...rec.members.values()], memberId);
  }

  private act(memberId: string, fn: (rec: RoomRec) => ActionError | void): true | ActionError {
    const rec = this.rooms.get(this.memberRoom.get(memberId) ?? '');
    if (!rec || !rec.members.has(memberId)) return 'INVALID';
    return fn(rec) ?? true;
  }

  /** Mensagem do chat sob o limite de 5 em 10 s, que vale também para sugestões. */
  private post(rec: RoomRec, memberId: string, text: string, suggestion?: RoomSuggestion): ActionError | void {
    const member = rec.members.get(memberId)!;
    const now = this.now();
    member.chatAt = member.chatAt.filter((t) => now - t < CHAT_WINDOW_MS);
    if (member.chatAt.length >= CHAT_LIMIT) return 'RATE_LIMIT';
    member.chatAt.push(now);
    const msg: ChatMessage = {
      id: `${rec.info.id}-${++this.chatSeq}`,
      memberId,
      nickname: member.nickname,
      text,
      at: now,
      ...(suggestion && { suggestion }),
    };
    rec.chat.push(msg);
    if (rec.chat.length > CHAT_KEEP) rec.chat.shift();
    this.sink.toRoom(rec.info.id, 'room:chat', msg);
  }

  /** A troca em si, sem conferir o controle (a contagem do próximo episódio também a usa). */
  private applySwitch(rec: RoomRec, video: RoomVideo): void {
    const { playableId, titleName, episodeLabel, posterUrl } = video;
    Object.assign(rec.info, { playableId, titleName, episodeLabel, posterUrl });
    rec.duration = video.duration;
    rec.finished = false;
    this.disarmUpNext(rec);
    rec.suggestions = [];
    for (const id of [...rec.waiting.keys()]) this.dropWait(rec, id);
    rec.clock = { playing: false, position: 0, at: this.now(), rate: 1 };
    const roomId = rec.info.id;
    for (const member of rec.members.values()) {
      member.buffering = true;
      rec.waiting.set(
        member.id,
        this.timers.set(() => this.waitTimedOut(roomId, member.id), WAIT_TIMEOUT_MS),
      );
    }
    rec.autoResume = rec.waiting.size > 0;
    this.sink.toRoom(roomId, 'room:switched', { room: this.view(rec) });
    this.emitMembers(rec);
    this.emitState(rec);
  }

  private disarmUpNext(rec: RoomRec): void {
    if (rec.upNext) this.clearTimer(rec.upNext.timer);
    rec.upNext = null;
  }

  private view(rec: RoomRec): Room {
    const { info } = rec;
    return { ...info, memberCount: rec.members.size, hasPassword: rec.password !== null };
  }

  private members(rec: RoomRec): Member[] {
    return [...rec.members.values()].map(({ id, nickname, buffering, owner }) => ({ id, nickname, buffering, owner }));
  }

  private state(rec: RoomRec): RoomState {
    const { upNext } = rec;
    return {
      ...rec.clock,
      rate: 1,
      waitingFor: [...rec.waiting.keys()],
      controlsOpen: rec.controlsOpen,
      finished: rec.finished,
      upNext: upNext && { playableId: upNext.playableId, label: upNext.label, at: upNext.at },
    };
  }

  private emitState(rec: RoomRec): void {
    this.sink.toRoom(rec.info.id, 'room:state', this.state(rec));
  }

  private emitMembers(rec: RoomRec): void {
    this.sink.toRoom(rec.info.id, 'room:members', { members: this.members(rec) });
  }

  /** Congela a posição no instante atual e liga/desliga a reprodução. */
  private setClock(rec: RoomRec, playing: boolean): void {
    const now = this.now();
    rec.clock = { playing, position: roomPosition(rec.clock, now), at: now, rate: 1 };
  }

  private dropWait(rec: RoomRec, memberId: string): boolean {
    const handle = rec.waiting.get(memberId);
    if (handle === undefined) return false;
    this.clearTimer(handle);
    rec.waiting.delete(memberId);
    return true;
  }

  /** Espera esvaziou por causa de saída/ready/timeout: retoma se a pausa foi da espera e avisa a sala. */
  private afterWaitChange(rec: RoomRec): void {
    if (rec.waiting.size === 0 && rec.autoResume) {
      rec.autoResume = false;
      this.setClock(rec, true);
    }
    this.emitState(rec);
  }

  private waitTimedOut(roomId: string, memberId: string): void {
    const rec = this.rooms.get(roomId);
    if (!rec || !rec.waiting.delete(memberId)) return;
    const member = rec.members.get(memberId);
    if (member) member.soloUntil = this.now() + SOLO_MS;
    this.afterWaitChange(rec);
  }

  private startGrace(roomId: string, rec: RoomRec): void {
    this.clearTimer(rec.grace);
    rec.grace = this.timers.set(() => this.close(roomId, 'empty'), EMPTY_GRACE_MS);
  }

  private clearTimer(handle: unknown): void {
    if (handle !== null && handle !== undefined) this.timers.clear(handle);
  }
}
