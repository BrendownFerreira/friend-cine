import { afterEach, describe, expect, it } from 'vitest';
import { closeApps, makeApp, seedMovie } from './helpers.js';

afterEach(closeApps);

const T = '/api/v1/titles';
type Ctx = Awaited<ReturnType<typeof makeApp>>;
const patch = (c: Ctx, id: number, payload: object) =>
  c.app.inject({ method: 'PATCH', url: `${T}/${id}`, headers: c.actorHeaders, payload });
const similar = async (c: Ctx, id: number) => {
  const res = await c.app.inject({ method: 'GET', headers: c.actorHeaders, url: `${T}/${id}/similar` });
  return { status: res.statusCode, names: (res.json().items ?? []).map((i: { name: string }) => i.name) as string[] };
};

const collection = async (c: Ctx, name: string, kind: string) =>
  (await c.db.collection.create({ data: { kind, names: { create: { lang: 'pt-BR', name, nameFold: name.toLowerCase() } }, createdAt: new Date(), updatedAt: new Date() } })).id;

describe('parecidos', () => {
  it('tag vale mais que gênero', async () => {
    const c = await makeApp();
    const a = await seedMovie(c.db, { name: 'A', genres: ['Ação'] });
    const z = await seedMovie(c.db, { name: 'Z' });
    await seedMovie(c.db, { name: 'C', genres: ['Ação'] });
    await patch(c, a.titleId, { tags: [{ name: 'Distopia' }] });
    await patch(c, z.titleId, { tags: [{ name: 'Distopia' }] });
    // com pesos iguais o nome (C antes de Z) inverteria a ordem
    expect((await similar(c, a.titleId)).names).toEqual(['Z', 'C']);
  });

  it('uma tag empata com dois gêneros e o ano decide', async () => {
    const c = await makeApp();
    const a = await seedMovie(c.db, { name: 'A', year: 2000, genres: ['Ação', 'Drama'] });
    await patch(c, a.titleId, { tags: [{ name: 'Distopia' }] });
    await seedMovie(c.db, { name: 'Generos', year: 1990, genres: ['Ação', 'Drama'] });
    const t = await seedMovie(c.db, { name: 'Tag', year: 2001 });
    await patch(c, t.titleId, { tags: [{ name: 'Distopia' }] });
    expect((await similar(c, a.titleId)).names).toEqual(['Tag', 'Generos']);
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
    const col = await c.db.collection.create({ data: { names: { create: { lang: 'pt-BR', name: 'Col', nameFold: 'col' } }, createdAt: new Date(), updatedAt: new Date() } });
    await c.db.collectionItem.createMany({ data: [a.titleId, b.titleId].map((titleId, position) => ({ collectionId: col.id, titleId, position })) });
    expect((await similar(c, a.titleId)).names).toEqual(['C']);
  });

  it('sem pontos cai no mesmo tipo, por createdAt, sem a coleção', async () => {
    const c = await makeApp();
    const a = await seedMovie(c.db, { name: 'A' });
    const recente = await seedMovie(c.db, { name: 'Recente' }); // id menor, createdAt maior
    const antigo = await seedMovie(c.db, { name: 'Antigo' });
    const membro = await seedMovie(c.db, { name: 'Membro' });
    await seedMovie(c.db, { name: 'Outro', kind: 'other' });
    const now = Date.now();
    await c.db.title.update({ where: { id: recente.titleId }, data: { createdAt: new Date(now + 10000) } });
    await c.db.title.update({ where: { id: antigo.titleId }, data: { createdAt: new Date(now - 10000) } });
    const col = await c.db.collection.create({ data: { names: { create: { lang: 'pt-BR', name: 'Col', nameFold: 'col' } }, createdAt: new Date(), updatedAt: new Date() } });
    await c.db.collectionItem.createMany({ data: [a.titleId, membro.titleId].map((titleId, position) => ({ collectionId: col.id, titleId, position })) });
    expect((await similar(c, a.titleId)).names).toEqual(['Recente', 'Antigo']);
  });

  it('temática não exclui', async () => {
    const c = await makeApp();
    const a = await seedMovie(c.db, { name: 'A', genres: ['Ação'] });
    const b = await seedMovie(c.db, { name: 'B', genres: ['Ação'] });
    const col = await collection(c, 'Filmes de Natal', 'theme');
    await c.db.collectionItem.createMany({ data: [a.titleId, b.titleId].map((titleId, position) => ({ collectionId: col, titleId, position })) });
    expect((await similar(c, a.titleId)).names).toEqual(['B']);
  });

  it('franquia exclui', async () => {
    const c = await makeApp();
    const a = await seedMovie(c.db, { name: 'A', genres: ['Ação'] });
    const b = await seedMovie(c.db, { name: 'B', genres: ['Ação'] });
    const col = await collection(c, 'Franquia', 'franchise');
    await c.db.collectionItem.createMany({ data: [a.titleId, b.titleId].map((titleId, position) => ({ collectionId: col, titleId, position })) });
    expect((await similar(c, a.titleId)).names).toEqual([]);
  });

  it('irmã sob o mesmo pai exclui', async () => {
    const c = await makeApp();
    const a = await seedMovie(c.db, { name: 'A', genres: ['Ação'] });
    const b = await seedMovie(c.db, { name: 'B', genres: ['Ação'] });
    const x = await seedMovie(c.db, { name: 'X', genres: ['Ação'] });
    const fa = await collection(c, 'Fa', 'franchise');
    const fb = await collection(c, 'Fb', 'franchise');
    const u = await collection(c, 'U', 'universe');
    await c.db.collectionItem.create({ data: { collectionId: fa, titleId: a.titleId, position: 0 } });
    await c.db.collectionItem.create({ data: { collectionId: fb, titleId: b.titleId, position: 0 } });
    await c.db.collectionItem.createMany({ data: [fa, fb].map((childCollectionId, position) => ({ collectionId: u, childCollectionId, position })) });
    expect((await similar(c, a.titleId)).names).toEqual(['X']);
    void x;
  });

  it('categoria conta ponto', async () => {
    const c = await makeApp();
    const a = await seedMovie(c.db, { name: 'A', year: 2000, genres: ['Ação'] });
    await seedMovie(c.db, { name: 'B', year: 2000, genres: ['Ação'] });
    const z = await seedMovie(c.db, { name: 'Z', year: 2000, genres: ['Ação'] });
    const anime = await c.db.category.findUniqueOrThrow({ where: { slug: 'anime' } });
    for (const id of [a.titleId, z.titleId]) await c.db.titleCategory.create({ data: { titleId: id, categoryId: anime.id } });
    // sem a categoria o nome (B antes de Z) inverteria a ordem
    expect((await similar(c, a.titleId)).names).toEqual(['Z', 'B']);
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
