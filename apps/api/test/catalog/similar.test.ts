import { afterEach, describe, expect, it } from 'vitest';
import { closeApps, makeApp, seedMovie } from './helpers.js';

afterEach(closeApps);

const T = '/api/v1/titles';
type Ctx = Awaited<ReturnType<typeof makeApp>>;
const patch = (c: Ctx, id: number, payload: object) =>
  c.app.inject({ method: 'PATCH', url: `${T}/${id}`, headers: c.actorHeaders, payload });
const similar = async (c: Ctx, id: number) => {
  const res = await c.app.inject({ method: 'GET', url: `${T}/${id}/similar` });
  return { status: res.statusCode, names: (res.json().items ?? []).map((i: { name: string }) => i.name) as string[] };
};

describe('parecidos', () => {
  it('tag vale mais que gênero', async () => {
    const c = await makeApp();
    const a = await seedMovie(c.db, { name: 'A', genres: ['Ação'] });
    const b = await seedMovie(c.db, { name: 'B' });
    const x = await seedMovie(c.db, { name: 'C', genres: ['Ação'] });
    await patch(c, a.titleId, { tags: [{ name: 'Distopia' }] });
    await patch(c, b.titleId, { tags: [{ name: 'Distopia' }] });
    expect((await similar(c, a.titleId)).names).toEqual(['B', 'C']);
    expect(x.titleId).toBeGreaterThan(0);
  });

  it('empate pelo ano mais próximo', async () => {
    const c = await makeApp();
    const a = await seedMovie(c.db, { name: 'A', year: 2000, genres: ['Ação'] });
    await seedMovie(c.db, { name: 'Longe', year: 1980, genres: ['Ação'] });
    await seedMovie(c.db, { name: 'Perto', year: 2001, genres: ['Ação'] });
    await seedMovie(c.db, { name: 'SemAno', year: null, genres: ['Ação'] });
    expect((await similar(c, a.titleId)).names).toEqual(['Perto', 'Longe', 'SemAno']);
  });

  it('não repete a coleção', async () => {
    const c = await makeApp();
    const a = await seedMovie(c.db, { name: 'A', genres: ['Ação'] });
    const b = await seedMovie(c.db, { name: 'B', genres: ['Ação'] });
    await seedMovie(c.db, { name: 'C', genres: ['Ação'] });
    const col = await c.db.collection.create({ data: { name: 'Col', nameFold: 'col', createdAt: new Date(), updatedAt: new Date() } });
    await c.db.collectionItem.createMany({ data: [a.titleId, b.titleId].map((titleId, position) => ({ collectionId: col.id, titleId, position })) });
    expect((await similar(c, a.titleId)).names).toEqual(['C']);
  });

  it('sem pontos cai no mesmo tipo', async () => {
    const c = await makeApp();
    const a = await seedMovie(c.db, { name: 'A' });
    await seedMovie(c.db, { name: 'Velho' });
    await seedMovie(c.db, { name: 'Outro', kind: 'other' });
    await seedMovie(c.db, { name: 'Novo' });
    const r = await similar(c, a.titleId);
    expect(r.names).toEqual(['Novo', 'Velho']);
  });

  it('limite de 12', async () => {
    const c = await makeApp();
    const a = await seedMovie(c.db, { name: 'A', genres: ['Ação'] });
    for (let i = 0; i < 14; i++) await seedMovie(c.db, { name: `F${String(i).padStart(2, '0')}`, genres: ['Ação'] });
    expect((await similar(c, a.titleId)).names).toHaveLength(12);
  });

  it('título inexistente dá 404', async () => {
    const c = await makeApp();
    expect((await similar(c, 9999)).status).toBe(404);
  });
});
