import { afterEach, describe, expect, it } from 'vitest';
import { closeApps, makeApp, seedMovie } from './helpers.js';

afterEach(closeApps);

const T = '/api/v1/titles';
type Ctx = Awaited<ReturnType<typeof makeApp>>;
const patchTags = (c: Ctx, id: number, tags: { name: string; tmdbKeywordId?: number }[]) =>
  c.app.inject({ method: 'PATCH', url: `${T}/${id}`, headers: c.actorHeaders, payload: { tags } });
const get = async (c: Ctx, url: string) => (await c.app.inject({ method: 'GET', url })).json();
/** Nomes de tags/gêneros como a tela mostra (o título traz `{ id, name }`). */
const names = (list: { name: string }[]) => list.map((x) => x.name);

describe('tags dos títulos', () => {
  it('salva tags e devolve em ordem de nome', async () => {
    const c = await makeApp();
    const { titleId } = await seedMovie(c.db);
    const res = await patchTags(c, titleId, [{ name: 'Distopia' }, { name: 'Baseado em livro' }]);
    expect(res.statusCode).toBe(200);
    expect(names(res.json().tags)).toEqual(['Baseado em livro', 'Distopia']);
  });
  it('tag com caixa e acento diferentes é a mesma', async () => {
    const c = await makeApp();
    const a = await seedMovie(c.db, { name: 'A' });
    const b = await seedMovie(c.db, { name: 'B' });
    await patchTags(c, a.titleId, [{ name: 'Ficção' }]);
    const res = await patchTags(c, b.titleId, [{ name: 'ficcao' }, { name: 'FICÇÃO' }]);
    expect(names(res.json().tags)).toEqual(['Ficção']);
    expect(await c.db.tag.count()).toBe(1);
    expect(names((await get(c, `${T}/${a.titleId}`)).tags)).toEqual(['Ficção']);
  });
  it('tag nova concorrente não duplica', async () => {
    const c = await makeApp();
    const a = await seedMovie(c.db, { name: 'A' });
    const b = await seedMovie(c.db, { name: 'B' });
    const [r1, r2] = await Promise.all([patchTags(c, a.titleId, [{ name: 'Nova' }]), patchTags(c, b.titleId, [{ name: 'nova' }])]);
    expect([r1.statusCode, r2.statusCode]).toEqual([200, 200]);
    expect(await c.db.tag.count()).toBe(1);
    expect(await c.db.titleTag.count()).toBe(2);
  });
  it('tag sem título é apagada', async () => {
    const c = await makeApp();
    const { titleId } = await seedMovie(c.db);
    await patchTags(c, titleId, [{ name: 'Distopia' }]);
    expect((await patchTags(c, titleId, [])).json().tags).toEqual([]);
    expect(await c.db.tag.count()).toBe(0);
  });
  it('tag usada por outro título continua ao sair de um', async () => {
    const c = await makeApp();
    const a = await seedMovie(c.db, { name: 'A' });
    const b = await seedMovie(c.db, { name: 'B' });
    await patchTags(c, a.titleId, [{ name: 'Distopia' }]);
    await patchTags(c, b.titleId, [{ name: 'Distopia' }]);
    await patchTags(c, a.titleId, []);
    expect(await c.db.tag.count()).toBe(1);
    expect(names((await get(c, `${T}/${b.titleId}`)).tags)).toEqual(['Distopia']);
  });
  it('404 em título inexistente não deixa tag órfã', async () => {
    const c = await makeApp();
    const res = await patchTags(c, 9999, [{ name: 'Nova' }]);
    expect(res.statusCode).toBe(404);
    expect(await c.db.tag.count()).toBe(0);
  });
  it('404 por coleção inexistente não deixa tag órfã', async () => {
    const c = await makeApp();
    const { titleId } = await seedMovie(c.db);
    const res = await c.app.inject({ method: 'PATCH', url: `${T}/${titleId}`, headers: c.actorHeaders, payload: { tags: [{ name: 'Nova' }], collections: [{ id: 999 }] } });
    expect(res.statusCode).toBe(404);
    expect(await c.db.tag.count()).toBe(0);
  });
  it('nomes repetidos na lista valem o primeiro', async () => {
    const c = await makeApp();
    const { titleId } = await seedMovie(c.db);
    await patchTags(c, titleId, [{ name: 'Ficção' }, { name: 'FICCAO', tmdbKeywordId: 9 }]);
    expect((await c.db.tagName.findMany()).map((t) => t.name)).toEqual(['Ficção']);
    expect(await c.db.tagTmdbKeyword.count()).toBe(0);
  });
  it('apagar título solta tags e coleções', async () => {
    const c = await makeApp();
    const { titleId } = await seedMovie(c.db);
    await patchTags(c, titleId, [{ name: 'Distopia' }]);
    const res = await c.app.inject({ method: 'DELETE', url: `${T}/${titleId}`, headers: c.actorHeaders });
    expect(res.statusCode).toBeLessThan(300);
    expect(await c.db.tag.count()).toBe(0);
  });
  it('palavra-chave aceita fica ligada à tag, que vence o nome mandado depois', async () => {
    const c = await makeApp();
    const { titleId } = await seedMovie(c.db);
    await patchTags(c, titleId, [{ name: 'Distopia', tmdbKeywordId: 4565 }]);
    const link = await c.db.tagTmdbKeyword.findUniqueOrThrow({ where: { tmdbKeywordId: 4565 }, select: { tag: { select: { names: true } } } });
    expect(link.tag.names.map((n) => [n.lang, n.name])).toEqual([['en', 'Distopia']]);
    const res = await patchTags(c, titleId, [{ name: 'Distópico', tmdbKeywordId: 4565 }]);
    expect(names(res.json().tags)).toEqual(['Distopia']);
    expect(await c.db.tag.count()).toBe(1);
  });
  it('tag sem título que guarda palavra-chave fica', async () => {
    const c = await makeApp();
    const { titleId } = await seedMovie(c.db);
    await patchTags(c, titleId, [{ name: 'dystopia', tmdbKeywordId: 4565 }]);
    await patchTags(c, titleId, []);
    expect(await c.db.tagTmdbKeyword.count()).toBe(1);
    expect(await c.db.tag.count()).toBe(1);
  });
  it('revincular TMDB não mexe nas tags', async () => {
    const c = await makeApp();
    const { titleId } = await seedMovie(c.db);
    await patchTags(c, titleId, [{ name: 'Distopia' }]);
    const res = await c.app.inject({ method: 'PATCH', url: `${T}/${titleId}`, headers: c.actorHeaders, payload: { tmdbId: 603 } });
    expect(names(res.json().tags)).toEqual(['Distopia']);
  });
  it('sem apelido não salva', async () => {
    const c = await makeApp();
    const { titleId } = await seedMovie(c.db);
    const res = await c.app.inject({ method: 'PATCH', url: `${T}/${titleId}`, payload: { tags: [{ name: 'X' }] } });
    expect(res.statusCode).toBe(400);
    expect(res.json().error.message).toBe('Informe seu apelido');
    expect(await c.db.tag.count()).toBe(0);
  });
  it('atividade guarda tags no antes e depois', async () => {
    const c = await makeApp();
    const { titleId } = await seedMovie(c.db);
    await patchTags(c, titleId, [{ name: 'Distopia' }]);
    const row = await c.db.activity.findFirstOrThrow({ where: { action: 'update' } });
    const { before, after } = row as unknown as { before: unknown; after: unknown };
    const parse = (v: unknown) => (typeof v === 'string' ? JSON.parse(v) : v) as { tags: { name: string }[] };
    expect(parse(before).tags).toEqual([]);
    expect(names(parse(after).tags)).toEqual(['Distopia']);
  });
});

describe('listas e filtro', () => {
  const seed = async () => {
    const c = await makeApp();
    const a = await seedMovie(c.db, { name: 'A', genres: ['Drama', 'Ação'] });
    const b = await seedMovie(c.db, { name: 'B', genres: ['Drama'] });
    const d = await seedMovie(c.db, { name: 'C' });
    await patchTags(c, a.titleId, [{ name: 'Distopia' }, { name: 'Drama' }]);
    await patchTags(c, b.titleId, [{ name: 'Distopia' }]);
    return { c, a, b, d };
  };
  const nameCount = (items: { name: string; count: number }[]) => items.map(({ name, count }) => ({ name, count }));
  it('listTags conta e filtra', async () => {
    const { c } = await seed();
    expect(nameCount((await get(c, '/api/v1/tags?q=dis')).items)).toEqual([{ name: 'Distopia', count: 2 }]);
    expect(nameCount((await get(c, '/api/v1/tags')).items)).toEqual([{ name: 'Distopia', count: 2 }, { name: 'Drama', count: 1 }]);
    expect((await get(c, '/api/v1/tags?q=dis')).items[0]).toMatchObject({ names: { 'pt-BR': 'Distopia' }, tmdbKeywordIds: [] });
  });
  it('listGenres traz todos os gêneros, os usados primeiro, e filtra em qualquer idioma', async () => {
    const { c } = await seed();
    const all = (await get(c, '/api/v1/genres')).items;
    expect(all).toHaveLength(await c.db.genre.count());
    expect(nameCount(all.slice(0, 2))).toEqual([{ name: 'Drama', count: 2 }, { name: 'Ação', count: 1 }]);
    // "acao" também está em "Animação" (sem título, vem depois)
    expect(nameCount((await get(c, '/api/v1/genres?q=acao')).items)).toEqual([{ name: 'Ação', count: 1 }, { name: 'Animação', count: 0 }]);
    expect(nameCount((await get(c, '/api/v1/genres?q=action')).items)).toEqual([{ name: 'Ação', count: 1 }]);
  });
  it('filtro tag no catálogo', async () => {
    const { c } = await seed();
    const { tagId } = await c.db.tagName.findFirstOrThrow({ where: { name: 'Distopia' } });
    const res = await get(c, `${T}?tag=${tagId}`);
    expect(res.items.map((i: { name: string }) => i.name).sort()).toEqual(['A', 'B']);
    expect(res.total).toBe(2);
  });
});
