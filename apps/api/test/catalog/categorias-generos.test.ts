import { afterEach, describe, expect, it } from 'vitest';
import { genreIdsForNames } from '../../src/catalog/genres.js';
import { pickName } from '../../src/catalog/labels.js';
import type { Db } from '../../src/db/index.js';
import { accountSession } from '../auth.helpers.js';
import { closeApps, makeApp, seedMovie } from './helpers.js';
import { insertIncoming, suggestFromFilename } from '../../src/catalog/incoming-store.js';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';

afterEach(closeApps);

const V1 = '/api/v1';
type Ctx = Awaited<ReturnType<typeof makeApp>>;
const send = (c: Ctx, method: 'POST' | 'PATCH' | 'DELETE', url: string, payload?: unknown, headers = c.actorHeaders) =>
  c.app.inject({ method, url: `${V1}${url}`, headers, payload: payload as never });
const get = async (c: Ctx, url: string) => (await c.app.inject({ method: 'GET', headers: c.actorHeaders, url: `${V1}${url}` })).json();
const genre = async (db: Db, slug: string) => (await db.genre.findUniqueOrThrow({ where: { slug } })).id;
const category = async (db: Db, slug: string) => (await db.category.findUniqueOrThrow({ where: { slug } })).id;

describe('nomes por idioma', () => {
  it('pickName segue o idioma', () => {
    expect(pickName([{ lang: 'en', name: 'Action' }, { lang: 'pt-BR', name: 'Ação' }])).toBe('Ação');
    expect(pickName([{ lang: 'en', name: 'Action' }])).toBe('Action');
    expect(pickName([{ lang: 'ja', name: 'アクション' }])).toBe('アクション');
    expect(pickName([])).toBe('');
  });
});

describe('categorias e gêneros do título', () => {
  it('título guarda categorias e gêneros na ordem', async () => {
    const c = await makeApp();
    const { titleId } = await seedMovie(c.db);
    const [anime, isekai, acao, fantasia] = [await category(c.db, 'anime'), await genre(c.db, 'isekai'), await genre(c.db, 'acao'), await genre(c.db, 'fantasia')];
    const res = await send(c, 'PATCH', `/titles/${titleId}`, { categories: [anime], genres: [isekai, acao] });
    expect(res.statusCode).toBe(200);
    const t = res.json();
    expect(t.categories[0].slug).toBe('anime');
    expect(t.genres.map((g: { name: string }) => g.name)).toEqual(['Isekai', 'Ação']);
    expect(t.genres[0].parentId).toBe(fantasia);
  });
  it('gênero novo pelo nome', async () => {
    const c = await makeApp();
    const { titleId } = await seedMovie(c.db);
    const r1 = await send(c, 'PATCH', `/titles/${titleId}`, { genres: [{ name: 'Cyberpunk' }] });
    expect(r1.statusCode).toBe(200);
    const created = await c.db.genreName.findMany({ where: { nameFold: 'cyberpunk' }, select: { lang: true, name: true } });
    expect(created).toEqual([{ lang: 'pt-BR', name: 'Cyberpunk' }]);
    const r2 = await send(c, 'PATCH', `/titles/${titleId}`, { genres: [{ name: 'cyberpunk' }] });
    expect(r2.json().genres[0].id).toBe(r1.json().genres[0].id);
    expect(await c.db.genreName.count({ where: { nameFold: 'cyberpunk' } })).toBe(1);
  });
  it('filtro pelo pai traz os filhos', async () => {
    const c = await makeApp();
    const { titleId } = await seedMovie(c.db, { name: 'Re:Zero' });
    await seedMovie(c.db, { name: 'Outro' });
    await send(c, 'PATCH', `/titles/${titleId}`, { genres: [await genre(c.db, 'isekai')] });
    const list = await get(c, `/titles?genre=${await genre(c.db, 'fantasia')}`);
    expect(list.items.map((t: { id: number }) => t.id)).toEqual([titleId]);
    expect(list.total).toBe(1);
  });
  it('filtro por categoria', async () => {
    const c = await makeApp();
    const a = await seedMovie(c.db, { name: 'Akira' });
    await seedMovie(c.db, { name: 'Duna' });
    await send(c, 'PATCH', `/titles/${a.titleId}`, { categories: [await category(c.db, 'anime')] });
    const list = await get(c, '/titles?category=anime');
    expect(list.items.map((t: { name: string }) => t.name)).toEqual(['Akira']);
  });
  it('formato anime não existe mais', async () => {
    const c = await makeApp();
    const { titleId } = await seedMovie(c.db);
    expect((await send(c, 'PATCH', `/titles/${titleId}`, { kind: 'anime' })).statusCode).toBe(400);
  });
  it('categoria inexistente → 404', async () => {
    const c = await makeApp();
    const { titleId } = await seedMovie(c.db);
    expect((await send(c, 'PATCH', `/titles/${titleId}`, { categories: [9999] })).statusCode).toBe(404);
  });
  it('404 de categoria ou gênero não deixa tag nem gênero criado pelo nome', async () => {
    const c = await makeApp();
    const { titleId } = await seedMovie(c.db);
    const genres = await c.db.genre.count();
    expect((await send(c, 'PATCH', `/titles/${titleId}`, { tags: [{ name: 'Nova' }], genres: [{ name: 'Gênero novo' }], categories: [9999] })).statusCode).toBe(404);
    expect((await send(c, 'PATCH', `/titles/${titleId}`, { tags: [{ name: 'Nova' }], genres: [{ name: 'Gênero novo' }, 9999] })).statusCode).toBe(404);
    expect((await send(c, 'POST', '/titles', { kind: 'movie', name: 'X', genres: [{ name: 'Gênero novo' }], categories: [9999] })).statusCode).toBe(404);
    expect((await get(c, '/tags')).items.map((t: { name: string }) => t.name)).not.toContain('Nova');
    expect(await c.db.genre.count()).toBe(genres);
  });
});

describe('rotas de categorias', () => {
  it('lista na ordem, com a contagem e os nomes', async () => {
    const c = await makeApp();
    const { titleId } = await seedMovie(c.db);
    await send(c, 'PATCH', `/titles/${titleId}`, { categories: [await category(c.db, 'anime')] });
    const { items } = await get(c, '/categories');
    expect(items.map((x: { slug: string }) => x.slug)).toEqual(['anime', 'documentario', 'infantil', 'reality', 'talk-show', 'novela', 'stand-up']);
    expect(items[0]).toMatchObject({ name: 'Anime', names: { 'pt-BR': 'Anime', en: 'Anime' }, position: 0, count: 1 });
    expect(items[1].count).toBe(0);
  });
  it('cria com slug a partir do nome, no fim da lista, e registra a atividade', async () => {
    const c = await makeApp();
    const res = await send(c, 'POST', '/categories', { names: { 'pt-BR': 'Clássicos do Cinema' } });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ slug: 'classicos-do-cinema', name: 'Clássicos do Cinema', position: 7, count: 0 });
    const again = await send(c, 'POST', '/categories', { names: { en: 'Clássicos-do cinema!' } });
    expect(again.json().slug).toBe('classicos-do-cinema-2');
    const act = await c.db.activity.findFirst({ where: { entity: 'category', entityId: res.json().id } });
    expect(act).toMatchObject({ action: 'create', actor: 'Ana' });
  });
  it('nome repetido no mesmo idioma é recusado', async () => {
    const c = await makeApp();
    const res = await send(c, 'POST', '/categories', { names: { 'pt-BR': 'anime' } });
    expect(res.statusCode).toBe(409);
    expect(res.json().error.message).toBe('Já existe uma categoria com esse nome');
    // o mesmo nome em outro idioma entra
    expect((await send(c, 'POST', '/categories', { names: { ja: 'Anime' } })).statusCode).toBe(200);
  });
  it('sem sessão não cria (401); conta sem classification.manage, 403', async () => {
    const c = await makeApp();
    const res = await send(c, 'POST', '/categories', { names: { 'pt-BR': 'Nova' } }, {});
    expect(res.statusCode).toBe(401);
    expect(res.json().error.code).toBe('UNAUTHORIZED');
    const outra = await accountSession(c.app, c.db, { permissions: ['catalog.write'] });
    expect((await send(c, 'POST', '/categories', { names: { 'pt-BR': 'Nova' } }, outra.headers)).statusCode).toBe(403);
  });
  it('editar troca todos os nomes (apaga o idioma que saiu) e reordena pelo índice', async () => {
    const c = await makeApp();
    const anime = await category(c.db, 'anime');
    const res = await send(c, 'PATCH', `/categories/${anime}`, { names: { 'pt-BR': 'Animes' }, position: 2 });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ name: 'Animes', names: { 'pt-BR': 'Animes' }, position: 2 });
    const { items } = await get(c, '/categories');
    expect(items.map((x: { slug: string }) => x.slug)).toEqual(['documentario', 'infantil', 'anime', 'reality', 'talk-show', 'novela', 'stand-up']);
    expect(items.map((x: { position: number }) => x.position)).toEqual([0, 1, 2, 3, 4, 5, 6]);
    // posição além do fim vai para o fim
    await send(c, 'PATCH', `/categories/${anime}`, { position: 99 });
    expect((await get(c, '/categories')).items.at(-1).slug).toBe('anime');
    expect(await c.db.activity.count({ where: { entity: 'category', entityId: anime, action: 'update' } })).toBe(2);
  });
  it('editar com nome de outra categoria → 409; 404 em categoria inexistente', async () => {
    const c = await makeApp();
    const anime = await category(c.db, 'anime');
    expect((await send(c, 'PATCH', `/categories/${anime}`, { names: { 'pt-BR': 'Novela' } })).statusCode).toBe(409);
    expect((await send(c, 'PATCH', `/categories/${anime}`, { names: { 'pt-BR': 'ANIME', en: 'Anime' } })).statusCode).toBe(200);
    expect((await send(c, 'PATCH', '/categories/9999', { position: 0 })).statusCode).toBe(404);
  });
  it('apagar categoria solta os gêneros', async () => {
    const c = await makeApp();
    const { titleId } = await seedMovie(c.db);
    const anime = await category(c.db, 'anime');
    await send(c, 'PATCH', `/titles/${titleId}`, { categories: [anime] });
    expect((await send(c, 'DELETE', `/categories/${anime}`)).statusCode).toBe(200);
    expect((await c.db.genre.findUniqueOrThrow({ where: { slug: 'isekai' } })).categoryId).toBeNull();
    expect((await get(c, `/titles/${titleId}`)).categories).toEqual([]);
    expect(await c.db.activity.count({ where: { entity: 'category', entityId: anime, action: 'delete' } })).toBe(1);
    expect((await send(c, 'DELETE', `/categories/${anime}`)).statusCode).toBe(404);
  });
});

describe('rotas de gêneros', () => {
  it('cria filho preso a uma categoria; lista achatada com a contagem direta', async () => {
    const c = await makeApp();
    const [fantasia, anime] = [await genre(c.db, 'fantasia'), await category(c.db, 'anime')];
    const res = await send(c, 'POST', '/genres', { names: { 'pt-BR': 'Dark fantasy', en: 'Dark fantasy' }, parentId: fantasia, categoryId: anime });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ slug: null, name: 'Dark fantasy', parentId: fantasia, categoryId: anime, tmdbGenreId: null, count: 0 });
    const { titleId } = await seedMovie(c.db);
    await send(c, 'PATCH', `/titles/${titleId}`, { genres: [res.json().id] });
    const { items } = await get(c, '/genres');
    expect(items.find((g: { id: number }) => g.id === res.json().id).count).toBe(1);
    expect(items.find((g: { id: number }) => g.id === fantasia).count).toBe(0);
    expect(await c.db.activity.count({ where: { entity: 'genre', entityId: res.json().id, action: 'create' } })).toBe(1);
    expect((await send(c, 'POST', '/genres', { names: { 'pt-BR': 'X' }, parentId: 9999 })).statusCode).toBe(404);
    expect((await send(c, 'POST', '/genres', { names: { 'pt-BR': 'X' }, categoryId: 9999 })).statusCode).toBe(404);
  });
  it('gênero dentro dele mesmo é recusado', async () => {
    const c = await makeApp();
    const [fantasia, isekai] = [await genre(c.db, 'fantasia'), await genre(c.db, 'isekai')];
    for (const parentId of [isekai, fantasia]) {
      const res = await send(c, 'PATCH', `/genres/${fantasia}`, { parentId });
      expect(res.statusCode).toBe(409);
      expect(res.json().error.message).toBe('Um gênero não pode ficar dentro dele mesmo');
    }
    expect((await c.db.genre.findUniqueOrThrow({ where: { id: fantasia } })).parentId).toBeNull();
  });
  it('editar move de pai, solta da categoria e troca os nomes', async () => {
    const c = await makeApp();
    const [isekai, aventura] = [await genre(c.db, 'isekai'), await genre(c.db, 'aventura')];
    const res = await send(c, 'PATCH', `/genres/${isekai}`, { parentId: aventura, categoryId: null, names: { en: 'Isekai' } });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ parentId: aventura, categoryId: null, names: { en: 'Isekai' }, name: 'Isekai' });
    expect((await send(c, 'PATCH', `/genres/${isekai}`, { parentId: null })).json().parentId).toBeNull();
    expect((await send(c, 'PATCH', `/genres/${isekai}`, { names: { 'pt-BR': 'ação' } })).statusCode).toBe(409);
    expect(await c.db.activity.count({ where: { entity: 'genre', entityId: isekai, action: 'update' } })).toBe(2);
  });
  it('apagar gênero solta os filhos para a raiz e sai dos títulos', async () => {
    const c = await makeApp();
    const [fantasia, isekai] = [await genre(c.db, 'fantasia'), await genre(c.db, 'isekai')];
    const { titleId } = await seedMovie(c.db);
    await send(c, 'PATCH', `/titles/${titleId}`, { genres: [fantasia, isekai] });
    expect((await send(c, 'DELETE', `/genres/${fantasia}`)).statusCode).toBe(200);
    expect((await c.db.genre.findUniqueOrThrow({ where: { id: isekai } })).parentId).toBeNull();
    expect((await get(c, `/titles/${titleId}`)).genres.map((g: { id: number }) => g.id)).toEqual([isekai]);
    expect(await c.db.activity.count({ where: { entity: 'genre', entityId: fantasia, action: 'delete' } })).toBe(1);
  });
});

describe('gêneros do banco antigo', () => {
  it('genreIdsForNames usa a semente, desdobra os nomes duplos, tira categorias e cria o que não casar', async () => {
    const c = await makeApp();
    const r = await genreIdsForNames(c.db, ['Action & Adventure', 'Kids', 'drama', 'Ação', 'Cyberpunk', 'TV Movie']);
    const slugs = await Promise.all(r.genreIds.map(async (id) => (await c.db.genre.findUniqueOrThrow({ where: { id } })).slug));
    expect(slugs).toEqual(['acao', 'aventura', 'drama', null]);
    expect(r.categoryIds).toEqual([await category(c.db, 'infantil')]);
  });
});

describe('classificar', () => {
  it('classificar anime como série', async () => {
    const c = await makeApp({ scanIntervalMs: 0 });
    await c.app.ready();
    const rel = 'importar/Frieren.S01E01.mkv';
    mkdirSync(path.join(c.dataDir, 'importar'), { recursive: true });
    writeFileSync(path.join(c.dataDir, rel), 'video');
    const id = await insertIncoming(c.db, { path: rel, originalName: path.basename(rel), size: 5, ...suggestFromFilename(path.basename(rel)) });
    const [anime, acao] = [await category(c.db, 'anime'), await genre(c.db, 'acao')];
    const res = await send(c, 'POST', `/incoming/${id}/classify`, {
      newTitle: { kind: 'series', name: 'Frieren', categories: [anime], genres: [acao], tmdbId: 209867, tmdbKind: 'tv' }, seasonNumber: 1, episodeNumber: 1,
    });
    expect(res.statusCode).toBe(200);
    const t = await get(c, `/titles/${res.json().titleId}`);
    expect(t).toMatchObject({ kind: 'series', categories: [{ slug: 'anime' }], genres: [{ id: acao }] });
    expect(await c.db.season.count({ where: { titleId: t.id } })).toBe(1);
  });
});
