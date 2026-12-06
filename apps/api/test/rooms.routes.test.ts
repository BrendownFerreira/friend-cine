import { ACTOR_HEADER, encodeActor, IMAGES_PREFIX, RoomSchema, routes } from '@friend-cine/shared';
import { afterEach, describe, expect, it } from 'vitest';
import { makeRoomsApp } from './rooms.helpers.js';

let open: Awaited<ReturnType<typeof makeRoomsApp>> | undefined;
afterEach(async () => {
  await open?.app.close();
  open = undefined;
});
const headers = { [ACTOR_HEADER]: encodeActor('Ana') };
const create = (playableId: number, name = 'Sessão') =>
  open!.app.inject({ method: 'POST', url: routes.createRoom.path, headers, payload: { playableId, name } });

describe('rotas de sala', () => {
  it('createRoom: playable inexistente → 404 NOT_FOUND', async () => {
    open = await makeRoomsApp();
    const r = await create(999);
    expect(r.statusCode).toBe(404);
    expect(r.json()).toEqual({ error: { code: 'NOT_FOUND', message: 'Vídeo não encontrado' } });
  });

  it('createRoom: sem X-Actor → 400', async () => {
    open = await makeRoomsApp();
    const r = await open.app.inject({ method: 'POST', url: routes.createRoom.path, payload: { playableId: open.moviePlayable, name: 'x' } });
    expect(r.statusCode).toBe(400);
    expect(open.app.rooms.list()).toHaveLength(0);
  });

  it('createRoom: filme e episódio', async () => {
    open = await makeRoomsApp();
    const movie = RoomSchema.parse((await create(open.moviePlayable, 'Cine')).json());
    expect(movie).toMatchObject({ name: 'Cine', titleName: 'Filme', episodeLabel: null, memberCount: 0, posterUrl: `${IMAGES_PREFIX}/p/f.jpg` });
    const ep = RoomSchema.parse((await create(open.episodePlayable)).json());
    expect(ep).toMatchObject({ titleName: 'Série', episodeLabel: 'T1:E3', posterUrl: null });
  });

  it('listRooms paginado e getRoom', async () => {
    open = await makeRoomsApp();
    const ids = [] as string[];
    for (let i = 0; i < 3; i++) ids.push((await create(open.moviePlayable, `S${i}`)).json().id);
    const page = (await open.app.inject('/api/v1/rooms?page=2&pageSize=2')).json();
    expect(page.total).toBe(3);
    expect(page.items.map((r: { id: string }) => r.id)).toEqual([ids[2]]);
    expect((await open.app.inject(`/api/v1/rooms/${ids[0]}`)).json().id).toBe(ids[0]);
    const nf = await open.app.inject('/api/v1/rooms/nope');
    expect(nf.statusCode).toBe(404);
    expect(nf.json().error.code).toBe('NOT_FOUND');
  });

  it('closeRoom: ok, grava activity; inexistente → 404; sem ator → 400', async () => {
    open = await makeRoomsApp();
    const { id } = (await create(open.moviePlayable, 'Cine')).json();
    expect((await open.app.inject({ method: 'DELETE', url: `/api/v1/rooms/${id}` })).statusCode).toBe(400);
    const r = await open.app.inject({ method: 'DELETE', url: `/api/v1/rooms/${id}`, headers });
    expect(r.json()).toEqual({ ok: true });
    expect(open.app.rooms.get(id)).toBeUndefined();
    expect((await open.app.inject({ method: 'DELETE', url: `/api/v1/rooms/${id}`, headers })).statusCode).toBe(404);
    const rows = await open.db.activity.findMany({ orderBy: { id: 'asc' }, select: { actor: true, entity: true, entityId: true, action: true, summary: true } });
    expect(rows).toEqual([
      { actor: 'Ana', entity: 'room', entityId: null, action: 'create', summary: expect.stringContaining('Cine') },
      { actor: 'Ana', entity: 'room', entityId: null, action: 'delete', summary: expect.stringContaining(id) },
    ]);
  });

  it('app.close() limpa os timers do registro', async () => {
    open = await makeRoomsApp();
    await create(open.moviePlayable);
    expect(open.clock.pendingCount()).toBe(1);
    await open.app.close();
    expect(open.clock.pendingCount()).toBe(0);
  });
});
