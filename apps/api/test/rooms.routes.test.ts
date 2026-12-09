import { IMAGES_PREFIX, RoomSchema, routes } from '@friend-cine/shared';
import { afterEach, describe, expect, it } from 'vitest';
import { makeRoomsApp, seedVideo } from './rooms.helpers.js';

let open: Awaited<ReturnType<typeof makeRoomsApp>> | undefined;
afterEach(async () => {
  await open?.app.close();
  open = undefined;
});
const create = (playableId: number, name = 'Sessão', password?: string) =>
  open!.app.inject({ method: 'POST', url: routes.createRoom.path, headers: open!.headers, payload: { playableId, name, password } });
/** leitura com a sessão da Ana */
const get = (url: string) => open!.app.inject({ url, headers: open!.headers });

describe('rotas de sala', () => {
  it('createRoom: playable inexistente → 404 NOT_FOUND', async () => {
    open = await makeRoomsApp();
    const r = await create(999);
    expect(r.statusCode).toBe(404);
    expect(r.json()).toEqual({ error: { code: 'NOT_FOUND', message: 'Vídeo não encontrado' } });
  });

  it('createRoom: sem sessão → 401, e o apelido do cabeçalho não basta', async () => {
    open = await makeRoomsApp();
    const r = await open.app.inject({ method: 'POST', url: routes.createRoom.path, headers: { 'x-actor': 'Ana' }, payload: { playableId: open.moviePlayable, name: 'x' } });
    expect(r.statusCode).toBe(401);
    expect(r.json().error.code).toBe('UNAUTHORIZED');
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
    const page = (await get('/api/v1/rooms?page=2&pageSize=2')).json();
    expect(page.total).toBe(3);
    expect(page.items.map((r: { id: string }) => r.id)).toEqual([ids[2]]);
    expect((await get(`/api/v1/rooms/${ids[0]}`)).json().id).toBe(ids[0]);
    const nf = await get('/api/v1/rooms/nope');
    expect(nf.statusCode).toBe(404);
    expect(nf.json().error.code).toBe('NOT_FOUND');
  });

  it('closeRoom: ok, grava activity com a conta; inexistente → 404; sem sessão → 401', async () => {
    open = await makeRoomsApp();
    const { headers } = open;
    const { id } = (await create(open.moviePlayable, 'Cine')).json();
    expect((await open.app.inject({ method: 'DELETE', url: `/api/v1/rooms/${id}` })).statusCode).toBe(401);
    const r = await open.app.inject({ method: 'DELETE', url: `/api/v1/rooms/${id}`, headers });
    expect(r.json()).toEqual({ ok: true });
    expect(open.app.rooms.get(id)).toBeUndefined();
    expect((await open.app.inject({ method: 'DELETE', url: `/api/v1/rooms/${id}`, headers })).statusCode).toBe(404);
    const rows = await open.db.activity.findMany({ orderBy: { id: 'asc' }, select: { actor: true, accountId: true, entity: true, entityId: true, action: true, summary: true } });
    const ana = (await open.db.account.findFirstOrThrow({ where: { displayName: 'Ana' } })).id;
    expect(rows).toEqual([
      { actor: 'Ana', accountId: ana, entity: 'room', entityId: null, action: 'create', summary: expect.stringContaining('Cine') },
      { actor: 'Ana', accountId: ana, entity: 'room', entityId: null, action: 'delete', summary: expect.stringContaining(id) },
    ]);
  });

  it('createRoom com senha: hasPassword, e a senha nunca sai nas respostas', async () => {
    open = await makeRoomsApp();
    const r = await create(open.moviePlayable, 'Fechada', '481516');
    expect(r.statusCode).toBe(200);
    expect(r.json()).toMatchObject({ hasPassword: true });
    expect(r.json()).not.toHaveProperty('password');
    const id = r.json().id;
    for (const body of [r.body, (await get(`/api/v1/rooms/${id}`)).body, (await get('/api/v1/rooms')).body]) {
      expect(body).not.toContain('481516');
      expect(body).toContain('"hasPassword":true');
    }
  });

  it('createRoom sem senha: hasPassword false', async () => {
    open = await makeRoomsApp();
    const r = await create(open.moviePlayable, 'Aberta');
    expect(r.statusCode).toBe(200);
    expect(r.json().hasPassword).toBe(false);
  });

  it('createRoom: senha fora do formato → 400 e nenhuma sala', async () => {
    open = await makeRoomsApp();
    for (const password of ['12a', '1234567', '12345', '', ' 12', '١٢٣']) {
      expect((await create(open.moviePlayable, 'X', password)).statusCode, password).toBe(400);
    }
    expect(open.app.rooms.list()).toHaveLength(0);
  });

  it('a Atividade registra só que a sala tem senha', async () => {
    open = await makeRoomsApp();
    const { id } = (await create(open.moviePlayable, 'Fechada', '481516')).json();
    const row = await open.db.activity.findFirstOrThrow({ orderBy: { id: 'desc' } });
    expect(JSON.stringify(row)).not.toContain('481516');
    expect((row.after as { hasPassword: boolean }).hasPassword).toBe(true);
    expect(row.summary).toBe(`Sala "Fechada" criada com senha (${id})`);
  });

  describe('startAt', () => {
    const withStart = (playableId: number, startAt?: unknown) =>
      open!.app.inject({ method: 'POST', url: routes.createRoom.path, headers: open!.headers, payload: { playableId, name: 'Sessão', startAt } });
    const welcomeState = (roomId: string) => {
      const w = open!.app.rooms.join(roomId, 'm1', 'Ana', { address: '1.1.1.1' });
      if (!('state' in w)) throw new Error('entrada recusada');
      return w.state;
    };

    it('a sala nasce pausada na posição pedida', async () => {
      open = await makeRoomsApp();
      await seedVideo(open.db, open.moviePlayable, { duration: 120 });
      const { id } = (await withStart(open.moviePlayable, 42)).json();
      expect(welcomeState(id)).toMatchObject({ playing: false, position: 42 });
    });

    it('startAt maior que a duração vira a duração', async () => {
      open = await makeRoomsApp();
      await seedVideo(open.db, open.moviePlayable, { duration: 120 });
      const { id } = (await withStart(open.moviePlayable, 1e12)).json();
      expect(welcomeState(id)).toMatchObject({ playing: false, position: 120 });
    });

    it('sem duração conhecida, vale como veio', async () => {
      open = await makeRoomsApp();
      await seedVideo(open.db, open.moviePlayable, { duration: null });
      const { id } = (await withStart(open.moviePlayable, 77)).json();
      expect(welcomeState(id)).toMatchObject({ position: 77 });
    });

    it('omitido continua 0; negativo, string e não finito são recusados com 400', async () => {
      open = await makeRoomsApp();
      await seedVideo(open.db, open.moviePlayable, { duration: 120 });
      expect(welcomeState((await withStart(open.moviePlayable)).json().id)).toMatchObject({ playing: false, position: 0 });
      for (const bad of [-1, 'abc', null]) expect((await withStart(open.moviePlayable, bad)).statusCode).toBe(400);
      // NaN e Infinity não chegam pelo JSON (viram null); o Zod também os recusa direto
      expect(routes.createRoom.body.safeParse({ playableId: 1, name: 'x', startAt: Number.NaN }).success).toBe(false);
      expect(routes.createRoom.body.safeParse({ playableId: 1, name: 'x', startAt: Infinity }).success).toBe(false);
      expect(open.app.rooms.list()).toHaveLength(1);
    });

    it('startAt não vai para a Atividade', async () => {
      open = await makeRoomsApp();
      await seedVideo(open.db, open.moviePlayable, { duration: 120 });
      await withStart(open.moviePlayable, 42);
      const row = await open.db.activity.findFirstOrThrow({ orderBy: { id: 'desc' } });
      expect(JSON.stringify(row)).not.toContain('startAt');
    });
  });

  it('app.close() limpa os timers do registro', async () => {
    open = await makeRoomsApp();
    await create(open.moviePlayable);
    expect(open.clock.pendingCount()).toBe(1);
    await open.app.close();
    expect(open.clock.pendingCount()).toBe(0);
  });
});
