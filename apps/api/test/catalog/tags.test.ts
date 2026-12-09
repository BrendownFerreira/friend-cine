import { afterEach, describe, expect, it } from 'vitest';
import { fold } from '../../src/catalog/titles.js';
import { accountSession } from '../auth.helpers.js';
import { closeApps, makeApp, seedMovie } from './helpers.js';

afterEach(closeApps);

const T = '/api/v1/titles';
type Ctx = Awaited<ReturnType<typeof makeApp>>;
const patchTags = (c: Ctx, id: number, tags: { name: string; tmdbKeywordId?: number }[]) =>
  c.app.inject({ method: 'PATCH', url: `${T}/${id}`, headers: c.actorHeaders, payload: { tags } });
const get = async (c: Ctx, url: string) => (await c.app.inject({ method: 'GET', headers: c.actorHeaders, url })).json();
/** Nomes de tags/gêneros como a tela mostra (o título traz `{ id, name }`). */
const names = (list: { name: string }[]) => list.map((x) => x.name);
/** Tag solta, com os nomes e as palavras-chave dados. */
const mkTag = async (c: Ctx, nomes: Record<string, string>, keywords: number[] = []) =>
  (await c.db.tag.create({
    data: {
      createdAt: new Date(),
      names: { create: Object.entries(nomes).map(([lang, name]) => ({ lang, name, nameFold: fold(name) })) },
      keywords: { create: keywords.map((tmdbKeywordId) => ({ tmdbKeywordId })) },
    },
    select: { id: true },
  })).id;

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
  it('tag sem título fica e sai das sugestões', async () => {
    const c = await makeApp();
    const { titleId } = await seedMovie(c.db);
    await patchTags(c, titleId, [{ name: 'Distopia' }]);
    expect((await patchTags(c, titleId, [])).json().tags).toEqual([]);
    expect(await c.db.tag.count()).toBe(1);
    expect((await get(c, '/api/v1/tags')).items).toMatchObject([{ name: 'Distopia', count: 0 }]);
  });
  it('nome em outro idioma acha a mesma tag', async () => {
    const c = await makeApp();
    const { titleId } = await seedMovie(c.db);
    await mkTag(c, { 'pt-BR': 'distopia', en: 'dystopia' });
    const res = await patchTags(c, titleId, [{ name: 'Dystopia' }]);
    expect(names(res.json().tags)).toEqual(['distopia']);
    expect(await c.db.tag.count()).toBe(1);
  });
  it('palavra-chave cai na tag ligada', async () => {
    const c = await makeApp();
    const { titleId } = await seedMovie(c.db);
    await mkTag(c, { 'pt-BR': 'distopia' }, [4565]);
    const res = await patchTags(c, titleId, [{ tmdbKeywordId: 4565, name: 'dystopia' }]);
    expect(names(res.json().tags)).toEqual(['distopia']);
    expect(await c.db.tag.count()).toBe(1);
  });
  it('duas palavras-chave na mesma tag', async () => {
    const c = await makeApp();
    const { titleId } = await seedMovie(c.db);
    const id = await mkTag(c, { 'pt-BR': 'distopia' }, [4565]);
    const res = await patchTags(c, titleId, [{ tmdbKeywordId: 377678, name: 'distopia' }]);
    expect(res.json().tags).toEqual([{ id, name: 'distopia' }]);
    expect(await c.db.tag.count()).toBe(1);
    expect((await c.db.tagTmdbKeyword.findMany({ orderBy: { tmdbKeywordId: 'asc' } })).map((k) => [k.tmdbKeywordId, k.tagId])).toEqual([[4565, id], [377678, id]]);
  });
  it('palavra-chave nova cria a tag com o nome em inglês e a ligação', async () => {
    const c = await makeApp();
    const { titleId } = await seedMovie(c.db);
    await patchTags(c, titleId, [{ tmdbKeywordId: 9, name: 'space' }]);
    const t = (await get(c, '/api/v1/tags')).items[0];
    expect(t).toMatchObject({ name: 'space', names: { en: 'space' }, tmdbKeywordIds: [9], count: 1 });
  });
  it('{ id } de tag que não existe dá 404 sem criar as outras', async () => {
    const c = await makeApp();
    const { titleId } = await seedMovie(c.db);
    const res = await c.app.inject({ method: 'PATCH', url: `${T}/${titleId}`, headers: c.actorHeaders, payload: { tags: [{ name: 'Nova' }, { id: 9999 }] } });
    expect(res.statusCode).toBe(404);
    expect(await c.db.tag.count()).toBe(0);
  });
  it('{ id } troca as tags do título, sem repetir', async () => {
    const c = await makeApp();
    const { titleId } = await seedMovie(c.db);
    const x = await mkTag(c, { 'pt-BR': 'X' });
    const y = await mkTag(c, { 'pt-BR': 'Y' });
    const res = await c.app.inject({ method: 'PATCH', url: `${T}/${titleId}`, headers: c.actorHeaders, payload: { tags: [{ id: y }, { id: x }, { id: y }] } });
    expect(res.json().tags).toEqual([{ id: x, name: 'X' }, { id: y, name: 'Y' }]);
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
  it('apagar título deixa as tags', async () => {
    const c = await makeApp();
    const { titleId } = await seedMovie(c.db);
    await patchTags(c, titleId, [{ name: 'Distopia' }]);
    const res = await c.app.inject({ method: 'DELETE', url: `${T}/${titleId}`, headers: c.actorHeaders });
    expect(res.statusCode).toBeLessThan(300);
    expect(await c.db.tag.count()).toBe(1);
    expect(await c.db.titleTag.count()).toBe(0);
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
  it('sem sessão não salva', async () => {
    const c = await makeApp();
    const { titleId } = await seedMovie(c.db);
    const res = await c.app.inject({ method: 'PATCH', url: `${T}/${titleId}`, payload: { tags: [{ name: 'X' }] } });
    expect(res.statusCode).toBe(401);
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
  it('listTags vem em ordem alfabética, todas, com as de contagem 0', async () => {
    const c = await makeApp();
    const { titleId } = await seedMovie(c.db);
    await mkTag(c, { en: 'Anjo' });
    await mkTag(c, { 'pt-BR': 'érico', en: 'Zeta' });
    await patchTags(c, titleId, [{ name: 'Zebra' }, { name: 'Zebra2' }]);
    expect(nameCount((await get(c, '/api/v1/tags')).items)).toEqual([
      { name: 'Anjo', count: 0 }, { name: 'érico', count: 0 }, { name: 'Zebra', count: 1 }, { name: 'Zebra2', count: 1 },
    ]);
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

describe('editar e apagar tag', () => {
  const patch = (c: Ctx, id: number, payload: unknown, headers: Record<string, string> | undefined = c.actorHeaders) =>
    c.app.inject({ method: 'PATCH', url: `/api/v1/tags/${id}`, headers, payload: payload as object });
  const del = (c: Ctx, id: number) => c.app.inject({ method: 'DELETE', url: `/api/v1/tags/${id}`, headers: c.actorHeaders });
  const withTag = async () => {
    const c = await makeApp();
    const { titleId } = await seedMovie(c.db);
    const id = await mkTag(c, { 'pt-BR': 'distopia', en: 'dystopia' }, [4565]);
    await c.app.inject({ method: 'PATCH', url: `${T}/${titleId}`, headers: c.actorHeaders, payload: { tags: [{ id }] } });
    return { c, titleId, id };
  };
  it('renomear tag', async () => {
    const { c, titleId, id } = await withTag();
    const res = await patch(c, id, { names: { 'pt-BR': 'Distopia', en: 'dystopia' } });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ id, name: 'Distopia', names: { 'pt-BR': 'Distopia', en: 'dystopia' }, tmdbKeywordIds: [4565], count: 1 });
    expect(names((await get(c, `${T}/${titleId}`)).tags)).toEqual(['Distopia']);
  });
  it('names substitui o objeto inteiro: tirar um idioma apaga o nome', async () => {
    const { c, id } = await withTag();
    const res = await patch(c, id, { names: { en: 'dystopia' } });
    expect(res.json()).toMatchObject({ name: 'dystopia', names: { en: 'dystopia' } });
    expect(await c.db.tagName.count({ where: { tagId: id } })).toBe(1);
  });
  it('sem nenhum nome ou com nome acima de 100 → 400', async () => {
    const { c, id } = await withTag();
    expect((await patch(c, id, { names: {} })).statusCode).toBe(400);
    expect((await patch(c, id, { names: { en: 'x'.repeat(101) } })).statusCode).toBe(400);
    expect((await patch(c, id, { names: { en: 'x'.repeat(100) } })).statusCode).toBe(200);
  });
  it('nome repetido no mesmo idioma → 409 em português, e nada muda', async () => {
    const { c, id } = await withTag();
    await mkTag(c, { 'pt-BR': 'Ficção' });
    const res = await patch(c, id, { names: { 'pt-BR': 'FICCAO' } });
    expect(res.statusCode).toBe(409);
    expect(res.json().error.message).toBe('Já existe uma tag com esse nome');
    expect((await c.db.tagName.findMany({ where: { tagId: id }, orderBy: { lang: 'asc' } })).map((n) => n.name)).toEqual(['dystopia', 'distopia']);
    // o mesmo nome em outro idioma não choca
    expect((await patch(c, id, { names: { en: 'ficção' } })).statusCode).toBe(200);
  });
  it('a própria tag pode manter o nome (só mudando a caixa)', async () => {
    const { c, id } = await withTag();
    expect((await patch(c, id, { names: { 'pt-BR': 'DISTOPIA' } })).statusCode).toBe(200);
  });
  it('tag inexistente → 404 (editar e apagar)', async () => {
    const c = await makeApp();
    expect((await patch(c, 9999, { names: { en: 'x' } })).statusCode).toBe(404);
    expect((await del(c, 9999)).statusCode).toBe(404);
  });
  it('sem sessão → 401, conta sem classification.manage → 403, e nada muda', async () => {
    const { c, id } = await withTag();
    const res = await patch(c, id, { names: { en: 'x' } }, {});
    expect(res.statusCode).toBe(401);
    const del2 = await c.app.inject({ method: 'DELETE', url: `/api/v1/tags/${id}` });
    expect(del2.statusCode).toBe(401);
    const outra = await accountSession(c.app, c.db, { permissions: ['catalog.write'] });
    expect((await patch(c, id, { names: { en: 'x' } }, outra.headers)).statusCode).toBe(403);
    expect(await c.db.tag.count()).toBe(1);
  });
  it('apagar tag solta dos títulos', async () => {
    const { c, titleId, id } = await withTag();
    const res = await del(c, id);
    expect(res.json()).toEqual({ ok: true });
    expect((await get(c, `${T}/${titleId}`)).tags).toEqual([]);
    expect(await c.db.tag.count()).toBe(0);
    expect(await c.db.tagTmdbKeyword.count()).toBe(0);
    expect(await c.db.titleTag.count()).toBe(0);
  });
  it('editar e apagar entram na atividade como entidade tag', async () => {
    const { c, id } = await withTag();
    await patch(c, id, { names: { 'pt-BR': 'Distopia' } });
    await del(c, id);
    const rows = await c.db.activity.findMany({ where: { entity: 'tag' }, orderBy: { id: 'asc' } });
    expect(rows.map((r) => [r.action, r.entityId])).toEqual([['update', id], ['delete', id]]);
    expect(rows[0]!.summary).toBe('Tag "Distopia" editada');
    expect(rows[1]!.summary).toBe('Tag "Distopia" apagada');
  });
});
