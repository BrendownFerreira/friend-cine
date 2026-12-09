/* eslint-disable @typescript-eslint/no-explicit-any -- cargas de evento nos testes */
import { roomPosition, type RoomState } from '@friend-cine/shared';
import type { AddressInfo } from 'node:net';
import { io as connect, type Socket } from 'socket.io-client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { attachSocket } from '../src/socket.js';
import { bindRoomSocket } from '../src/rooms/index.js';
import { PASSWORD_LOCK_MS, SOLO_MS, STALL_LIMIT, UPNEXT_MS, WAIT_TIMEOUT_MS } from '../src/rooms/registry.js';
import { loadRoomVideo } from '../src/rooms/video.js';
import { accountSession } from './auth.helpers.js';
import { addEpisode, makeRoomsApp, seedVideo } from './rooms.helpers.js';

interface Client {
  socket: Socket;
  take<T = any>(event: string): Promise<T>;
  /** espera o servidor processar o que este cliente já enviou, menos os handlers que leem o banco (room:switch, room:suggest, room:ended) */
  sync(): Promise<void>;
  seen(event: string): number;
  clear(): void;
}

let ctx: Awaited<ReturnType<typeof makeRoomsApp>>;
let port: number;
const clients: Client[] = [];

async function start(env: Record<string, string> = {}) {
  ctx = await makeRoomsApp(env);
  await ctx.app.ready();
  attachSocket(ctx.app.server, ctx.app);
  bindRoomSocket(ctx.app);
  await ctx.app.listen({ port: 0, host: '127.0.0.1' });
  port = (ctx.app.server.address() as AddressInfo).port;
}
// os clientes vêm de 127.0.0.1, então o cf-connecting-ip dos testes de senha vale
beforeEach(() => start({ TRUST_CF_CONNECTING_IP: 'true' }));
afterEach(async () => {
  for (const c of clients.splice(0)) c.socket.disconnect();
  await ctx.app.close();
});

/** Conecta com a sessão de uma conta nova: `name` é o nome mostrado, o que a sala mostra do membro. */
async function client(name = 'Membro', extraHeaders: Record<string, string> = {}): Promise<Client> {
  const { cookie } = await accountSession(ctx.app, ctx.db, { displayName: name });
  const socket = connect(`http://127.0.0.1:${port}/rooms`, { transports: ['websocket'], reconnection: false, extraHeaders: { ...extraHeaders, cookie } });
  const log: [string, any][] = [];
  const waiters: (() => void)[] = [];
  socket.onAny((e, p) => {
    log.push([e, p]);
    waiters.splice(0).forEach((w) => w());
  });
  const take = async (event: string) => {
    const deadline = Date.now() + 3000;
    for (;;) {
      const i = log.findIndex(([e]) => e === event);
      if (i >= 0) return log.splice(i, 1)[0]![1];
      if (Date.now() > deadline) throw new Error(`timeout esperando ${event}`);
      await new Promise<void>((r) => {
        waiters.push(r);
        setTimeout(r, 50);
      });
    }
  };
  const c: Client = {
    socket, take,
    async sync() {
      socket.emit('time:ping', { sentAt: 0 });
      await take('time:pong');
    },
    seen: (event) => log.filter(([e]) => e === event).length,
    clear: () => void (log.length = 0),
  };
  await new Promise<void>((res, rej) => {
    socket.on('connect', res);
    socket.on('connect_error', rej);
  });
  clients.push(c);
  return c;
}

const makeRoom = async () =>
  (await ctx.app.inject({
    method: 'POST', url: '/api/v1/rooms', headers: ctx.headers,
    payload: { playableId: ctx.moviePlayable, name: 'Sessão' },
  })).json().id as string;

async function joined(n: number) {
  const roomId = await makeRoom();
  const list: Client[] = [];
  for (let i = 0; i < n; i++) {
    const c = await client(`U${i}`);
    c.socket.emit('room:join', { roomId });
    await c.take('room:welcome');
    list.push(c);
  }
  for (const c of list) await c.sync();
  list.forEach((c) => c.clear());
  return { roomId, list };
}

const stateOf = (cs: Client[]) => Promise.all(cs.map((c) => c.take<RoomState>('room:state')));

describe('socket da sala', () => {
  it('time:ping responde com a hora do servidor, antes de entrar', async () => {
    const c = await client();
    c.socket.emit('time:ping', { sentAt: 42 });
    expect(await c.take('time:pong')).toEqual({ sentAt: 42, serverAt: ctx.clock.now() });
  });

  it('join em sala inexistente, payload inválido e evento antes do join', async () => {
    const c = await client();
    c.socket.emit('room:join', { roomId: 'nada' });
    expect((await c.take('room:error')).code).toBe('ROOM_NOT_FOUND');
    for (const bad of [{ roomId: '' }, { roomId: 'a', ownerKey: 'x'.repeat(129) }, undefined, 'lixo']) {
      c.socket.emit('room:join', bad);
      expect((await c.take('room:error')).code).toBe('INVALID');
    }
    c.socket.emit('room:seek', { position: -1 });
    expect((await c.take('room:error')).code).toBe('INVALID');
    c.socket.emit('room:play');
    expect((await c.take('room:error')).code).toBe('INVALID');
    c.socket.emit('room:chat', { text: 'oi' });
    expect((await c.take('room:error')).code).toBe('INVALID');
  });

  it('welcome com sala, membros, histórico e estado; os outros recebem room:members', async () => {
    const roomId = await makeRoom();
    const a = await client('Ana');
    a.socket.emit('room:join', { roomId });
    const w = await a.take('room:welcome');
    expect(w.room).toMatchObject({ id: roomId, memberCount: 1 });
    expect(w.members).toEqual([{ id: a.socket.id, nickname: 'Ana', buffering: false, owner: false }]);
    expect(w.history).toEqual([]);
    expect(w.state).toEqual({ playing: false, position: 0, at: ctx.clock.now(), rate: 1, waitingFor: [], controlsOpen: true, finished: false, upNext: null });
    const b = await client('Beto');
    b.socket.emit('room:join', { roomId });
    await b.take('room:welcome');
    const { members } = await a.take('room:members');
    expect(members.map((m: { id: string }) => m.id)).toEqual([a.socket.id, b.socket.id]);
  });

  it('o nome do membro vem da conta, não do pedido', async () => {
    const roomId = await makeRoom();
    const a = await client('Ana');
    a.socket.emit('room:join', { roomId, nickname: 'Outro Nome' });
    expect((await a.take('room:welcome')).members.map((m: any) => m.nickname)).toEqual(['Ana']);
  });

  it('play, seek e pause chegam a todos com a hora do servidor', async () => {
    const { list } = await joined(2);
    const [a, b] = list as [Client, Client];
    a.socket.emit('room:seek', { position: 100 });
    expect(await stateOf(list)).toEqual([expect.objectContaining({ position: 100, playing: false }), expect.objectContaining({ position: 100 })]);
    a.socket.emit('room:play');
    const [s] = await stateOf(list);
    expect(s).toMatchObject({ playing: true, position: 100, at: ctx.clock.now() });
    ctx.clock.advance(5000);
    b.socket.emit('room:pause');
    const [p] = await stateOf(list);
    expect(p).toMatchObject({ playing: false, position: 105, at: ctx.clock.now() });
    expect(roomPosition(p!, ctx.clock.now() + 9000)).toBe(105);
  });

  it('join numa sala inexistente mantém o socket na sala anterior', async () => {
    const { list } = await joined(2);
    const [a, b] = list as [Client, Client];
    a.socket.emit('room:join', { roomId: 'nao-existe' });
    expect((await a.take('room:error')).code).toBe('ROOM_NOT_FOUND');
    b.socket.emit('room:play');
    expect((await a.take<RoomState>('room:state')).playing).toBe(true);
  });

  it('entrar de novo na mesma sala não zera o limite do chat', async () => {
    const { roomId, list } = await joined(1);
    const [a] = list as [Client];
    for (let i = 0; i < 5; i++) a.socket.emit('room:chat', { text: `m${i}` });
    a.socket.emit('room:join', { roomId });
    await a.take('room:welcome');
    a.socket.emit('room:chat', { text: 'seis' });
    expect((await a.take('room:error')).code).toBe('RATE_LIMIT');
  });

  it('chat chega a todos; a 6ª em 10 s dá RATE_LIMIT; depois da janela volta; vazio dá INVALID', async () => {
    const { list } = await joined(2);
    const [a, b] = list as [Client, Client];
    for (let i = 0; i < 5; i++) a.socket.emit('room:chat', { text: `  m${i} ` });
    for (let i = 0; i < 5; i++) {
      const m = await b.take('room:chat');
      expect(m).toMatchObject({ text: `m${i}`, nickname: 'U0', memberId: a.socket.id, at: ctx.clock.now() });
    }
    a.socket.emit('room:chat', { text: 'seis' });
    expect((await a.take('room:error')).code).toBe('RATE_LIMIT');
    await b.sync();
    expect(b.seen('room:chat')).toBe(0);
    a.clear();
    b.socket.emit('room:chat', { text: 'outro membro tem o seu limite' });
    expect((await a.take('room:chat'))).toMatchObject({ nickname: 'U1' });
    await b.sync();
    b.clear();
    ctx.clock.advance(10_000);
    a.socket.emit('room:chat', { text: 'de novo' });
    expect((await b.take('room:chat')).text).toBe('de novo');
    a.socket.emit('room:chat', { text: '   ' });
    expect((await a.take('room:error')).code).toBe('INVALID');
  });

  it('histórico: o welcome leva só as 20 últimas', async () => {
    const { roomId, list } = await joined(1);
    const a = list[0]!;
    for (let i = 0; i < 25; i++) {
      if (i % 5 === 0) {
        await a.sync();
        ctx.clock.advance(10_000);
      }
      a.socket.emit('room:chat', { text: `m${i}` });
    }
    await a.sync();
    const late = await client('Tarde');
    late.socket.emit('room:join', { roomId });
    const { history } = await late.take('room:welcome');
    expect(history.map((m: { text: string }) => m.text)).toEqual(Array.from({ length: 20 }, (_, i) => `m${i + 5}`));
  });

  it('membro que estoura a espera segue sozinho: a trava seguinte dele não pausa a sala', async () => {
    const { list } = await joined(2);
    const [a, b] = list as [Client, Client];
    a.socket.emit('room:play');
    await stateOf(list);
    b.socket.emit('room:buffering');
    expect((await a.take<RoomState>('room:state')).playing).toBe(false);
    ctx.clock.advance(WAIT_TIMEOUT_MS);
    expect((await a.take<RoomState>('room:state')).playing).toBe(true);
    b.socket.emit('room:ready');
    await b.sync();
    a.clear();
    b.socket.emit('room:buffering');
    expect((await a.take('room:members')).members.find((m: { id: string }) => m.id === b.socket.id).buffering).toBe(true);
    expect(a.seen('room:state')).toBe(0);
    // passado o prazo, volta a ser esperado
    b.socket.emit('room:ready');
    await b.sync();
    ctx.clock.advance(SOLO_MS);
    b.socket.emit('room:buffering');
    expect(await a.take<RoomState>('room:state')).toMatchObject({ playing: false, waitingFor: [b.socket.id] });
  });

  it('terceira trava em dois minutos ainda pausa; a quarta não', async () => {
    const { list } = await joined(2);
    const [a, b] = list as [Client, Client];
    a.socket.emit('room:play');
    await stateOf(list);
    for (let i = 0; i < STALL_LIMIT; i++) {
      b.socket.emit('room:buffering');
      expect((await a.take<RoomState>('room:state')).playing).toBe(false);
      b.socket.emit('room:ready');
      expect((await a.take<RoomState>('room:state')).playing).toBe(true);
      ctx.clock.advance(5000);
    }
    await b.sync();
    a.clear();
    b.socket.emit('room:buffering');
    await a.take('room:members');
    expect(a.seen('room:state')).toBe(0);
  });

  it('buffering com a sala tocando pausa e espera; ready de todos retoma', async () => {
    const { list } = await joined(3);
    const [a, b, c] = list as [Client, Client, Client];
    a.socket.emit('room:play');
    await stateOf(list);
    ctx.clock.advance(2000);
    b.socket.emit('room:buffering');
    await b.sync();
    c.socket.emit('room:buffering');
    const [s1] = await stateOf(list);
    expect(s1).toMatchObject({ playing: false, position: 2, waitingFor: [b.socket.id] });
    const [s2] = await stateOf(list);
    expect(s2!.waitingFor).toEqual([b.socket.id, c.socket.id]);
    expect((await a.take('room:members')).members.find((m: { id: string }) => m.id === b.socket.id).buffering).toBe(true);
    ctx.clock.advance(3000);
    b.socket.emit('room:ready');
    expect((await a.take('room:state')).waitingFor).toEqual([c.socket.id]);
    c.socket.emit('room:ready');
    const resumed = await a.take<RoomState>('room:state');
    expect(resumed).toMatchObject({ playing: true, position: 2, waitingFor: [], at: ctx.clock.now() });
  });

  it('timeout de 15 s tira da espera e retoma; saída também; pause manual cancela a retomada; play manual limpa a espera', async () => {
    const { list } = await joined(3);
    const [a, b, c] = list as [Client, Client, Client];
    // timeout
    a.socket.emit('room:play');
    await stateOf(list);
    b.socket.emit('room:buffering');
    await a.take('room:state');
    ctx.clock.advance(14_999);
    expect(ctx.clock.pendingCount()).toBe(1);
    ctx.clock.advance(1);
    expect(await a.take('room:state')).toMatchObject({ playing: true, waitingFor: [] });
    expect(ctx.clock.pendingCount()).toBe(0);
    list.forEach((x) => x.clear());
    ctx.clock.advance(SOLO_MS); // quem estourou a espera volta a ser esperado
    // saída de quem estava travado
    b.socket.emit('room:buffering');
    await a.take('room:state');
    b.socket.disconnect();
    expect(await a.take('room:state')).toMatchObject({ playing: true, waitingFor: [] });
    expect(ctx.clock.pendingCount()).toBe(0);
    // pause manual durante a espera: não retoma sozinho
    c.socket.emit('room:buffering');
    await a.take('room:state');
    a.socket.emit('room:pause');
    await a.take('room:state');
    c.socket.emit('room:ready');
    const afterReady = await a.take<RoomState>('room:state');
    expect(afterReady).toMatchObject({ playing: false, waitingFor: [] });
    await a.sync();
    expect(a.seen('room:state')).toBe(0);
    // play manual durante a espera limpa tudo
    a.socket.emit('room:play');
    await a.take('room:state');
    c.socket.emit('room:buffering');
    await a.take('room:state');
    a.socket.emit('room:play');
    expect(await a.take('room:state')).toMatchObject({ playing: true, waitingFor: [] });
    expect(ctx.clock.pendingCount()).toBe(0);
  });

  it('buffering com a sala pausada só marca o membro', async () => {
    const { list } = await joined(2);
    const [a, b] = list as [Client, Client];
    b.socket.emit('room:buffering');
    const { members } = await a.take('room:members');
    expect(members[1].buffering).toBe(true);
    await a.sync();
    expect(a.seen('room:state')).toBe(0);
    expect(ctx.clock.pendingCount()).toBe(0);
  });

  it('entrar em outra sala sai da anterior', async () => {
    const { list } = await joined(2);
    const [a, b] = list as [Client, Client];
    const other = await makeRoom();
    b.socket.emit('room:join', { roomId: other });
    await b.take('room:welcome');
    expect((await a.take('room:members')).members).toHaveLength(1);
    a.socket.emit('room:play');
    await a.take('room:state');
    await b.sync();
    expect(b.seen('room:state')).toBe(0);
  });

  it('sala vazia some após a carência; entrar cancela a carência', async () => {
    const { roomId, list } = await joined(1);
    list[0]!.socket.disconnect();
    await vi_waitFor(() => ctx.app.rooms.get(roomId)?.memberCount === 0);
    ctx.clock.advance(59_999);
    expect(ctx.app.rooms.get(roomId)).toBeDefined();
    const back = await client('Volta');
    back.socket.emit('room:join', { roomId });
    await back.take('room:welcome');
    ctx.clock.advance(120_000);
    expect(ctx.app.rooms.get(roomId)).toBeDefined();
    back.socket.disconnect();
    await vi_waitFor(() => ctx.app.rooms.get(roomId)?.memberCount === 0);
    ctx.clock.advance(60_000);
    expect(ctx.app.rooms.get(roomId)).toBeUndefined();
    expect(ctx.clock.pendingCount()).toBe(0);
  });

  it('sala recém-criada e nunca usada também some depois da carência', async () => {
    const roomId = await makeRoom();
    ctx.clock.advance(60_000);
    expect(ctx.app.rooms.get(roomId)).toBeUndefined();
  });

  it('closeRoom manda room:closed "closed" e desconecta', async () => {
    const { roomId, list } = await joined(2);
    const r = await ctx.app.inject({ method: 'DELETE', url: `/api/v1/rooms/${roomId}`, headers: ctx.headers });
    expect(r.json()).toEqual({ ok: true });
    for (const c of list) {
      expect(await c.take('room:closed')).toEqual({ reason: 'closed' });
      await vi_waitFor(() => !c.socket.connected);
    }
    expect(ctx.clock.pendingCount()).toBe(0);
  });

  it('closeByPlayable manda room:closed "video_deleted" só das salas do vídeo', async () => {
    const { list } = await joined(1);
    const otherRoom = (await ctx.app.inject({
      method: 'POST', url: '/api/v1/rooms', headers: ctx.headers,
      payload: { playableId: ctx.episodePlayable, name: 'Outra' },
    })).json().id as string;
    expect(ctx.app.rooms.closeByPlayable(ctx.moviePlayable)).toBe(1);
    expect(await list[0]!.take('room:closed')).toEqual({ reason: 'video_deleted' });
    expect(ctx.app.rooms.get(otherRoom)).toBeDefined();
  });
});

async function vi_waitFor(cond: () => boolean) {
  const deadline = Date.now() + 3000;
  while (!cond()) {
    if (Date.now() > deadline) throw new Error('condição não atendida');
    await new Promise((r) => setTimeout(r, 10));
  }
}

describe('dono da sala', () => {
  const create = async () =>
    (await ctx.app.inject({
      method: 'POST', url: '/api/v1/rooms', headers: ctx.headers,
      payload: { playableId: ctx.moviePlayable, name: 'Sessão' },
    })).json() as { id: string; ownerKey: string };

  async function enter(roomId: string, name: string, ownerKey?: string) {
    const c = await client(name);
    c.socket.emit('room:join', { roomId, ...(ownerKey && { ownerKey }) });
    const w = await c.take('room:welcome');
    return { c, w };
  }

  it('quem entra com a chave é o dono; chave errada ou ausente, não', async () => {
    const { id, ownerKey } = await create();
    expect(ownerKey).toMatch(/^[0-9a-f]{32}$/);
    const dono = await enter(id, 'Ana', ownerKey);
    expect(dono.w.members).toEqual([expect.objectContaining({ nickname: 'Ana', owner: true })]);
    const outro = await enter(id, 'Beto', 'chave-errada');
    expect(outro.w.members.find((m: { nickname: string }) => m.nickname === 'Beto').owner).toBe(false);
    const sem = await enter(id, 'Caio');
    expect(sem.w.members.filter((m: { owner: boolean }) => m.owner)).toHaveLength(1);
  });

  it('a chave não aparece na listagem, no detalhe nem na Atividade', async () => {
    const { id, ownerKey } = await create();
    const bodies = [
      (await ctx.app.inject({ url: '/api/v1/rooms', headers: ctx.headers })).body,
      (await ctx.app.inject({ url: `/api/v1/rooms/${id}`, headers: ctx.headers })).body,
      JSON.stringify(await ctx.db.activity.findMany()),
    ];
    expect(bodies[0]).toContain(id); // a leitura respondeu de fato
    for (const b of bodies) expect(b).not.toContain(ownerKey);
  });

  it('controles travados: só o dono dá play, pausa e muda a posição; os outros recebem FORBIDDEN', async () => {
    const { id, ownerKey } = await create();
    const { c: dono } = await enter(id, 'Ana', ownerKey);
    const { c: beto } = await enter(id, 'Beto');
    await dono.sync();
    dono.clear();
    beto.clear();
    beto.socket.emit('room:controls', { open: false });
    expect((await beto.take('room:error')).code).toBe('FORBIDDEN');
    dono.socket.emit('room:controls', { open: false });
    expect(await beto.take('room:state')).toMatchObject({ controlsOpen: false });
    for (const [ev, payload] of [['room:play', undefined], ['room:pause', undefined], ['room:seek', { position: 30 }]] as const) {
      beto.socket.emit(ev, payload);
      expect((await beto.take('room:error')).code).toBe('FORBIDDEN');
    }
    dono.socket.emit('room:seek', { position: 30 });
    expect(await beto.take('room:state')).toMatchObject({ position: 30 });
    dono.socket.emit('room:controls', { open: true });
    await beto.take('room:state');
    beto.socket.emit('room:play');
    expect(await beto.take('room:state')).toMatchObject({ playing: true });
  });

  it('sem o dono na sala, todos controlam mesmo com a trava; ao voltar, a trava vale de novo', async () => {
    const { id, ownerKey } = await create();
    const { c: dono } = await enter(id, 'Ana', ownerKey);
    const { c: beto } = await enter(id, 'Beto');
    dono.socket.emit('room:controls', { open: false });
    await beto.take('room:state');
    dono.socket.disconnect();
    await beto.take('room:members');
    beto.clear();
    beto.socket.emit('room:play');
    expect(await beto.take('room:state')).toMatchObject({ playing: true, controlsOpen: false });
    const { w } = await enter(id, 'Ana', ownerKey);
    expect(w.state.controlsOpen).toBe(false);
    await beto.sync();
    beto.clear();
    beto.socket.emit('room:pause');
    expect((await beto.take('room:error')).code).toBe('FORBIDDEN');
  });

  it('encerrar: com o dono na sala, só com a chave; sem o dono, qualquer um', async () => {
    const { headers } = await accountSession(ctx.app, ctx.db, { displayName: 'Beto' });
    const { id, ownerKey } = await create();
    const { c: dono } = await enter(id, 'Ana', ownerKey);
    const negado = await ctx.app.inject({ method: 'DELETE', url: `/api/v1/rooms/${id}`, headers });
    expect(negado.statusCode).toBe(403);
    expect(negado.json().error.code).toBe('FORBIDDEN');
    const comChave = await ctx.app.inject({ method: 'DELETE', url: `/api/v1/rooms/${id}`, headers, payload: { ownerKey } });
    expect(comChave.statusCode).toBe(200);
    void dono;

    const outra = await create();
    await enter(outra.id, 'Beto');
    expect((await ctx.app.inject({ method: 'DELETE', url: `/api/v1/rooms/${outra.id}`, headers })).statusCode).toBe(200);
  });
});

describe('sala com senha', () => {
  const create = async (password = '000007') =>
    (await ctx.app.inject({
      method: 'POST', url: '/api/v1/rooms', headers: ctx.headers,
      payload: { playableId: ctx.moviePlayable, name: 'Fechada', password },
    })).json() as { id: string; ownerKey: string };
  const ip = (n: number) => ({ 'cf-connecting-ip': `203.0.113.${n}` });
  const locked = (min: number) => ({ error: { code: 'PASSWORD_LOCKED', message: `Muitas tentativas erradas. Tente de novo em ${min} min.` } });
  const wrong = { error: { code: 'PASSWORD_WRONG', message: 'Senha errada' } };

  /** Tenta entrar e devolve o que veio: o welcome ou o erro. */
  async function attempt(c: Client, roomId: string, password?: string): Promise<{ welcome?: any; error?: any }> {
    c.socket.emit('room:join', { roomId, ...(password !== undefined && { password }) });
    await c.sync();
    return c.seen('room:welcome') ? { welcome: await c.take('room:welcome') } : { error: await c.take('room:error') };
  }
  /** Com o dono dentro, a sala não fecha por estar vazia quando o relógio anda. */
  async function withOwner(password = '000007') {
    const room = await create(password);
    const dono = await client('Ana');
    dono.socket.emit('room:join', { roomId: room.id, ownerKey: room.ownerKey });
    await dono.take('room:welcome');
    return room;
  }

  it('sala com senha: ausente, errada e certa; welcome e erros não trazem a senha', async () => {
    const { id } = await create();
    const c = await client();
    expect(await attempt(c, id)).toEqual({ error: { code: 'PASSWORD_REQUIRED', message: 'Esta sala tem senha' } });
    expect(await attempt(c, id, '700000')).toEqual(wrong);
    const { welcome } = await attempt(c, id, '000007');
    expect(welcome.room.hasPassword).toBe(true);
    expect(JSON.stringify(welcome)).not.toContain('"000007"');
    expect(JSON.stringify(welcome)).not.toContain('password');
  });

  it('dono entra sem senha', async () => {
    const { id, ownerKey } = await create();
    const c = await client('Ana');
    c.socket.emit('room:join', { roomId: id, ownerKey });
    expect((await c.take('room:welcome')).members[0].owner).toBe(true);
  });

  it('quem não entrou não age na sala com senha', async () => {
    const { id } = await create();
    const membro = await client();
    expect((await attempt(membro, id, '000007')).welcome).toBeDefined();
    membro.clear();
    const intruso = await client();
    expect((await attempt(intruso, id)).error.code).toBe('PASSWORD_REQUIRED');
    intruso.socket.emit('room:chat', { text: 'oi' });
    expect((await intruso.take('room:error')).code).toBe('INVALID');
    intruso.socket.emit('room:play');
    expect((await intruso.take('room:error')).code).toBe('INVALID');
    await membro.sync();
    expect(membro.seen('room:chat')).toBe(0);
    expect(membro.seen('room:state')).toBe(0);
  });

  it('sala com senha, dono fora: DELETE sem chave → 403 FORBIDDEN e a sala continua; com a chave → 200', async () => {
    const { headers } = await accountSession(ctx.app, ctx.db, { displayName: 'Beto' });
    const { id, ownerKey } = await create();
    expect((await attempt(await client(), id, '000007')).welcome).toBeDefined();
    const negado = await ctx.app.inject({ method: 'DELETE', url: `/api/v1/rooms/${id}`, headers });
    expect(negado.statusCode).toBe(403);
    expect(negado.json().error.code).toBe('FORBIDDEN');
    expect((await ctx.app.inject({ method: 'GET', url: `/api/v1/rooms/${id}`, headers })).statusCode).toBe(200);
    const comChave = await ctx.app.inject({ method: 'DELETE', url: `/api/v1/rooms/${id}`, headers, payload: { ownerKey } });
    expect(comChave.statusCode).toBe(200);
  });

  it('limite: 5 erros barram por 5 minutos, até com a senha certa', async () => {
    const { id } = await withOwner();
    const c = await client(undefined, ip(1));
    for (let i = 0; i < 4; i++) expect(await attempt(c, id, '111111')).toEqual(wrong);
    expect(await attempt(c, id, '111111')).toEqual(locked(5));
    expect(await attempt(c, id, '000007')).toEqual(locked(5));
    ctx.clock.advance(PASSWORD_LOCK_MS - 60_000);
    expect(await attempt(c, id, '000007')).toEqual(locked(1));
    ctx.clock.advance(59_999);
    expect(await attempt(c, id, '000007')).toEqual(locked(1));
    ctx.clock.advance(1);
    expect((await attempt(c, id, '000007')).welcome).toBeDefined();
  });

  it('limite é por endereço: outro CF-Connecting-IP entra durante a espera', async () => {
    const { id } = await withOwner();
    const a = await client(undefined, ip(1));
    for (let i = 0; i < 5; i++) await attempt(a, id, '111111');
    expect(await attempt(a, id, '000007')).toEqual(locked(5));
    const b = await client(undefined, ip(2));
    expect((await attempt(b, id, '000007')).welcome).toBeDefined();
    const a2 = await client(undefined, ip(1));
    expect(await attempt(a2, id, '000007')).toEqual(locked(5));
  });

  it('com TRUST_CF_CONNECTING_IP desligado, CF-Connecting-IP diferentes contam como o mesmo endereço', async () => {
    await ctx.app.close();
    await start();
    const { id } = await create();
    const a = await client(undefined, ip(1));
    for (let i = 0; i < 4; i++) expect(await attempt(a, id, '111111')).toEqual(wrong);
    const b = await client(undefined, ip(2));
    expect(await attempt(b, id, '111111')).toEqual(locked(5));
    expect(await attempt(b, id, '000007')).toEqual(locked(5));
  });

  it('o dono não mexe na conta de erros', async () => {
    const { id, ownerKey } = await create();
    const a = await client(undefined, ip(1));
    for (let i = 0; i < 5; i++) await attempt(a, id, '111111');
    expect(await attempt(a, id, '000007')).toEqual(locked(5));
    const dono = await client('Ana', ip(1));
    dono.socket.emit('room:join', { roomId: id, ownerKey });
    expect((await dono.take('room:welcome')).members[0].owner).toBe(true);
    const convidado = await client(undefined, ip(1));
    expect(await attempt(convidado, id, '000007')).toEqual(locked(5));
  });

  it('limite é por sala: erros numa sala não contam na outra', async () => {
    const x = await create();
    const y = await create();
    const c = await client(undefined, ip(1));
    for (let i = 0; i < 5; i++) await attempt(c, x.id, '111111');
    expect(await attempt(c, x.id, '000007')).toEqual(locked(5));
    expect((await attempt(c, y.id, '000007')).welcome).toBeDefined();
  });

  it('senha ausente não conta como erro', async () => {
    const { id } = await create();
    const c = await client(undefined, ip(1));
    for (let i = 0; i < 10; i++) expect((await attempt(c, id)).error.code).toBe('PASSWORD_REQUIRED');
    expect((await attempt(c, id, '000007')).welcome).toBeDefined();
  });

  it('acerto zera a conta do endereço', async () => {
    const { id } = await withOwner();
    const c1 = await client(undefined, ip(1));
    for (let i = 0; i < 4; i++) expect(await attempt(c1, id, '111111')).toEqual(wrong);
    expect((await attempt(c1, id, '000007')).welcome).toBeDefined();
    c1.socket.disconnect();
    const c2 = await client(undefined, ip(1));
    for (let i = 0; i < 4; i++) expect(await attempt(c2, id, '111111')).toEqual(wrong);
  });
});

describe('sala que continua: trocar e sugerir', () => {
  let pronto: number; // T1:E4 da série, pronto, 50 s
  beforeEach(async () => {
    await seedVideo(ctx.db, ctx.moviePlayable, { duration: 100 });
    await seedVideo(ctx.db, ctx.episodePlayable, { duration: 100 });
    pronto = (await addEpisode(ctx.db, ctx.seriesId, 1, 4)).playableId!;
    await seedVideo(ctx.db, pronto, { duration: 50 });
  });

  const create = async (playableId = ctx.moviePlayable, password?: string) =>
    (await ctx.app.inject({
      method: 'POST', url: '/api/v1/rooms', headers: ctx.headers,
      payload: { playableId, name: 'Sessão', ...(password && { password }) },
    })).json() as { id: string; ownerKey: string };

  async function enter(roomId: string, name: string, extra: Record<string, string> = {}) {
    const c = await client(name);
    c.socket.emit('room:join', { roomId, ...extra });
    const w = await c.take('room:welcome');
    await c.sync();
    return { c, w };
  }

  it('quem controla troca: todos esperam carregar e a sala recomeça do 0:00 junta', async () => {
    const { id } = await create();
    const { c: a } = await enter(id, 'Ana');
    const { c: b } = await enter(id, 'Beto');
    a.socket.emit('room:seek', { position: 40 });
    a.socket.emit('room:play');
    await a.sync();
    await b.sync();
    a.clear();
    b.clear();
    a.socket.emit('room:switch', { playableId: pronto });
    const { room } = await b.take('room:switched');
    expect(room).toEqual({
      id, name: 'Sessão', playableId: pronto, titleName: 'Série', episodeLabel: 'T1:E4', posterUrl: null,
      memberCount: 2, createdAt: expect.any(String), hasPassword: false,
    });
    expect(await b.take('room:state')).toMatchObject({ playing: false, position: 0, finished: false, upNext: null, waitingFor: [a.socket.id, b.socket.id] });
    a.socket.emit('room:ready');
    expect(await b.take('room:state')).toMatchObject({ playing: false, waitingFor: [b.socket.id] });
    b.socket.emit('room:ready');
    expect(await b.take('room:state')).toMatchObject({ playing: true, position: 0, waitingFor: [] });
  });

  it('troca: quem não avisa sai da espera em 15 s e a sala toca', async () => {
    const { id } = await create();
    const { c: a } = await enter(id, 'Ana');
    const { c: b } = await enter(id, 'Beto');
    b.clear();
    a.socket.emit('room:switch', { playableId: pronto });
    await b.take('room:state');
    a.socket.emit('room:ready');
    await b.take('room:state');
    ctx.clock.advance(WAIT_TIMEOUT_MS);
    expect(await b.take('room:state')).toMatchObject({ playing: true, position: 0, waitingFor: [] });
  });

  it('controles travados: só o dono troca; quem sugere não precisa do controle', async () => {
    const { id, ownerKey } = await create();
    const { c: dono } = await enter(id, 'Ana', { ownerKey });
    const { c: beto } = await enter(id, 'Beto');
    dono.socket.emit('room:controls', { open: false });
    await beto.take('room:state');
    beto.socket.emit('room:switch', { playableId: pronto });
    expect((await beto.take('room:error')).code).toBe('FORBIDDEN');
    beto.socket.emit('room:suggest', { playableId: pronto });
    expect((await dono.take('room:chat')).suggestion.playableId).toBe(pronto);
    dono.socket.emit('room:switch', { playableId: pronto });
    expect((await beto.take('room:switched')).room.playableId).toBe(pronto);
  });

  it('vídeo inexistente ou sem versão pronta: troca e sugestão recusadas com a mensagem', async () => {
    const semVersao = (await addEpisode(ctx.db, ctx.seriesId, 1, 5)).playableId!;
    const { id } = await create();
    const { c: a } = await enter(id, 'Ana');
    for (const ev of ['room:switch', 'room:suggest'] as const) {
      a.socket.emit(ev, { playableId: 999_999 });
      expect(await a.take('room:error')).toEqual({ code: 'VIDEO_NOT_FOUND', message: 'Vídeo não encontrado' });
      a.socket.emit(ev, { playableId: semVersao });
      expect(await a.take('room:error')).toEqual({ code: 'VIDEO_NOT_READY', message: 'Este vídeo ainda não tem uma versão pronta' });
    }
    expect(a.seen('room:switched')).toBe(0);
    expect(a.seen('room:chat')).toBe(0);
  });

  it('trocar para o mesmo vídeo recomeça do 0:00', async () => {
    const { id } = await create();
    const { c: a } = await enter(id, 'Ana');
    a.socket.emit('room:seek', { position: 40 });
    await a.take('room:state');
    a.socket.emit('room:switch', { playableId: ctx.moviePlayable });
    expect((await a.take('room:switched')).room.playableId).toBe(ctx.moviePlayable);
    expect(await a.take('room:state')).toMatchObject({ playing: false, position: 0, waitingFor: [a.socket.id] });
  });

  it('troca e sugestão não vão para a Atividade nem levam senha ou chave', async () => {
    const { id, ownerKey } = await create(ctx.moviePlayable, '482915');
    const { c: dono } = await enter(id, 'Ana', { ownerKey });
    const before = await ctx.db.activity.count();
    dono.socket.emit('room:suggest', { playableId: pronto });
    await dono.take('room:chat');
    dono.socket.emit('room:switch', { playableId: pronto });
    const switched = await dono.take('room:switched');
    const state = await dono.take('room:state');
    const late = await enter(id, 'Caio', { password: '482915' });
    expect(await ctx.db.activity.count()).toBe(before);
    expect(late.w.suggestions).toEqual([]); // a troca limpa as sugestões
    for (const body of [switched, state, late.w].map((x) => JSON.stringify(x))) {
      expect(body).not.toContain('482915');
      expect(body).not.toContain(ownerKey);
    }
  });

  it('depois da troca, apagar o vídeo novo fecha a sala; o antigo não', async () => {
    const { id } = await create();
    const { c: a } = await enter(id, 'Ana');
    a.socket.emit('room:switch', { playableId: pronto });
    await a.take('room:switched');
    expect(ctx.app.rooms.closeByPlayable(ctx.moviePlayable)).toBe(0);
    expect(ctx.app.rooms.closeByPlayable(pronto)).toBe(1);
    expect(await a.take('room:closed')).toEqual({ reason: 'video_deleted' });
  });

  it('erro de banco na troca vira INTERNAL e a sala segue', async () => {
    const { id } = await create();
    const { c: a } = await enter(id, 'Ana');
    const spy = vi.spyOn(ctx.db.playable, 'findUnique').mockRejectedValueOnce(new Error('banco fora'));
    a.socket.emit('room:switch', { playableId: pronto });
    expect(await a.take('room:error')).toEqual({ code: 'INTERNAL', message: 'Erro interno' });
    spy.mockRestore();
    a.socket.emit('room:play');
    expect(await a.take('room:state')).toMatchObject({ playing: true });
  });

  it('troca e sugestão de quem não está na sala: INVALID', async () => {
    const c = await client();
    for (const ev of ['room:switch', 'room:suggest'] as const) {
      c.socket.emit(ev, { playableId: pronto });
      expect((await c.take('room:error')).code).toBe('INVALID');
    }
  });

  it('sugestão vira cartão no chat para todos e entra na lista de quem chega', async () => {
    const { id } = await create();
    const { c: a } = await enter(id, 'Ana');
    const { c: b } = await enter(id, 'Beto');
    a.clear();
    b.socket.emit('room:suggest', { playableId: pronto });
    expect(await a.take('room:chat')).toMatchObject({
      memberId: b.socket.id, nickname: 'Beto', text: 'sugeriu Série, T1:E4',
      suggestion: { playableId: pronto, titleName: 'Série', episodeLabel: 'T1:E4', posterUrl: null },
    });
    expect(a.seen('room:switched')).toBe(0);
    const late = await enter(id, 'Caio');
    expect(late.w.suggestions).toEqual([{ playableId: pronto, titleName: 'Série', episodeLabel: 'T1:E4', posterUrl: null, nickname: 'Beto' }]);
    expect(late.w.history.at(-1).suggestion.playableId).toBe(pronto);
  });

  it('sugestão divide o limite do chat: 4 mensagens e 2 sugestões dão um RATE_LIMIT', async () => {
    const { id } = await create();
    const { c: a } = await enter(id, 'Ana');
    a.clear();
    for (let i = 0; i < 4; i++) a.socket.emit('room:chat', { text: `m${i}` });
    a.socket.emit('room:suggest', { playableId: pronto });
    a.socket.emit('room:suggest', { playableId: ctx.moviePlayable });
    expect((await a.take('room:error')).code).toBe('RATE_LIMIT');
    for (let i = 0; i < 5; i++) await a.take('room:chat');
  });

  it('a mesma sugestão não duplica; no máximo 10 abertas, sai a mais antiga', async () => {
    const ids: number[] = [];
    for (let n = 5; n <= 15; n++) {
      const pid = (await addEpisode(ctx.db, ctx.seriesId, 1, n)).playableId!;
      await seedVideo(ctx.db, pid);
      ids.push(pid);
    }
    const { id } = await create();
    const { c: a } = await enter(id, 'Ana');
    for (const [i, pid] of ids.entries()) {
      if (i > 0 && i % 5 === 0) ctx.clock.advance(10_000); // janela do limite do chat
      a.socket.emit('room:suggest', { playableId: pid });
      await a.take('room:chat');
    }
    ctx.clock.advance(10_000);
    a.socket.emit('room:suggest', { playableId: ids[5] }); // repetida: vai para o fim, sem duplicar
    await a.take('room:chat');
    const late = await enter(id, 'Caio');
    expect(late.w.suggestions.map((s: { playableId: number }) => s.playableId)).toEqual([...ids.slice(1, 5), ...ids.slice(6), ids[5]]);
  });

  it('sugestão de vídeo apagado: Começar falha e a sala segue', async () => {
    const { id } = await create();
    const { c: a } = await enter(id, 'Ana');
    const { c: b } = await enter(id, 'Beto');
    b.socket.emit('room:suggest', { playableId: pronto });
    await a.take('room:chat');
    await ctx.db.playable.delete({ where: { id: pronto } });
    a.socket.emit('room:switch', { playableId: pronto });
    expect(await a.take('room:error')).toEqual({ code: 'VIDEO_NOT_FOUND', message: 'Vídeo não encontrado' });
    await b.take('room:chat'); // o cartão da sugestão
    a.socket.emit('room:chat', { text: 'ainda aqui' });
    expect((await b.take('room:chat')).text).toBe('ainda aqui');
  });
});

describe('sala que continua: fim e contagem', () => {
  let pronto: number; // T1:E4, o seguinte do episódio da sala
  beforeEach(async () => {
    await seedVideo(ctx.db, ctx.moviePlayable, { duration: 100 });
    await seedVideo(ctx.db, ctx.episodePlayable, { duration: 100 });
    pronto = (await addEpisode(ctx.db, ctx.seriesId, 1, 4)).playableId!;
    await seedVideo(ctx.db, pronto, { duration: 50 });
  });

  const create = async (playableId = ctx.episodePlayable) =>
    (await ctx.app.inject({
      method: 'POST', url: '/api/v1/rooms', headers: ctx.headers,
      payload: { playableId, name: 'Sessão' },
    })).json() as { id: string; ownerKey: string };

  async function enter(roomId: string, name: string, extra: Record<string, string> = {}) {
    const c = await client(name);
    c.socket.emit('room:join', { roomId, ...extra });
    const w = await c.take('room:welcome');
    await c.sync();
    return { c, w };
  }

  /** Sala tocando há `ms`, com a (dono) e b; os logs dos dois ficam limpos. */
  async function playing(ms: number, playableId = ctx.episodePlayable) {
    const { id, ownerKey } = await create(playableId);
    const { c: a } = await enter(id, 'Ana', { ownerKey });
    const { c: b } = await enter(id, 'Beto');
    a.socket.emit('room:play');
    await b.take('room:state');
    ctx.clock.advance(ms);
    await a.sync();
    a.clear();
    b.clear();
    return { id, ownerKey, a, b };
  }

  it('fim aceito só a até 10 s da duração; o relógio para no fim e arma a contagem do próximo pronto', async () => {
    const { a, b } = await playing(89_999);
    expect(ctx.app.rooms.ended(a.socket.id!, ctx.episodePlayable, null)).toBe(true); // 89,999 s de 100: recusado
    await b.sync();
    expect(b.seen('room:state')).toBe(0);
    ctx.clock.advance(1);
    a.socket.emit('room:ended');
    expect(await b.take('room:state')).toMatchObject({
      playing: false, position: 100, finished: true, upNext: { playableId: pronto, label: 'T1:E4', at: ctx.clock.now() + UPNEXT_MS },
    });
    expect(ctx.clock.pendingCount()).toBe(1);
    ctx.clock.advance(UPNEXT_MS);
    expect((await b.take('room:switched')).room).toMatchObject({ playableId: pronto, episodeLabel: 'T1:E4' });
    expect(await b.take('room:state')).toMatchObject({ playing: false, position: 0, finished: false, upNext: null });
  });

  it('sem duração conhecida, quem controla aceita depois de 10 s de posição; filme não arma contagem', async () => {
    await ctx.db.source.updateMany({ where: { playableId: ctx.moviePlayable }, data: { duration: null } });
    const { a } = await playing(10_000, ctx.moviePlayable);
    a.socket.emit('room:ended');
    expect(await a.take('room:state')).toMatchObject({ playing: false, position: 10, finished: true, upNext: null });
    expect(ctx.clock.pendingCount()).toBe(0);
  });

  it('sem duração conhecida: posição abaixo de 10 s é recusada; convidado sem controle é recusado, quem controla é aceito', async () => {
    await ctx.db.source.updateMany({ where: { playableId: ctx.moviePlayable }, data: { duration: null } });
    const { id, ownerKey } = await create(ctx.moviePlayable);
    const { c: dono } = await enter(id, 'Ana', { ownerKey });
    const { c: beto } = await enter(id, 'Beto');
    // o handler lê o banco antes de chamar o registro e o sync() só espera o time:ping: sem esperar a chamada, o relógio do teste anda
    // antes de o aviso ser julgado (no MariaDB o de 9,999 s era julgado aos 14,999 s)
    const ended = vi.spyOn(ctx.app.rooms, 'ended');
    const julgados = (n: number) => vi.waitFor(() => expect(ended).toHaveBeenCalledTimes(n), { timeout: 3000 });
    dono.socket.emit('room:controls', { open: false });
    dono.socket.emit('room:play');
    await beto.take('room:state');
    await beto.take('room:state');
    ctx.clock.advance(9_999);
    await dono.sync();
    dono.clear();
    beto.clear();
    dono.socket.emit('room:ended'); // 9,999 s: abaixo do piso
    await julgados(1);
    await beto.sync();
    expect(beto.seen('room:state')).toBe(0);
    ctx.clock.advance(5_000);
    beto.socket.emit('room:ended'); // passou do piso, mas Beto não controla
    await julgados(2);
    await dono.sync();
    expect(dono.seen('room:state')).toBe(0);
    dono.socket.emit('room:ended');
    expect(await beto.take('room:state')).toMatchObject({ finished: true });
  });

  it('a troca grava a duração do vídeo novo: de 100 s para 50 s, o fim vale aos 45 s', async () => {
    const { a, b } = await playing(1_000);
    a.socket.emit('room:switch', { playableId: pronto });
    await b.take('room:switched');
    await b.take('room:state');
    a.socket.emit('room:ready');
    await b.take('room:state');
    b.socket.emit('room:ready');
    await b.take('room:state');
    ctx.clock.advance(45_000);
    a.socket.emit('room:ended');
    expect(await b.take('room:state')).toMatchObject({ finished: true, position: 50 });
  });

  it('próximo episódio sem versão pronta: fim sem contagem', async () => {
    await addEpisode(ctx.db, ctx.seriesId, 1, 5); // T1:E5 sem versão
    const { a, b } = await playing(45_000, pronto);
    b.socket.emit('room:ended');
    expect(await a.take('room:state')).toMatchObject({ finished: true, position: 50, upNext: null });
    expect(ctx.clock.pendingCount()).toBe(0);
  });

  it('dois avisos de fim: um fim só, uma contagem só', async () => {
    const { a, b } = await playing(95_000);
    const video = (await loadRoomVideo(ctx.db, pronto))!;
    ctx.app.rooms.ended(a.socket.id!, ctx.episodePlayable, { label: 'T1:E4', video });
    ctx.app.rooms.ended(b.socket.id!, ctx.episodePlayable, { label: 'T1:E4', video });
    await b.sync();
    expect(b.seen('room:state')).toBe(1);
    expect(ctx.clock.pendingCount()).toBe(1);
  });

  it('aviso de fim de um vídeo que já foi trocado é ignorado', async () => {
    const { a, b } = await playing(95_000);
    a.socket.emit('room:switch', { playableId: pronto });
    await b.take('room:switched');
    await b.take('room:state');
    ctx.app.rooms.ended(b.socket.id!, ctx.episodePlayable, null);
    await b.sync();
    expect(b.seen('room:state')).toBe(0);
  });

  it('cancelar a contagem: só quem controla; o fim continua; quem não controla avisa o fim', async () => {
    const { id, ownerKey } = await create();
    const { c: dono } = await enter(id, 'Ana', { ownerKey });
    const { c: beto } = await enter(id, 'Beto');
    dono.socket.emit('room:controls', { open: false });
    dono.socket.emit('room:play');
    await beto.take('room:state');
    await beto.take('room:state');
    await dono.sync();
    dono.clear();
    beto.clear();
    ctx.clock.advance(95_000);
    beto.socket.emit('room:ended');
    expect(await dono.take('room:state')).toMatchObject({ finished: true, upNext: { playableId: pronto } });
    await beto.take('room:state'); // a cópia do estado do fim, para o próximo take ser o do cancelamento
    beto.socket.emit('room:upnext-cancel');
    expect((await beto.take('room:error')).code).toBe('FORBIDDEN');
    dono.socket.emit('room:upnext-cancel');
    expect(await beto.take('room:state')).toMatchObject({ finished: true, upNext: null });
    expect(ctx.clock.pendingCount()).toBe(0);
  });

  it('room:play no fim não muda nada; room:seek desfaz o fim e a contagem', async () => {
    const { a, b } = await playing(95_000);
    a.socket.emit('room:ended');
    await b.take('room:state');
    a.socket.emit('room:play');
    await a.sync();
    await b.sync();
    expect(b.seen('room:state')).toBe(0);
    a.socket.emit('room:seek', { position: 80 });
    expect(await b.take('room:state')).toMatchObject({ playing: false, position: 80, finished: false, upNext: null });
    expect(ctx.clock.pendingCount()).toBe(0);
  });

  it('pausa, espera, ready e chat não mexem no fim nem na contagem', async () => {
    const { a, b } = await playing(95_000);
    a.socket.emit('room:ended');
    await b.take('room:state');
    a.socket.emit('room:pause');
    expect(await b.take('room:state')).toMatchObject({ finished: true, upNext: { playableId: pronto } });
    b.socket.emit('room:buffering');
    b.socket.emit('room:ready');
    a.socket.emit('room:chat', { text: 'acabou' });
    await b.take('room:chat');
    await b.sync();
    expect(b.seen('room:state')).toBe(0);
    expect(ctx.clock.pendingCount()).toBe(1);
  });

  it('trocar durante a contagem desarma a contagem', async () => {
    const { a, b } = await playing(95_000);
    a.socket.emit('room:ended');
    await b.take('room:state');
    a.socket.emit('room:switch', { playableId: ctx.moviePlayable });
    await b.take('room:switched');
    expect(await b.take('room:state')).toMatchObject({ finished: false, upNext: null });
    expect(ctx.clock.pendingCount()).toBe(2); // só as duas esperas da troca
    ctx.clock.advance(UPNEXT_MS);
    await b.sync();
    expect(b.seen('room:switched')).toBe(0);
  });

  it('a sala fecha no meio da contagem, ou o vídeo da contagem é apagado: o timer some', async () => {
    const armar = async () => {
      const sala = await playing(95_000);
      sala.a.socket.emit('room:ended');
      await sala.b.take('room:state');
      expect(ctx.clock.pendingCount()).toBe(1);
      return sala;
    };
    const encerrada = await armar();
    await ctx.app.inject({ method: 'DELETE', url: `/api/v1/rooms/${encerrada.id}`, headers: ctx.headers, payload: { ownerKey: encerrada.ownerKey } });
    expect(ctx.app.rooms.get(encerrada.id)).toBeUndefined();
    expect(ctx.clock.pendingCount()).toBe(0);
    await armar();
    expect(ctx.app.rooms.closeByPlayable(ctx.episodePlayable)).toBe(1);
    expect(ctx.clock.pendingCount()).toBe(0);
    const alvo = await armar();
    expect(ctx.app.rooms.closeByPlayable(pronto)).toBe(0); // a sala fica, no fim, sem contagem
    expect(await alvo.b.take('room:state')).toMatchObject({ finished: true, upNext: null });
    expect(ctx.clock.pendingCount()).toBe(0);
    await armar();
    ctx.app.rooms.dispose();
    expect(ctx.clock.pendingCount()).toBe(0);
  });

  it('quem entra na tela do fim recebe o fim, a mesma contagem e as sugestões', async () => {
    const { id, a, b } = await playing(95_000);
    b.socket.emit('room:suggest', { playableId: ctx.moviePlayable });
    await a.take('room:chat');
    a.socket.emit('room:ended');
    const { upNext } = await b.take('room:state');
    const late = await enter(id, 'Caio');
    expect(late.w.state).toMatchObject({ finished: true, upNext });
    expect(late.w.suggestions.map((s: { playableId: number }) => s.playableId)).toEqual([ctx.moviePlayable]);
  });

  it('fim e cancelar de quem não está na sala: INVALID', async () => {
    const c = await client();
    for (const ev of ['room:ended', 'room:upnext-cancel'] as const) {
      c.socket.emit(ev, {});
      expect((await c.take('room:error')).code).toBe('INVALID');
    }
  });
});
