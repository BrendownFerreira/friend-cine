import { afterEach, describe, expect, it } from 'vitest';
import { accountSession } from '../auth.helpers.js';
import { closeApps, makeApp } from './helpers.js';

afterEach(closeApps);

describe('GET /api/v1/activity', () => {
  it('lista do mais recente ao mais antigo, com filtros e paginação; o autor é a conta', async () => {
    const { app, db, actorHeaders, accountId } = await makeApp();
    const bia = await accountSession(app, db, { username: 'bia', displayName: 'Bia' });
    const a = (await app.inject({ method: 'POST', url: '/api/v1/titles', headers: actorHeaders, payload: { kind: 'movie', name: 'A' } })).json();
    await app.inject({ method: 'POST', url: '/api/v1/titles', headers: bia.headers, payload: { kind: 'movie', name: 'B' } });
    await app.inject({ method: 'PATCH', url: `/api/v1/titles/${a.id}`, headers: actorHeaders, payload: { name: 'A2' } });
    const get = (url: string) => app.inject({ url, headers: actorHeaders });

    const all = (await get('/api/v1/activity')).json();
    expect(all.total).toBe(3);
    expect(all.items.map((i: { action: string }) => i.action)).toEqual(['update', 'create', 'create']);
    expect(all.items[0]).toMatchObject({ entity: 'title', entityId: a.id, actor: 'Ana', accountId, before: { name: 'A' }, after: { name: 'A2' } });
    expect(all.items[1]).toMatchObject({ actor: 'Bia', accountId: bia.accountId });

    expect((await get('/api/v1/activity?actor=Bia')).json().total).toBe(1);
    expect((await get('/api/v1/activity?actor=')).json().total).toBe(3); // ator vazio não filtra
    expect((await get(`/api/v1/activity?entity=title&entityId=${a.id}`)).json().total).toBe(2);
    expect((await get('/api/v1/activity?entity=room')).json()).toEqual({ items: [], total: 0 });
    const page = (await get('/api/v1/activity?page=2&pageSize=2')).json();
    expect(page.items).toHaveLength(1);
    expect(page.total).toBe(3);
  });

  it('histórico anterior às contas sai com accountId nulo', async () => {
    const { app, db, actorHeaders } = await makeApp();
    const now = new Date();
    await db.activity.create({ data: { at: now, actor: 'Velho', entity: 'title', entityId: 1, action: 'create', summary: 's', createdAt: now, updatedAt: now } });
    expect((await app.inject({ url: '/api/v1/activity', headers: actorHeaders })).json().items[0]).toMatchObject({ actor: 'Velho', accountId: null });
  });

  it('sem sessão → 401; conta sem activity.read → 403', async () => {
    const { app, db } = await makeApp();
    expect((await app.inject('/api/v1/activity')).statusCode).toBe(401);
    const outra = await accountSession(app, db, { permissions: ['catalog.write'] });
    expect((await app.inject({ url: '/api/v1/activity', headers: outra.headers })).statusCode).toBe(403);
  });

  it('400 com filtro inválido', async () => {
    const { app, actorHeaders } = await makeApp();
    expect((await app.inject({ url: '/api/v1/activity?entity=xyz', headers: actorHeaders })).statusCode).toBe(400);
  });
});
