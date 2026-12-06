/* eslint-disable @typescript-eslint/no-explicit-any -- cargas de evento nos testes */
import { ACTOR_HEADER, encodeActor, roomPosition, type RoomState } from '@friend-cine/shared';
import type { AddressInfo } from 'node:net';
import { io as connect, type Socket } from 'socket.io-client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { attachSocket } from '../src/socket.js';
import { bindRoomSocket } from '../src/rooms/index.js';
import { makeRoomsApp } from './rooms.helpers.js';

interface Client {
  socket: Socket;
  take<T = any>(event: string): Promise<T>;
  /** espera o servidor processar tudo que este cliente já enviou */
  sync(): Promise<void>;
  seen(event: string): number;
  clear(): void;
}

let ctx: Awaited<ReturnType<typeof makeRoomsApp>>;
let port: number;
const clients: Client[] = [];

beforeEach(async () => {
  ctx = await makeRoomsApp();
  await ctx.app.ready();
  attachSocket(ctx.app.server, ctx.app);
  bindRoomSocket(ctx.app);
  await ctx.app.listen({ port: 0, host: '127.0.0.1' });
  port = (ctx.app.server.address() as AddressInfo).port;
});
afterEach(async () => {
  for (const c of clients.splice(0)) c.socket.disconnect();
  await ctx.app.close();
});

async function client(): Promise<Client> {
  const socket = connect(`http://127.0.0.1:${port}/rooms`, { transports: ['websocket'], reconnection: false });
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
    method: 'POST', url: '/api/v1/rooms', headers: { [ACTOR_HEADER]: encodeActor('Ana') },
    payload: { playableId: ctx.moviePlayable, name: 'Sessão' },
  })).json().id as string;

async function joined(n: number) {
  const roomId = await makeRoom();
  const list: Client[] = [];
  for (let i = 0; i < n; i++) {
    const c = await client();
    c.socket.emit('room:join', { roomId, nickname: `U${i}` });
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
    c.socket.emit('room:join', { roomId: 'nada', nickname: 'Ana' });
    expect((await c.take('room:error')).code).toBe('ROOM_NOT_FOUND');
    for (const bad of [{ roomId: '', nickname: 'x' }, { roomId: 'a', nickname: '   ' }, undefined, 'lixo']) {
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
    const a = await client();
    a.socket.emit('room:join', { roomId, nickname: ' Ana ' });
    const w = await a.take('room:welcome');
    expect(w.room).toMatchObject({ id: roomId, memberCount: 1 });
    expect(w.members).toEqual([{ id: a.socket.id, nickname: 'Ana', buffering: false, owner: false }]);
    expect(w.history).toEqual([]);
    expect(w.state).toEqual({ playing: false, position: 0, at: ctx.clock.now(), rate: 1, waitingFor: [], controlsOpen: true });
    const b = await client();
    b.socket.emit('room:join', { roomId, nickname: 'Beto' });
    await b.take('room:welcome');
    const { members } = await a.take('room:members');
    expect(members.map((m: { id: string }) => m.id)).toEqual([a.socket.id, b.socket.id]);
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
    a.socket.emit('room:join', { roomId: 'nao-existe', nickname: 'U0' });
    expect((await a.take('room:error')).code).toBe('ROOM_NOT_FOUND');
    b.socket.emit('room:play');
    expect((await a.take<RoomState>('room:state')).playing).toBe(true);
  });

  it('entrar de novo na mesma sala não zera o limite do chat', async () => {
    const { roomId, list } = await joined(1);
    const [a] = list as [Client];
    for (let i = 0; i < 5; i++) a.socket.emit('room:chat', { text: `m${i}` });
    a.socket.emit('room:join', { roomId, nickname: 'U0' });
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
    const late = await client();
    late.socket.emit('room:join', { roomId, nickname: 'Tarde' });
    const { history } = await late.take('room:welcome');
    expect(history.map((m: { text: string }) => m.text)).toEqual(Array.from({ length: 20 }, (_, i) => `m${i + 5}`));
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
    b.socket.emit('room:join', { roomId: other, nickname: 'U1' });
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
    const back = await client();
    back.socket.emit('room:join', { roomId, nickname: 'Volta' });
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
    const r = await ctx.app.inject({ method: 'DELETE', url: `/api/v1/rooms/${roomId}`, headers: { [ACTOR_HEADER]: encodeActor('Ana') } });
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
      method: 'POST', url: '/api/v1/rooms', headers: { [ACTOR_HEADER]: encodeActor('Ana') },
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
      method: 'POST', url: '/api/v1/rooms', headers: { [ACTOR_HEADER]: encodeActor('Ana') },
      payload: { playableId: ctx.moviePlayable, name: 'Sessão' },
    })).json() as { id: string; ownerKey: string };

  async function enter(roomId: string, nickname: string, ownerKey?: string) {
    const c = await client();
    c.socket.emit('room:join', { roomId, nickname, ...(ownerKey && { ownerKey }) });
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
      (await ctx.app.inject({ url: '/api/v1/rooms' })).body,
      (await ctx.app.inject({ url: `/api/v1/rooms/${id}` })).body,
      JSON.stringify(ctx.db.prepare('SELECT * FROM activity').all()),
    ];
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
    const headers = { [ACTOR_HEADER]: encodeActor('Beto') };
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

