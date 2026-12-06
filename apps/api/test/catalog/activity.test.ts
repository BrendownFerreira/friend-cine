import { afterEach, describe, expect, it } from 'vitest';
import { closeApps, makeApp } from './helpers.js';

afterEach(closeApps);

describe('GET /api/v1/activity', () => {
  it('lista do mais recente ao mais antigo, com filtros e paginação', async () => {
    const { app, actorHeaders } = await makeApp();
    const a = (await app.inject({ method: 'POST', url: '/api/v1/titles', headers: actorHeaders, payload: { kind: 'movie', name: 'A' } })).json();
    await app.inject({ method: 'POST', url: '/api/v1/titles', headers: { 'x-actor': 'Bia' }, payload: { kind: 'movie', name: 'B' } });
    await app.inject({ method: 'PATCH', url: `/api/v1/titles/${a.id}`, headers: actorHeaders, payload: { name: 'A2' } });

    const all = (await app.inject('/api/v1/activity')).json();
    expect(all.total).toBe(3);
    expect(all.items.map((i: { action: string }) => i.action)).toEqual(['update', 'create', 'create']);
    expect(all.items[0]).toMatchObject({ entity: 'title', entityId: a.id, actor: 'Ana', before: { name: 'A' }, after: { name: 'A2' } });

    expect((await app.inject('/api/v1/activity?actor=Bia')).json().total).toBe(1);
    expect((await app.inject('/api/v1/activity?actor=')).json().total).toBe(3); // ator vazio não filtra
    expect((await app.inject(`/api/v1/activity?entity=title&entityId=${a.id}`)).json().total).toBe(2);
    expect((await app.inject('/api/v1/activity?entity=room')).json()).toEqual({ items: [], total: 0 });
    const page = (await app.inject('/api/v1/activity?page=2&pageSize=2')).json();
    expect(page.items).toHaveLength(1);
    expect(page.total).toBe(3);
  });

  it('400 com filtro inválido', async () => {
    const { app } = await makeApp();
    expect((await app.inject('/api/v1/activity?entity=xyz')).statusCode).toBe(400);
  });
});
