import { afterEach, describe, expect, it, vi } from 'vitest';
import { collectionName } from '../../src/catalog/collections.js';
import { accountSession } from '../auth.helpers.js';
import { closeApps, makeApp, seedMovie } from './helpers.js';

afterEach(closeApps);

const T = '/api/v1/titles';
const C = '/api/v1/collections';
type Ctx = Awaited<ReturnType<typeof makeApp>>;
type Ref = { id: number; role?: string } | { tmdbId: number; name: string; posterPath: string | null; backdropPath: string | null };
const patchCols = (c: Ctx, id: number, collections: Ref[]) =>
  c.app.inject({ method: 'PATCH', url: `${T}/${id}`, headers: c.actorHeaders, payload: { collections } });
const get = async (c: Ctx, url: string) => (await c.app.inject({ method: 'GET', headers: c.actorHeaders, url })).json();
/** Cria a coleção com `name` como o nome pt-BR (o resto do corpo vai como veio). */
const post = (c: Ctx, { name, ...rest }: { name: string } & Record<string, unknown>) =>
  c.app.inject({ method: 'POST', url: C, headers: c.actorHeaders, payload: { names: { 'pt-BR': name }, ...rest } });
const patch = (c: Ctx, id: number, payload: object) => c.app.inject({ method: 'PATCH', url: `${C}/${id}`, headers: c.actorHeaders, payload });
const jv = (tmdbId = 131635, name = 'Jogos Vorazes: Coleção') => ({ tmdbId, name, posterPath: '/c.jpg', backdropPath: null });
/** Nomes dos títulos da coleção, na ordem dos itens. */
const names = (d: { items: { type: string; title?: { name: string } }[] }) => d.items.flatMap((i) => (i.type === 'title' ? [i.title!.name] : []));
const idName = (cols: { id: number; name: string }[]) => cols.map(({ id, name }) => ({ id, name }));

describe('coleções', () => {
  it('nome do TMDB perde o sufixo', () => {
    expect(collectionName('Jogos Vorazes: Coleção')).toBe('Jogos Vorazes');
    expect(collectionName('Alien - Coleção')).toBe('Alien');
    expect(collectionName('Alien Collection')).toBe('Alien');
    expect(collectionName('Alien coleção ')).toBe('Alien');
  });

  it('salvar título com coleção do TMDB cria e põe na ordem do ano', async () => {
    const c = await makeApp();
    for (const [name, year] of [['JV1', 2012], ['JV3', 2015], ['JV2', 2013]] as const) {
      const { titleId } = await seedMovie(c.db, { name, year });
      expect((await patchCols(c, titleId, [jv()])).statusCode).toBe(200);
    }
    expect(await c.db.collection.count()).toBe(1);
    const { id } = (await c.db.collection.findFirst())!;
    const d = await get(c, `${C}/${id}`);
    expect(names(d)).toEqual(['JV1', 'JV2', 'JV3']);
    expect(d.name).toBe('Jogos Vorazes');
    expect(d.count).toBe(3);
    expect(d.posterUrl).toBe('/images/tmdb/w500/c.jpg');
  });

  it('coleção manual com o mesmo nome adota o id do TMDB', async () => {
    const c = await makeApp();
    await post(c, { name: 'Jogos Vorazes' });
    const { titleId } = await seedMovie(c.db, { year: 2012 });
    await patchCols(c, titleId, [jv()]);
    expect(await c.db.collection.count()).toBe(1);
    expect((await c.db.collection.findFirst())!.tmdbCollectionId).toBe(131635);
  });

  it('mesmo nome com outro id leva o ano', async () => {
    const c = await makeApp();
    await post(c, { name: 'Alien', tmdbCollectionId: 1 });
    const { titleId } = await seedMovie(c.db, { name: 'Alien 1979', year: 1979 });
    const res = await patchCols(c, titleId, [{ tmdbId: 2, name: 'Alien', posterPath: null, backdropPath: null }]);
    expect(res.json().collections.map((x: { name: string }) => x.name)).toEqual(['Alien (1979)']);
  });

  it('createCollection com o mesmo tmdb devolve a existente', async () => {
    const c = await makeApp();
    const a = (await post(c, { name: 'JV', tmdbCollectionId: 7 })).json();
    const b = await post(c, { name: 'Outro nome', tmdbCollectionId: 7 });
    expect(b.statusCode).toBe(200);
    expect(b.json().id).toBe(a.id);
    expect(await c.db.collection.count()).toBe(1);
  });

  it('tirar título de coleção do TMDB grava recusa; pôr de novo apaga', async () => {
    const c = await makeApp();
    const { titleId } = await seedMovie(c.db);
    await patchCols(c, titleId, [jv()]);
    const { id } = (await c.db.collection.findFirst())!;
    expect((await patchCols(c, titleId, [])).json().collections).toEqual([]);
    expect(await c.db.collectionItem.count()).toBe(0);
    expect(await c.db.collectionRefusal.count()).toBe(1);
    await patchCols(c, titleId, [{ id }]);
    expect(await c.db.collectionRefusal.count()).toBe(0);
    expect(await c.db.collectionItem.count()).toBe(1);
  });

  it('sugestão do TMDB respeita recusa; só a escolha por id repõe', async () => {
    const c = await makeApp();
    const { titleId } = await seedMovie(c.db);
    await patchCols(c, titleId, [jv()]);
    const { id } = (await c.db.collection.findFirst())!;
    await patchCols(c, titleId, []);
    expect(await c.db.collectionRefusal.count()).toBe(1);
    const again = await patchCols(c, titleId, [jv()]);
    expect(again.statusCode).toBe(200);
    expect(again.json().collections).toEqual([]);
    expect(await c.db.collectionItem.count()).toBe(0);
    expect(await c.db.collectionRefusal.count()).toBe(1);
    const back = await patchCols(c, titleId, [{ id }]);
    expect(back.json().collections.map((x: { id: number }) => x.id)).toEqual([id]);
    expect(await c.db.collectionRefusal.count()).toBe(0);
  });

  it('tirar de coleção manual não grava recusa', async () => {
    const c = await makeApp();
    const { titleId } = await seedMovie(c.db);
    const { id } = (await post(c, { name: 'Minha' })).json();
    await patchCols(c, titleId, [{ id }]);
    await patchCols(c, titleId, []);
    expect(await c.db.collectionRefusal.count()).toBe(0);
  });

  it('título em duas coleções', async () => {
    const c = await makeApp();
    const { titleId } = await seedMovie(c.db);
    const a = (await post(c, { name: 'A' })).json();
    const b = (await post(c, { name: 'B' })).json();
    const res = await patchCols(c, titleId, [{ id: a.id }, { id: b.id }]);
    expect(idName(res.json().collections)).toEqual([{ id: a.id, name: 'A' }, { id: b.id, name: 'B' }]);
    expect(res.json().collections[0]).toMatchObject({ kind: 'franchise', role: 'main', position: 0 });
    expect((await get(c, `${T}/${titleId}`)).collectionPaths).toEqual([[{ id: a.id, name: 'A' }], [{ id: b.id, name: 'B' }]]);
  });

  it('{ id } sem papel mantém o papel que o título já tem; com papel, troca; ligação nova entra como main', async () => {
    const c = await makeApp();
    const { titleId } = await seedMovie(c.db);
    const a = (await post(c, { name: 'A' })).json();
    const b = (await post(c, { name: 'B' })).json();
    expect((await patchCols(c, titleId, [{ id: a.id, role: 'spinoff' }])).json().collections[0].role).toBe('spinoff');
    // o editar da web manda só { id }: salvar não pode zerar o papel
    const res = await patchCols(c, titleId, [{ id: a.id }, { id: b.id }]);
    expect(res.json().collections.map((x: { name: string; role: string }) => [x.name, x.role])).toEqual([['A', 'spinoff'], ['B', 'main']]);
    expect((await patchCols(c, titleId, [{ id: a.id, role: 'prequel' }, { id: b.id }])).json().collections.map((x: { role: string }) => x.role))
      .toEqual(['prequel', 'main']);
  });

  it('coleção inexistente em collections dá 404 e não cria nenhuma', async () => {
    const c = await makeApp();
    const { titleId } = await seedMovie(c.db);
    expect((await patchCols(c, titleId, [jv(), { id: 999 }])).statusCode).toBe(404);
    expect((await patchCols(c, titleId, [{ ...jv(), posterPath: 'lixo' }])).statusCode).toBe(400);
    expect(await c.db.collection.count()).toBe(0);
  });

  it('terceiro nome igual leva o id do TMDB; esgotado dá 409', async () => {
    const c = await makeApp();
    await post(c, { name: 'Alien', tmdbCollectionId: 1 });
    const a = await seedMovie(c.db, { name: 'A', year: 1979 });
    const b = await seedMovie(c.db, { name: 'B', year: 1979 });
    const d = await seedMovie(c.db, { name: 'D', year: 1979 });
    const alien = (id: number) => ({ tmdbId: id, name: 'Alien', posterPath: null, backdropPath: null });
    expect((await patchCols(c, a.titleId, [alien(2)])).json().collections[0].name).toBe('Alien (1979)');
    expect((await patchCols(c, b.titleId, [alien(3)])).json().collections[0].name).toBe('Alien (TMDB 3)');
    await c.db.collection.create({
      data: { names: { create: { lang: 'pt-BR', name: 'Alien (TMDB 4)', nameFold: 'alien (tmdb 4)' } }, createdAt: new Date(), updatedAt: new Date() },
    });
    const res = await patchCols(c, d.titleId, [alien(4)]);
    expect(res.statusCode).toBe(409);
    expect(await c.db.collection.count()).toBe(4);
  });

  it('nome com sufixo cabe em 255 caracteres', async () => {
    const c = await makeApp();
    const long = 'x'.repeat(255);
    await post(c, { name: long, tmdbCollectionId: 1 });
    const { titleId } = await seedMovie(c.db, { year: 1979 });
    const res = await patchCols(c, titleId, [{ tmdbId: 2, name: long, posterPath: null, backdropPath: null }]);
    const name: string = res.json().collections[0].name;
    expect(name).toHaveLength(255);
    expect(name.endsWith(' (1979)')).toBe(true);
  });

  it('busca por coleção escapa % e _', async () => {
    const c = await makeApp();
    await post(c, { name: 'Saga' });
    await post(c, { name: '100%' });
    expect((await get(c, `${C}?q=%25`)).total).toBe(1);
    expect((await get(c, `${C}?q=_`)).total).toBe(0);
  });

  it('reordenar', async () => {
    const c = await makeApp();
    const { id } = (await post(c, { name: 'S' })).json();
    const ids: number[] = [];
    for (const [name, year] of [['A', 2001], ['B', 2002], ['C', 2003]] as const) {
      const { titleId } = await seedMovie(c.db, { name, year });
      await patchCols(c, titleId, [{ id }]);
      ids.push(titleId);
    }
    const items = (order: number[]) => order.map((titleId) => ({ titleId }));
    expect((await patch(c, id, { items: [{ titleId: ids[2]!, role: 'sequel' }, ...items([ids[1]!, ids[0]!])] })).statusCode).toBe(200);
    const d = await get(c, `${C}/${id}`);
    expect(names(d)).toEqual(['C', 'B', 'A']);
    expect(d.items.map((i: { type: string; role: string; position: number }) => [i.type, i.role, i.position]))
      .toEqual([['title', 'sequel', 0], ['title', 'main', 1], ['title', 'main', 2]]);
    expect(d.parents).toEqual([]);
    // sem papel, o item mantém o que tinha
    await patch(c, id, { items: items(ids) });
    expect((await get(c, `${C}/${id}`)).items.map((i: { role: string }) => i.role)).toEqual(['main', 'main', 'sequel']);
    // a lista substitui os itens: quem fica de fora sai; coleção entra como item
    const other = (await post(c, { name: 'Outra' })).json();
    expect((await patch(c, id, { items: [...items([ids[0]!, ids[1]!]), { collectionId: other.id }] })).statusCode).toBe(200);
    const after = await get(c, `${C}/${id}`);
    expect(names(after)).toEqual(['A', 'B']);
    expect(after.items.map((i: { type: string; position: number }) => [i.type, i.position])).toEqual([['title', 0], ['title', 1], ['collection', 2]]);
    const dup = await patch(c, id, { items: items([ids[0]!, ids[0]!]) });
    expect(dup.statusCode).toBe(400);
    expect(dup.json().error.code).toBe('VALIDATION');
  });

  it('renomear para nome existente dá 409', async () => {
    const c = await makeApp();
    await post(c, { name: 'Alien' });
    const { id } = (await post(c, { name: 'Predador' })).json();
    expect((await patch(c, id, { names: { 'pt-BR': 'ALIEN' } })).statusCode).toBe(409);
    expect((await post(c, { name: 'alien' })).statusCode).toBe(409);
    const ok = (await patch(c, id, { names: { 'pt-BR': 'Predador 2', en: 'Predator 2' }, kind: 'saga' })).json();
    expect(ok).toMatchObject({ name: 'Predador 2', names: { 'pt-BR': 'Predador 2', en: 'Predator 2' }, kind: 'saga' });
  });

  it('apagar coleção mantém os títulos', async () => {
    const c = await makeApp();
    const { titleId } = await seedMovie(c.db);
    const { id } = (await post(c, { name: 'S' })).json();
    await patchCols(c, titleId, [{ id }]);
    const before = await c.db.title.count();
    const res = await c.app.inject({ method: 'DELETE', url: `${C}/${id}`, headers: c.actorHeaders });
    expect(res.statusCode).toBe(200);
    expect(await c.db.title.count()).toBe(before);
    expect(await c.db.collection.count()).toBe(0);
    expect(await c.db.collectionItem.count()).toBe(0);
  });

  it('filtro collection no catálogo e lista de coleções', async () => {
    const c = await makeApp();
    const a = await seedMovie(c.db, { name: 'A' });
    await seedMovie(c.db, { name: 'B' });
    const { id } = (await post(c, { name: 'Saga' })).json();
    await patchCols(c, a.titleId, [{ id }]);
    const list = await get(c, `${T}?collection=${id}`);
    expect(list.items.map((t: { name: string }) => t.name)).toEqual(['A']);
    const cols = await get(c, `${C}?q=SAG`);
    expect(cols.total).toBe(1);
    expect(cols.items[0].count).toBe(1);
  });

  it('atividade da coleção', async () => {
    const c = await makeApp();
    const { id } = (await post(c, { name: 'Saga' })).json();
    const row = await c.db.activity.findFirst({ where: { entity: 'collection', entityId: id } });
    expect(row?.action).toBe('create');
  });

  describe('preenchimento em lote pelo TMDB', () => {
    const FILL = `${C}/tmdb-fill`;
    const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
    // filmes 11 e 12 são da coleção; o dublê pode falhar a partir do id dado
    const tmdbDouble = (failFrom?: number) =>
      vi.fn(async (u: URL) => {
        const id = Number(new URL(String(u)).pathname.split('/').pop());
        if (failFrom !== undefined && id >= failFrom) return json({}, 500);
        return json({ id, title: `F${id}`, belongs_to_collection: { id: 131635, name: 'Jogos Vorazes: Coleção', poster_path: '/c.jpg', backdrop_path: null } });
      });
    const setup = async (f = tmdbDouble()) => {
      const c = await makeApp({ fetch: f as never, tmdbIntervalMs: 0 }, { TMDB_API_TOKEN: 'k3y' });
      const ids: number[] = [];
      for (const [i, year] of [2012, 2013].entries()) {
        const { titleId } = await seedMovie(c.db, { name: `JV${i + 1}`, year });
        await c.db.title.update({ where: { id: titleId }, data: { tmdbKind: 'movie', tmdbId: 11 + i } });
        ids.push(titleId);
      }
      return { c, ids };
    };
    const fill = (c: Ctx) => c.app.inject({ method: 'POST', url: FILL, headers: c.actorHeaders });

    it('lote põe filmes na coleção do TMDB', async () => {
      const { c } = await setup();
      const res = await fill(c);
      expect(res.statusCode).toBe(200);
      expect(res.json()).toMatchObject({ added: 2, collections: [{ name: 'Jogos Vorazes', added: 2 }] });
      expect(await c.db.collectionItem.count()).toBe(2);
      expect((await c.db.activity.findFirst({ where: { entity: 'collection', action: 'update' } }))?.summary).toContain('2 títulos');
    });

    it('lote pula recusa', async () => {
      const { c, ids } = await setup();
      const { id } = (await post(c, { name: 'Jogos Vorazes', tmdbCollectionId: 131635 })).json();
      for (const titleId of ids) await c.db.collectionRefusal.create({ data: { collectionId: id, titleId } });
      expect((await fill(c)).json().added).toBe(0);
      expect(await c.db.collectionItem.count()).toBe(0);
    });

    it('lote não duplica quem já está', async () => {
      const { c } = await setup();
      await fill(c);
      expect((await fill(c)).json()).toMatchObject({ added: 0, collections: [] });
    });

    it('lote para no TMDB fora', async () => {
      const { c } = await setup(tmdbDouble(12));
      const res = await fill(c);
      expect(res.statusCode).toBe(503);
      expect(await c.db.collectionItem.count()).toBe(1);
    });

    it('sem sessão não preenche', async () => {
      const { c } = await setup();
      expect((await c.app.inject({ method: 'POST', url: FILL })).statusCode).toBe(401);
    });
  });

  it('sem sessão não cria (401); conta sem collections.manage, 403', async () => {
    const c = await makeApp();
    const res = await c.app.inject({ method: 'POST', url: C, payload: { names: { 'pt-BR': 'X' } } });
    expect(res.statusCode).toBe(401);
    expect(res.json().error.code).toBe('UNAUTHORIZED');
    const outra = await accountSession(c.app, c.db, { permissions: ['catalog.write'] });
    expect((await c.app.inject({ method: 'POST', url: C, headers: outra.headers, payload: { names: { 'pt-BR': 'X' } } })).statusCode).toBe(403);
    expect(await c.db.collection.count()).toBe(0);
  });
});
