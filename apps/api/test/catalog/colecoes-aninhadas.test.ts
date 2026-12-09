import { afterEach, describe, expect, it } from 'vitest';
import { closeApps, makeApp, seedMovie } from './helpers.js';

afterEach(closeApps);

const T = '/api/v1/titles';
const C = '/api/v1/collections';
type Ctx = Awaited<ReturnType<typeof makeApp>>;
type Item = ({ titleId: number } | { collectionId: number }) & { role?: string };
const get = async (c: Ctx, url: string) => (await c.app.inject({ method: 'GET', headers: c.actorHeaders, url })).json();
const post = async (c: Ctx, name: string, rest: object = {}) =>
  (await c.app.inject({ method: 'POST', url: C, headers: c.actorHeaders, payload: { names: { 'pt-BR': name }, ...rest } })).json() as { id: number };
const patch = (c: Ctx, id: number, payload: object) => c.app.inject({ method: 'PATCH', url: `${C}/${id}`, headers: c.actorHeaders, payload });
const setItems = (c: Ctx, id: number, items: Item[]) => patch(c, id, { items });
const patchTitle = (c: Ctx, id: number, payload: object) => c.app.inject({ method: 'PATCH', url: `${T}/${id}`, headers: c.actorHeaders, payload });
const CICLO = 'Uma coleção não pode ficar dentro dela mesma';

describe('coleções aninhadas', () => {
  it('coleção dentro de duas', async () => {
    const c = await makeApp();
    const marvel = await post(c, 'Marvel');
    const sony = await post(c, 'Sony');
    const homem = await post(c, 'Homem-Aranha');
    expect((await setItems(c, marvel.id, [{ collectionId: homem.id }])).statusCode).toBe(200);
    expect((await setItems(c, sony.id, [{ collectionId: homem.id }])).statusCode).toBe(200);
    const d = await get(c, `${C}/${homem.id}`);
    expect(d.parents).toEqual([{ id: marvel.id, name: 'Marvel' }, { id: sony.id, name: 'Sony' }]);
    const m = await get(c, `${C}/${marvel.id}`);
    expect(m.items).toMatchObject([{ type: 'collection', role: 'main', position: 0, collection: { id: homem.id, name: 'Homem-Aranha' } }]);
  });

  it('recusa ciclo', async () => {
    const c = await makeApp();
    const a = await post(c, 'A');
    const b = await post(c, 'B');
    const cc = await post(c, 'C');
    await setItems(c, a.id, [{ collectionId: b.id }]);
    await setItems(c, b.id, [{ collectionId: cc.id }]);
    const res = await setItems(c, cc.id, [{ collectionId: a.id }]);
    expect(res.statusCode).toBe(409);
    expect(res.json().error.message).toBe(CICLO);
    expect((await get(c, `${C}/${cc.id}`)).items).toEqual([]);
    expect((await setItems(c, a.id, [{ collectionId: a.id }])).statusCode).toBe(409);
    expect((await get(c, `${C}/${a.id}`)).items).toHaveLength(1);
  });

  it('itens com papel e ordem', async () => {
    const c = await makeApp();
    const s = await post(c, 'S');
    const t1 = await seedMovie(c.db, { name: 'Um' });
    const t2 = await seedMovie(c.db, { name: 'Dois' });
    expect((await setItems(c, s.id, [{ titleId: t2.titleId, role: 'prequel' }, { titleId: t1.titleId }])).statusCode).toBe(200);
    const d = await get(c, `${C}/${s.id}`);
    expect(d.items).toMatchObject([
      { type: 'title', role: 'prequel', position: 0, title: { name: 'Dois' } },
      { type: 'title', role: 'main', position: 1, title: { name: 'Um' } },
    ]);
    // sem papel mantém o que tinha; o que fica de fora sai
    await setItems(c, s.id, [{ titleId: t2.titleId }]);
    expect((await get(c, `${C}/${s.id}`)).items).toMatchObject([{ role: 'prequel', position: 0, title: { name: 'Dois' } }]);
    expect((await setItems(c, s.id, [{ titleId: 999 }])).statusCode).toBe(404);
    expect((await setItems(c, s.id, [{ collectionId: 999 }])).statusCode).toBe(404);
    expect((await setItems(c, s.id, [{ titleId: t1.titleId }, { titleId: t1.titleId }])).statusCode).toBe(400);
  });

  it('filtro por coleção traz as descendentes', async () => {
    const c = await makeApp();
    const marvel = await post(c, 'Marvel');
    const homem = await post(c, 'Homem-Aranha');
    const so = await seedMovie(c.db, { name: 'Só no Homem' });
    const ambos = await seedMovie(c.db, { name: 'Nos dois' });
    await seedMovie(c.db, { name: 'Fora' });
    await setItems(c, homem.id, [{ titleId: so.titleId }, { titleId: ambos.titleId }]);
    await setItems(c, marvel.id, [{ collectionId: homem.id }, { titleId: ambos.titleId }]);
    const list = await get(c, `${T}?collection=${marvel.id}`);
    expect(list.items.map((t: { name: string }) => t.name)).toEqual(['Nos dois', 'Só no Homem']);
    expect(list.total).toBe(2);
  });

  it('criar coleção no editar herda a imagem', async () => {
    const c = await makeApp();
    const a = await seedMovie(c.db, { name: 'Mercenários', posterPath: 'tmdb/w500/p.jpg' });
    const b = await seedMovie(c.db, { name: 'Outro' });
    const res = await patchTitle(c, a.titleId, { collections: [{ name: 'Cyberpunk', kind: 'franchise' }] });
    expect(res.statusCode).toBe(200);
    const [col] = res.json().collections;
    expect(col).toMatchObject({ name: 'Cyberpunk', kind: 'franchise', role: 'main' });
    const made = await get(c, `${C}/${col.id}`);
    expect(made.posterUrl).toBe((await get(c, `${T}/${a.titleId}`)).posterUrl);
    expect(made.posterUrl).toBe('/images/tmdb/w500/p.jpg');
    const again = await patchTitle(c, b.titleId, { collections: [{ name: 'cyberpunk' }] });
    expect(again.json().collections.map((x: { id: number }) => x.id)).toEqual([col.id]);
    expect(await c.db.collection.count()).toBe(1);
    expect((await get(c, `${C}/${col.id}`)).count).toBe(2);
  });

  it('trilha do título', async () => {
    const c = await makeApp();
    const marvel = await post(c, 'Marvel');
    const homem = await post(c, 'Homem-Aranha');
    const { titleId } = await seedMovie(c.db);
    await setItems(c, homem.id, [{ titleId }]);
    await setItems(c, marvel.id, [{ collectionId: homem.id }]);
    const marvelHomem = [{ id: marvel.id, name: 'Marvel' }, { id: homem.id, name: 'Homem-Aranha' }];
    expect((await get(c, `${T}/${titleId}`)).collectionPaths).toEqual([marvelHomem]);
    // vários pais dão vários caminhos
    const sony = await post(c, 'Sony');
    await setItems(c, sony.id, [{ collectionId: homem.id }]);
    expect((await get(c, `${T}/${titleId}`)).collectionPaths).toEqual([marvelHomem, [{ id: sony.id, name: 'Sony' }, { id: homem.id, name: 'Homem-Aranha' }]]);
  });

  it('apagar coleção solta as filhas', async () => {
    const c = await makeApp();
    const marvel = await post(c, 'Marvel');
    const homem = await post(c, 'Homem-Aranha');
    await setItems(c, marvel.id, [{ collectionId: homem.id }]);
    const roots = async () => (await get(c, `${C}?root=1`)).items.map((x: { name: string }) => x.name);
    expect(await roots()).toEqual(['Marvel']);
    expect((await c.app.inject({ method: 'DELETE', url: `${C}/${marvel.id}`, headers: c.actorHeaders })).statusCode).toBe(200);
    expect(await roots()).toEqual(['Homem-Aranha']);
  });

  it('trocar imagem pela de um título', async () => {
    const c = await makeApp();
    const marvel = await post(c, 'Marvel');
    const homem = await post(c, 'Homem-Aranha');
    const dentro = await seedMovie(c.db, { name: 'Dentro', posterPath: 'tmdb/w500/d.jpg' });
    await c.db.title.update({ where: { id: dentro.titleId }, data: { backdropPath: 'tmdb/w1280/f.jpg' } });
    const fora = await seedMovie(c.db, { name: 'Fora', posterPath: 'tmdb/w500/x.jpg' });
    await setItems(c, homem.id, [{ titleId: dentro.titleId }]);
    await setItems(c, marvel.id, [{ collectionId: homem.id }]);
    expect((await patch(c, marvel.id, { posterFromTitleId: fora.titleId })).statusCode).toBe(400);
    expect((await patch(c, marvel.id, { backdropFromTitleId: fora.titleId })).statusCode).toBe(400);
    const res = await patch(c, marvel.id, { posterFromTitleId: dentro.titleId, backdropFromTitleId: dentro.titleId });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ posterUrl: '/images/tmdb/w500/d.jpg', backdropUrl: '/images/tmdb/w1280/f.jpg' });
  });

  it('createCollection do TMDB grava todos os nomes; imageFromTitleId copia a imagem', async () => {
    const c = await makeApp();
    const tmdb = await post(c, 'Jogos Vorazes', { tmdbCollectionId: 9, names: { 'pt-BR': 'Jogos Vorazes', en: 'The Hunger Games Collection' } });
    expect(await get(c, `${C}/${tmdb.id}`)).toMatchObject({ names: { 'pt-BR': 'Jogos Vorazes', en: 'The Hunger Games' } });
    const { titleId } = await seedMovie(c.db, { posterPath: 'tmdb/w500/p.jpg' });
    expect(await post(c, 'Manual', { imageFromTitleId: titleId })).toMatchObject({ posterUrl: '/images/tmdb/w500/p.jpg' });
    expect(await post(c, 'Do TMDB sem imagem', { tmdbCollectionId: 10, imageFromTitleId: titleId })).toMatchObject({ posterUrl: '/images/tmdb/w500/p.jpg' });
    const missing = await c.app.inject({ method: 'POST', url: C, headers: c.actorHeaders, payload: { names: { 'pt-BR': 'X' }, imageFromTitleId: 999 } });
    expect(missing.statusCode).toBe(404);
    expect(await c.db.collection.count()).toBe(3);
  });

  it('tirar título de coleção do TMDB pela lista de itens grava a recusa', async () => {
    const c = await makeApp();
    const s = await post(c, 'S', { tmdbCollectionId: 5 });
    const { titleId } = await seedMovie(c.db);
    await setItems(c, s.id, [{ titleId }]);
    await setItems(c, s.id, []);
    expect(await c.db.collectionRefusal.count()).toBe(1);
    await setItems(c, s.id, [{ titleId }]);
    expect(await c.db.collectionRefusal.count()).toBe(0);
  });

  it('trilha corta em 20 caminhos e 10 níveis', async () => {
    const c = await makeApp();
    const { titleId } = await seedMovie(c.db);
    const link = (parent: number, child: number) => c.db.collectionItem.create({ data: { collectionId: parent, childCollectionId: child, position: 0 } });
    // losango triplo repetido 3 vezes: 27 caminhos de 7 coleções
    let bottom = (await post(c, 'X0')).id;
    await setItems(c, bottom, [{ titleId }]);
    for (let level = 1; level <= 3; level++) {
      const top = (await post(c, `X${level}`)).id;
      for (const side of ['A', 'B', 'C']) {
        const mid = (await post(c, `${side}${level}`)).id;
        await link(mid, bottom);
        await link(top, mid);
      }
      bottom = top;
    }
    const paths: { name: string }[][] = (await get(c, `${T}/${titleId}`)).collectionPaths;
    expect(paths).toHaveLength(20);
    expect(paths.every((p) => p.length === 7 && p[0]!.name === 'X3' && p[6]!.name === 'X0')).toBe(true);
    // corrente de 12: a trilha guarda só os 10 níveis mais perto do título
    const { titleId: t2 } = await seedMovie(c.db, { name: 'Fundo' });
    let child = (await post(c, 'N0')).id;
    await setItems(c, child, [{ titleId: t2 }]);
    for (let i = 1; i < 12; i++) {
      const parent = (await post(c, `N${i}`)).id;
      await link(parent, child);
      child = parent;
    }
    const chain: { name: string }[][] = (await get(c, `${T}/${t2}`)).collectionPaths;
    expect(chain.map((p) => p.map((x) => x.name))).toEqual([['N9', 'N8', 'N7', 'N6', 'N5', 'N4', 'N3', 'N2', 'N1', 'N0']]);
  });

  it('coleção do TMDB com nome en já de outra coleção nasce sem ele, em vez de 409', async () => {
    const c = await makeApp();
    const names = { 'pt-BR': 'Alien', en: 'Alien Collection' };
    const a = await post(c, 'Alien', { tmdbCollectionId: 1, names });
    expect(await get(c, `${C}/${a.id}`)).toMatchObject({ names: { 'pt-BR': 'Alien', en: 'Alien' } });
    const res = await c.app.inject({ method: 'POST', url: C, headers: c.actorHeaders, payload: { names, tmdbCollectionId: 2 } });
    expect(res.statusCode).toBe(200);
    expect(res.json().names).toEqual({ 'pt-BR': 'Alien (TMDB 2)' });
  });

  it('contagem soma os títulos das descendentes sem repetir', async () => {
    const c = await makeApp();
    const universo = await post(c, 'Universo', { kind: 'universe' });
    const franquia = await post(c, 'Franquia', { kind: 'franchise' });
    const t1 = await seedMovie(c.db, { name: 'Um' });
    const t2 = await seedMovie(c.db, { name: 'Dois' });
    await setItems(c, franquia.id, [{ titleId: t1.titleId }, { titleId: t2.titleId }]);
    await setItems(c, universo.id, [{ collectionId: franquia.id }]);
    expect((await get(c, `${C}/${universo.id}`)).count).toBe(2);
    expect((await get(c, `${C}?root=1`)).items).toMatchObject([{ id: universo.id, count: 2 }]);
    // título em duas filhas conta uma vez
    const outra = await post(c, 'Outra', { kind: 'franchise' });
    await setItems(c, outra.id, [{ titleId: t1.titleId }]);
    await setItems(c, universo.id, [{ collectionId: franquia.id }, { collectionId: outra.id }]);
    expect((await get(c, `${C}/${universo.id}`)).count).toBe(2);
    expect((await get(c, `${C}/${universo.id}`)).items).toMatchObject([{ collection: { count: 2 } }, { collection: { count: 1 } }]);
    expect((await get(c, C)).items.map((i: { name: string; count: number }) => [i.name, i.count])).toEqual([['Franquia', 2], ['Outra', 1], ['Universo', 2]]);
  });

  it('ciclo gravado à mão no banco não trava os percursos', async () => {
    const c = await makeApp();
    const a = await post(c, 'A');
    const b = await post(c, 'B');
    const { titleId } = await seedMovie(c.db);
    await setItems(c, a.id, [{ titleId }, { collectionId: b.id }]);
    await c.db.collectionItem.create({ data: { collectionId: b.id, childCollectionId: a.id, position: 0 } });
    expect((await get(c, `${T}?collection=${b.id}`)).total).toBe(1);
    expect((await get(c, `${T}/${titleId}`)).collectionPaths).toEqual([[{ id: b.id, name: 'B' }, { id: a.id, name: 'A' }]]);
  });
});
