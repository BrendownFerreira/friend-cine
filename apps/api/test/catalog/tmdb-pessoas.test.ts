import { afterEach, describe, expect, it, vi } from 'vitest';
import { refreshTitleTmdb } from '../../src/catalog/tmdb-refresh.js';
import { createTmdbClient } from '../../src/tmdb/client.js';
import { closeApps, makeApp, seedMovie } from './helpers.js';

afterEach(closeApps);

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
const client = (body: unknown) => {
  const f = vi.fn(async () => json(body));
  return { tmdb: createTmdbClient({ apiKey: 'k3y', fetch: f as never }), f };
};
const append = (f: ReturnType<typeof client>['f']) => new URL(String((f.mock.calls[0] as unknown[])[0])).searchParams.get('append_to_response');

// ---- leitura ----

describe('leitura do TMDB: elenco, direção, criação e empresas', () => {
  it('nome de pessoa e de empresa é cortado em 255 caracteres sem partir par substituto', async () => {
    const longo = 'a'.repeat(254) + '😀😀';
    const { tmdb } = client({ id: 1, title: 'F', credits: { cast: [{ id: 5, name: longo, order: 0 }], crew: [] }, production_companies: [{ id: 2, name: longo }] });
    const det = await tmdb.details('movie', 1);
    expect(det.cast[0]!.name).toBe('a'.repeat(254) + '😀');
    expect(det.studios[0]!.name).toBe('a'.repeat(254) + '😀');
  });

  it('o cache guarda o resultado já mapeado: a segunda chamada devolve o mesmo objeto, sem ir à rede', async () => {
    const { tmdb, f } = client({ id: 1, title: 'F', credits: { cast: [], crew: [] } });
    const a = await tmdb.details('movie', 1);
    const b = await tmdb.details('movie', 1);
    expect(b).toBe(a);
    expect(f).toHaveBeenCalledTimes(1);
    await tmdb.details('movie', 1, { fresh: true });
    expect(f).toHaveBeenCalledTimes(2);
    expect(await tmdb.details('movie', 1)).toBe(a);
    expect(f).toHaveBeenCalledTimes(2);
  });

  const ator = (id: number, order: number, extra: Record<string, unknown> = {}) => ({ id, name: `Ator ${id}`, profile_path: `/a${id}.jpg`, character: `Papel ${id}`, order, ...extra });

  it('filme: os 20 primeiros do elenco pela order, mesmo com a lista fora de ordem', async () => {
    const cast = Array.from({ length: 25 }, (_, i) => ator(100 + i, i)).reverse();
    const { tmdb, f } = client({ id: 1, title: 'F', credits: { cast, crew: [] } });
    const det = await tmdb.details('movie', 1);
    expect(det.cast).toHaveLength(20);
    expect(det.cast.map((c) => c.tmdbId)).toEqual(Array.from({ length: 20 }, (_, i) => 100 + i));
    expect(det.cast[0]).toEqual({ tmdbId: 100, name: 'Ator 100', profilePath: '/a100.jpg', character: 'Papel 100' });
    expect(append(f)).toBe('keywords,release_dates,credits,videos,images');
  });

  it('filme: direção só de job Director, sem repetir a pessoa', async () => {
    const { tmdb } = client({
      id: 1, title: 'F',
      credits: {
        cast: [],
        crew: [
          { id: 7, name: 'Diretora', profile_path: '/d.jpg', job: 'Director' },
          { id: 8, name: 'Produtor', profile_path: null, job: 'Producer' },
          { id: 7, name: 'Diretora', profile_path: '/d.jpg', job: 'Director' },
          { id: 9, name: 'Codiretor', profile_path: null, job: 'Director' },
        ],
      },
    });
    const det = await tmdb.details('movie', 1);
    expect(det.directors).toEqual([{ tmdbId: 7, name: 'Diretora', profilePath: '/d.jpg' }, { tmdbId: 9, name: 'Codiretor', profilePath: null }]);
    expect(det.creators).toEqual([]);
  });

  it('série: elenco do aggregate_credits, personagem do papel com mais episódios; criadores do created_by', async () => {
    const { tmdb, f } = client({
      id: 2, name: 'S',
      aggregate_credits: {
        cast: [
          { id: 20, name: 'B', profile_path: null, order: 1, roles: [{ character: 'Convidado', episode_count: 1 }] },
          { id: 10, name: 'A', profile_path: '/a.jpg', order: 0, roles: [{ character: 'Rara', episode_count: 2 }, { character: 'Principal', episode_count: 30 }, { character: 'Outra', episode_count: 5 }] },
          { id: 30, name: 'C', profile_path: null, order: 2, roles: [] },
        ],
      },
      created_by: [{ id: 5, name: 'Criador', profile_path: '/c.jpg' }, { id: 5, name: 'Criador', profile_path: '/c.jpg' }, { name: 'Sem id' }],
    });
    const det = await tmdb.details('tv', 2);
    expect(det.cast).toEqual([
      { tmdbId: 10, name: 'A', profilePath: '/a.jpg', character: 'Principal' },
      { tmdbId: 20, name: 'B', profilePath: null, character: 'Convidado' },
      { tmdbId: 30, name: 'C', profilePath: null, character: null },
    ]);
    expect(det.creators).toEqual([{ tmdbId: 5, name: 'Criador', profilePath: '/c.jpg' }]);
    expect(det.directors).toEqual([]);
    expect(append(f)).toBe('keywords,content_ratings,aggregate_credits,videos,images');
  });

  it('produtoras nos dois; canais só na série; item sem id inteiro ou sem nome é descartado', async () => {
    const companies = [
      { id: 1, name: 'Estúdio', logo_path: '/l.png' }, { id: 2, name: 'Sem logo', logo_path: null },
      { id: 'x', name: 'Id ruim' }, { id: 3, name: '' }, null,
    ];
    const f = client({ id: 1, title: 'F', production_companies: companies, networks: [{ id: 9, name: 'Canal' }] });
    const movie = await f.tmdb.details('movie', 1);
    expect(movie.studios).toEqual([{ tmdbId: 1, name: 'Estúdio', logoPath: '/l.png' }, { tmdbId: 2, name: 'Sem logo', logoPath: null }]);
    expect(movie.networks).toEqual([]);
    const s = client({ id: 2, name: 'S', production_companies: [{ id: 4, name: 'Prod' }], networks: [{ id: 9, name: 'Canal', logo_path: '/n.png' }, { name: 'sem id' }] });
    const show = await s.tmdb.details('tv', 2);
    expect(show.studios).toEqual([{ tmdbId: 4, name: 'Prod', logoPath: null }]);
    expect(show.networks).toEqual([{ tmdbId: 9, name: 'Canal', logoPath: '/n.png' }]);
  });

  it('sem os blocos, tudo vazio; ator sem id ou sem nome cai', async () => {
    const { tmdb } = client({ id: 1, title: 'F', credits: { cast: [{ id: 1, name: '', order: 0 }, { name: 'X', order: 1 }, ator(3, 2)] } });
    const det = await tmdb.details('movie', 1);
    expect(det.cast.map((c) => c.tmdbId)).toEqual([3]);
    const vazio = await client({ id: 1, title: 'F' }).tmdb.details('movie', 1);
    expect(vazio).toMatchObject({ cast: [], directors: [], creators: [], studios: [], networks: [] });
  });

  it('a rota tmdbDetails não expõe os campos internos', async () => {
    const t = await makeApp({ fetch: (async () => json({ id: 1, title: 'F', credits: { cast: [ator(1, 0)] }, production_companies: [{ id: 1, name: 'E' }] })) as never, scanIntervalMs: 0 }, { TMDB_API_TOKEN: 'k3y' });
    const r = await t.app.inject({ url: '/api/v1/tmdb/movie/1', headers: t.actorHeaders });
    expect(r.statusCode).toBe(200);
    for (const k of ['cast', 'directors', 'creators', 'studios', 'networks']) expect(r.json()).not.toHaveProperty(k);
  });
});

// ---- banco: refresh, leitura, filtro, pessoa, desvincular ----

const TID = 42;
const REFRESH = (id: number) => `/api/v1/titles/${id}/tmdb-refresh`;
type T = Awaited<ReturnType<typeof makeApp>>;
const filme = (extra: Record<string, unknown> = {}) => ({ id: TID, title: 'F', release_date: '2021-10-22', ...extra });
const credits = (cast: [number, string, string | null][], dirs: [number, string][] = []) => ({
  cast: cast.map(([id, name, character], order) => ({ id, name, profile_path: `/p${id}.jpg`, character, order })),
  crew: dirs.map(([id, name]) => ({ id, name, profile_path: null, job: 'Director' })),
});
/** App cujo TMDB devolve `body()` na hora da chamada, para trocar a resposta entre dois refresh. */
const montar = (body: () => unknown) => makeApp({ fetch: (async () => json(body())) as never, scanIntervalMs: 0 }, { TMDB_API_TOKEN: 'k3y' });
async function vinculado(t: T, name = 'F') {
  const m = await seedMovie(t.db, { name });
  await t.db.title.update({ where: { id: m.titleId }, data: { tmdbId: TID, tmdbKind: 'movie' } });
  return m.titleId;
}
const refresh = (t: T, id: number) => t.app.inject({ method: 'POST', url: REFRESH(id), headers: t.actorHeaders });
const detalhe = async (t: T, id: number) => (await t.app.inject({ url: `/api/v1/titles/${id}`, headers: t.actorHeaders })).json();

describe('refresh grava pessoas e empresas', () => {
  it('grava elenco, direção e empresas; o detalhe os devolve na ordem, com URL das imagens', async () => {
    const t = await montar(() => filme({
      credits: credits([[10, 'Ana', 'Rosa'], [11, 'Bia', null]], [[7, 'Dir']]),
      production_companies: [{ id: 1, name: 'Estúdio A', logo_path: '/la.png' }, { id: 2, name: 'Estúdio B', logo_path: null }],
    }));
    const id = await vinculado(t);
    expect((await refresh(t, id)).statusCode).toBe(200);
    const d = await detalhe(t, id);
    expect(d.credits.cast).toEqual([
      expect.objectContaining({ tmdbId: 10, name: 'Ana', character: 'Rosa', photoUrl: '/images/tmdb/w185/p10.jpg' }),
      expect.objectContaining({ tmdbId: 11, name: 'Bia', character: null }),
    ]);
    expect(d.credits.directors).toEqual([expect.objectContaining({ tmdbId: 7, name: 'Dir', photoUrl: null })]);
    expect(d.credits.creators).toEqual([]);
    expect(d.companies.studios).toEqual([expect.objectContaining({ tmdbId: 1, logoUrl: '/images/tmdb/w185/la.png' }), expect.objectContaining({ tmdbId: 2, logoUrl: null })]);
    expect(d.companies.networks).toEqual([]);
    // sem créditos, o detalhe traz listas vazias
    const vazio = await seedMovie(t.db, { name: 'Sem' });
    expect((await detalhe(t, vazio.titleId)).credits).toEqual({ directors: [], creators: [], cast: [] });
  });

  it('segundo refresh troca os créditos sem duplicar pessoa nem empresa; atualiza nome, foto, personagem e ordem', async () => {
    let body: unknown = filme({ credits: credits([[10, 'Ana', 'Rosa'], [11, 'Bia', 'Lia']], [[7, 'Dir']]), production_companies: [{ id: 1, name: 'A' }, { id: 2, name: 'B' }] });
    const t = await montar(() => body);
    const id = await vinculado(t);
    await refresh(t, id);
    body = filme({
      // 11 sobe, 10 muda de nome e personagem, 12 entra, 7 sai da direção e vira elenco
      credits: credits([[11, 'Bia', 'Lia'], [10, 'Ana Maria', 'Dona Rosa'], [12, 'Cris', null], [7, 'Dir', 'Ele mesmo']]),
      production_companies: [{ id: 2, name: 'B2' }, { id: 3, name: 'C' }],
    });
    expect((await refresh(t, id)).statusCode).toBe(200);
    const d = await detalhe(t, id);
    expect(d.credits.cast.map((c: { tmdbId: number; name: string; character: string | null }) => [c.tmdbId, c.name, c.character])).toEqual([
      [11, 'Bia', 'Lia'], [10, 'Ana Maria', 'Dona Rosa'], [12, 'Cris', null], [7, 'Dir', 'Ele mesmo'],
    ]);
    expect(d.credits.directors).toEqual([]);
    expect(d.companies.studios.map((c: { tmdbId: number; name: string }) => [c.tmdbId, c.name])).toEqual([[2, 'B2'], [3, 'C']]);
    expect(await t.db.person.count()).toBe(4);
    expect(await t.db.company.count()).toBe(3);
    expect(await t.db.titleCredit.count({ where: { titleId: id } })).toBe(4);
  });

  it('série grava criadores, elenco e canais; pessoa que é criadora e atriz entra nos dois papéis', async () => {
    const t = await montar(() => ({
      id: TID, name: 'S', created_by: [{ id: 5, name: 'Criador' }],
      aggregate_credits: { cast: [{ id: 5, name: 'Criador', order: 0, roles: [{ character: 'Ele', episode_count: 3 }] }] },
      production_companies: [{ id: 1, name: 'P' }], networks: [{ id: 9, name: 'Canal', logo_path: '/n.png' }],
    }));
    const m = await seedMovie(t.db, { name: 'S', kind: 'other' });
    await t.db.title.update({ where: { id: m.titleId }, data: { tmdbId: TID, tmdbKind: 'tv' } });
    await refresh(t, m.titleId);
    const d = await detalhe(t, m.titleId);
    expect(d.credits.creators.map((c: { name: string }) => c.name)).toEqual(['Criador']);
    expect(d.credits.cast.map((c: { name: string }) => c.name)).toEqual(['Criador']);
    expect(d.companies.networks).toEqual([expect.objectContaining({ tmdbId: 9, logoUrl: '/images/tmdb/w185/n.png' })]);
    expect(await t.db.person.count()).toBe(1);
  });

  it('só os créditos mudaram: grava, mas não registra atividade; sem mudança nenhuma, nada é regravado', async () => {
    let body: unknown = filme({ credits: credits([[10, 'Ana', 'Rosa']]) });
    const t = await montar(() => body);
    const id = await vinculado(t);
    await refresh(t, id);
    const log = () => t.db.activity.count({ where: { entity: 'title', entityId: id, action: 'update' } });
    expect(await log()).toBe(1);
    const ids = async () => (await t.db.titleCredit.findMany({ where: { titleId: id } })).map((c) => c.id);
    const antes = await ids();
    await refresh(t, id);
    expect(await ids()).toEqual(antes);
    body = filme({ credits: credits([[10, 'Ana', 'Rosa'], [11, 'Bia', null]]) });
    await refresh(t, id);
    expect((await detalhe(t, id)).credits.cast).toHaveLength(2);
    expect(await log()).toBe(1);
  });

  it('dois refresh ao mesmo tempo não duplicam a pessoa nem a empresa', async () => {
    const t = await montar(() => filme({ credits: credits([[10, 'Ana', 'Rosa'], [11, 'Bia', null]]), production_companies: [{ id: 1, name: 'A' }] }));
    const a = await vinculado(t, 'A');
    const b = await vinculado(t, 'B');
    const rs = await Promise.all([refresh(t, a), refresh(t, b), refresh(t, a), refresh(t, b)]);
    for (const r of rs) expect([200, 409]).toContain(r.statusCode);
    expect(await t.db.person.count()).toBe(2);
    expect(await t.db.company.count()).toBe(1);
    expect(await t.db.titleCredit.count()).toBe(4);
    expect(await t.db.titleCompany.count()).toBe(2);
  });
});

describe('robustez do refresh', () => {
  it('só a nota mudou e os créditos batem: não regrava os créditos', async () => {
    let body: unknown = filme({ vote_count: 10, vote_average: 7, credits: credits([[10, 'Ana', 'Rosa']]) });
    const t = await montar(() => body);
    const id = await vinculado(t);
    await refresh(t, id);
    const ids = async () => (await t.db.titleCredit.findMany({ where: { titleId: id } })).map((c) => c.id);
    const antes = await ids();
    body = filme({ vote_count: 20, vote_average: 8, credits: credits([[10, 'Ana', 'Rosa']]) });
    await refresh(t, id);
    expect((await detalhe(t, id)).voteCount).toBe(20);
    expect(await ids()).toEqual(antes);
  });

  it('desvincular no meio do refresh de só créditos: nada é regravado (retrato antigo do count não vale)', async () => {
    const t = await montar(() => filme());
    const id = await vinculado(t);
    const tmdb = createTmdbClient({
      apiKey: 'k3y',
      fetch: (async () => {
        await t.db.title.update({ where: { id }, data: { tmdbId: null, tmdbKind: null } });
        // sem release_date etc.: os campos do título ficam iguais aos do seed (ramo só de créditos)
        return json({ id: TID, title: 'F', credits: credits([[10, 'Ana', 'Rosa']]) });
      }) as never,
    });
    // simula o REPEATABLE READ: `count` dentro da transação ainda vê o vínculo
    const db = new Proxy(t.db, {
      get: (target, k, r) => {
        const v = Reflect.get(target, k, r);
        if (k !== '$transaction') return typeof v === 'function' ? v.bind(target) : v;
        return (fn: (tx: unknown) => unknown) => (v as (f: unknown) => unknown).call(target, (tx: { title: object }) => fn({ ...tx, title: new Proxy(tx.title, { get: (a, n, rr) => (n === 'count' ? async () => 1 : Reflect.get(a, n, rr)) }) }));
      },
    });
    await refreshTitleTmdb(db as never, tmdb, id, { name: 'test', accountId: null }, { fresh: true });
    expect(await t.db.titleCredit.count({ where: { titleId: id } })).toBe(0);
  });
});

describe('desvincular e apagar', () => {
  it('desvincular do TMDB apaga créditos e empresas do título, mas deixa as pessoas', async () => {
    const t = await montar(() => filme({ credits: credits([[10, 'Ana', 'Rosa']], [[7, 'Dir']]), production_companies: [{ id: 1, name: 'A' }] }));
    const id = await vinculado(t);
    await refresh(t, id);
    expect(await t.db.titleCredit.count({ where: { titleId: id } })).toBe(2);
    const r = await t.app.inject({ method: 'PATCH', url: `/api/v1/titles/${id}`, headers: t.actorHeaders, payload: { tmdbId: null, tmdbKind: null } });
    expect(r.statusCode).toBe(200);
    expect(await t.db.titleCredit.count({ where: { titleId: id } })).toBe(0);
    expect(await t.db.titleCompany.count({ where: { titleId: id } })).toBe(0);
    expect(await t.db.person.count()).toBe(2);
    expect((await detalhe(t, id)).credits).toEqual({ directors: [], creators: [], cast: [] });
  });

  it('apagar o título leva os créditos e as empresas junto', async () => {
    const t = await montar(() => filme({ credits: credits([[10, 'Ana', null]]), production_companies: [{ id: 1, name: 'A' }] }));
    const id = await vinculado(t);
    await refresh(t, id);
    await t.db.title.delete({ where: { id } });
    expect(await t.db.titleCredit.count()).toBe(0);
    expect(await t.db.titleCompany.count()).toBe(0);
  });
});

describe('filtro por pessoa e GET /people/:id', () => {
  it('a lista traz os títulos em que a pessoa tem qualquer crédito; id sem crédito dá lista vazia', async () => {
    const t = await montar(() => filme({ credits: credits([[10, 'Ana', 'Rosa']], [[7, 'Dir']]) }));
    const a = await vinculado(t, 'A');
    await refresh(t, a);
    const b = await seedMovie(t.db, { name: 'B' });
    await seedMovie(t.db, { name: 'C' });
    const ator = (await t.db.person.findUniqueOrThrow({ where: { tmdbId: 10 } })).id;
    const dir = (await t.db.person.findUniqueOrThrow({ where: { tmdbId: 7 } })).id;
    // a mesma pessoa em dois títulos, em papéis diferentes
    await t.db.titleCredit.create({ data: { titleId: b.titleId, personId: dir, role: 'creator', character: null, position: 0 } });
    const ids = async (person: number) => ((await t.app.inject({ url: `/api/v1/titles?person=${person}&sort=name`, headers: t.actorHeaders })).json().items as { id: number }[]).map((i) => i.id);
    expect(await ids(ator)).toEqual([a]);
    expect(await ids(dir)).toEqual([a, b.titleId]);
    expect(await ids(99999)).toEqual([]);
    expect((await t.app.inject({ url: '/api/v1/titles?person=99999', headers: t.actorHeaders })).json().total).toBe(0);
  });

  it('getPerson devolve a pessoa; 404 se não existe', async () => {
    const t = await montar(() => filme({ credits: credits([[10, 'Ana', 'Rosa']]) }));
    await refresh(t, await vinculado(t));
    const p = await t.db.person.findUniqueOrThrow({ where: { tmdbId: 10 } });
    const r = await t.app.inject({ url: `/api/v1/people/${p.id}`, headers: t.actorHeaders });
    expect(r.statusCode).toBe(200);
    expect(r.json()).toEqual({ id: p.id, tmdbId: 10, name: 'Ana', photoUrl: '/images/tmdb/w185/p10.jpg' });
    expect((await t.app.inject({ url: '/api/v1/people/99999', headers: t.actorHeaders })).statusCode).toBe(404);
  });
});
