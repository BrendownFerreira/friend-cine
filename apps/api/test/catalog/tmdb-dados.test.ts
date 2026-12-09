import { afterEach, describe, expect, it, vi } from 'vitest';
import { refreshTitleTmdb } from '../../src/catalog/tmdb-refresh.js';
import { createTmdbClient } from '../../src/tmdb/client.js';
import { closeApps, makeApp, seedEpisode, seedMovie } from './helpers.js';

afterEach(closeApps);

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
const client = (body: unknown) => {
  const f = vi.fn(async () => json(body));
  return { tmdb: createTmdbClient({ apiKey: 'k3y', fetch: f as never }), f };
};
const cinema = (cert: string, type = 3) => ({ certification: cert, type });
const movieBody = (results: unknown[]) => ({ id: 1, title: 'Filme', release_dates: { results } });
const showBody = (results: unknown[]) => ({ id: 2, name: 'Série', content_ratings: { results } });
const movieRating = async (results: unknown[]) => (await client(movieBody(results)).tmdb.details('movie', 1)).ageRating;
const showRating = async (results: unknown[]) => (await client(showBody(results)).tmdb.details('tv', 2)).ageRating;

describe('leitura do TMDB: classificação indicativa', () => {
  it('filme dos EUA converte pela tabela', async () => {
    for (const [us, br] of [['G', 'L'], ['PG', '10'], ['PG-13', '12'], ['R', '16'], ['NC-17', '18']] as const)
      expect(await movieRating([{ iso_3166_1: 'US', release_dates: [cinema(us)] }])).toEqual({ value: br, source: 'us' });
  });

  it('série dos EUA converte pela tabela', async () => {
    for (const [us, br] of [['TV-Y', 'L'], ['TV-G', 'L'], ['TV-Y7', '10'], ['TV-PG', '10'], ['TV-14', '14'], ['TV-MA', '18']])
      expect(await showRating([{ iso_3166_1: 'US', rating: us }])).toEqual({ value: br, source: 'us' });
  });

  it('Brasil vence os EUA, no filme e na série', async () => {
    expect(await movieRating([
      { iso_3166_1: 'US', release_dates: [cinema('R')] }, { iso_3166_1: 'BR', release_dates: [cinema('12')] },
    ])).toEqual({ value: '12', source: 'br' });
    expect(await showRating([{ iso_3166_1: 'US', rating: 'TV-MA' }, { iso_3166_1: 'BR', rating: '14' }])).toEqual({ value: '14', source: 'br' });
  });

  it('prefere o lançamento no cinema; sem ele, o primeiro tipo com valor', async () => {
    expect(await movieRating([{ iso_3166_1: 'BR', release_dates: [cinema('10', 4), cinema('14', 3)] }])).toEqual({ value: '14', source: 'br' });
    expect(await movieRating([{ iso_3166_1: 'BR', release_dates: [cinema('', 3), cinema('16', 5), cinema('12', 4)] }])).toEqual({ value: '16', source: 'br' });
  });

  it('valor fora da lista é ignorado e passa ao próximo; sem nada, null', async () => {
    expect(await movieRating([{ iso_3166_1: 'BR', release_dates: [cinema('XX', 3), cinema('12', 4)] }])).toEqual({ value: '12', source: 'br' });
    // Brasil só com valor inválido: cai nos EUA
    expect(await movieRating([
      { iso_3166_1: 'BR', release_dates: [cinema('Livre')] }, { iso_3166_1: 'US', release_dates: [cinema('PG')] },
    ])).toEqual({ value: '10', source: 'us' });
    expect(await movieRating([{ iso_3166_1: 'US', release_dates: [cinema('NR')] }])).toBeNull();
    expect(await showRating([{ iso_3166_1: 'US', rating: 'TV-Z' }])).toBeNull();
    expect(await movieRating([])).toBeNull();
    // faixa do EUA de série não vale para filme e vice-versa
    expect(await movieRating([{ iso_3166_1: 'US', release_dates: [cinema('TV-14')] }])).toBeNull();
  });

  it('pede release_dates no filme e content_ratings na série', async () => {
    const m = client(movieBody([]));
    await m.tmdb.details('movie', 1);
    expect(new URL(String((m.f.mock.calls[0] as unknown[])[0])).searchParams.get('append_to_response')).toBe('keywords,release_dates,credits,videos,images');
    const s = client(showBody([]));
    await s.tmdb.details('tv', 2);
    expect(new URL(String((s.f.mock.calls[0] as unknown[])[0])).searchParams.get('append_to_response')).toBe('keywords,content_ratings,aggregate_credits,videos,images');
  });
});

describe('leitura do TMDB: nota, frase, situação, estreia e países', () => {
  it('filme', async () => {
    const { tmdb } = client({
      id: 1, title: 'F', vote_average: 7.8, vote_count: 120, tagline: 'Frase', status: 'Released', release_date: '2010-05-01',
      production_countries: [{ iso_3166_1: 'US' }, { iso_3166_1: 'br' }, { iso_3166_1: 'USA' }, null],
    });
    expect(await tmdb.details('movie', 1)).toMatchObject({
      voteAverage: 7.8, voteCount: 120, tagline: 'Frase', status: 'Released', releaseDate: '2010-05-01', countries: ['US'],
    });
  });

  it('série usa first_air_date e origin_country; vazios viram null', async () => {
    const { tmdb } = client({
      id: 2, name: 'S', vote_average: 0, vote_count: 0, tagline: '', first_air_date: '2012-01', origin_country: ['JP', 'KR'],
      production_countries: [{ iso_3166_1: 'US' }],
    });
    expect(await tmdb.details('tv', 2)).toMatchObject({
      voteAverage: null, voteCount: null, tagline: null, status: null, releaseDate: null, countries: ['JP', 'KR'],
    });
  });

  it('sem origin_country usa os países de produção', async () => {
    const { tmdb } = client({ id: 2, name: 'S', origin_country: [], production_countries: [{ iso_3166_1: 'US' }] });
    expect((await tmdb.details('tv', 2)).countries).toEqual(['US']);
  });

  it('fresh lê sem cache; o padrão usa o cache', async () => {
    const { tmdb, f } = client({ id: 1, title: 'F' });
    await tmdb.details('movie', 1);
    await tmdb.details('movie', 1);
    expect(f).toHaveBeenCalledTimes(1);
    await tmdb.details('movie', 1, { fresh: true });
    expect(f).toHaveBeenCalledTimes(2);
  });
});

// ---- refresh e faixa manual ----

const TID = 42;
const REFRESH = (id: number) => `/api/v1/titles/${id}/tmdb-refresh`;
const tmdbFilme = (extra: Record<string, unknown> = {}) => ({
  id: TID, title: 'Nome do TMDB', overview: 'Sinopse do TMDB', vote_average: 8.1, vote_count: 50, tagline: 'Frase', status: 'Released',
  release_date: '2021-10-22', production_countries: [{ iso_3166_1: 'US' }],
  release_dates: { results: [{ iso_3166_1: 'BR', release_dates: [cinema('14')] }] }, ...extra,
});
const montar = (body: unknown | (() => Response)) => {
  const f = vi.fn(async () => (typeof body === 'function' ? (body as () => Response)() : json(body)));
  return makeApp({ fetch: f as never, scanIntervalMs: 0 }, { TMDB_API_TOKEN: 'k3y' }).then((t) => ({ ...t, f }));
};
async function vinculado(db: Awaited<ReturnType<typeof makeApp>>['db'], data: Record<string, unknown> = {}) {
  const m = await seedMovie(db, { name: 'Nome editado' });
  await db.title.update({ where: { id: m.titleId }, data: { tmdbId: TID, tmdbKind: 'movie', overview: 'Sinopse editada', ...data } });
  return m;
}

describe('POST /titles/:id/tmdb-refresh', () => {
  it('grava os campos do TMDB, só isso, e registra a atividade; sem mudança, nada', async () => {
    const { app, db, actorHeaders, f } = await montar(tmdbFilme());
    const { titleId } = await vinculado(db);
    const r = await app.inject({ method: 'POST', url: REFRESH(titleId), headers: actorHeaders });
    expect(r.statusCode).toBe(200);
    expect(r.json()).toMatchObject({
      name: 'Nome editado', overview: 'Sinopse editada', ageRating: '14', ageRatingSource: 'br', voteAverage: 8.1, voteCount: 50,
      tagline: 'Frase', status: 'Released', releaseDate: '2021-10-22', countries: ['US'],
    });
    expect(new URL(String((f.mock.calls[0] as unknown[])[0])).pathname).toBe(`/3/movie/${TID}`);
    const row = await db.title.findUniqueOrThrow({ where: { id: titleId } });
    expect(row).toMatchObject({ ageRating: '14', ageRatingSource: 'br', ageRatingManual: null, countries: 'US' });
    const log = () => db.activity.count({ where: { entity: 'title', entityId: titleId, action: 'update' } });
    expect(await log()).toBe(1);
    const again = await app.inject({ method: 'POST', url: REFRESH(titleId), headers: actorHeaders });
    expect(again.statusCode).toBe(200);
    expect(await log()).toBe(1);
  });

  it('não troca a faixa manual; limpar a manual devolve a automática', async () => {
    const { app, db, actorHeaders } = await montar(tmdbFilme());
    const { titleId } = await vinculado(db);
    const patch = (ageRating: string | null) => app.inject({ method: 'PATCH', url: `/api/v1/titles/${titleId}`, headers: actorHeaders, payload: { ageRating } });
    expect((await patch('18')).json()).toMatchObject({ ageRating: '18', ageRatingSource: 'manual' });
    const r = await app.inject({ method: 'POST', url: REFRESH(titleId), headers: actorHeaders });
    expect(r.json()).toMatchObject({ ageRating: '18', ageRatingSource: 'manual' });
    expect(await db.title.findUniqueOrThrow({ where: { id: titleId } })).toMatchObject({ ageRating: '14', ageRatingSource: 'br', ageRatingManual: '18' });
    // sem a chave, a manual não mexe; com null, volta a automática na hora
    expect((await app.inject({ method: 'PATCH', url: `/api/v1/titles/${titleId}`, headers: actorHeaders, payload: { name: 'Outro' } })).json()).toMatchObject({ ageRating: '18', ageRatingSource: 'manual' });
    expect((await patch(null)).json()).toMatchObject({ ageRating: '14', ageRatingSource: 'br' });
  });

  it('título sem faixa nenhuma: ageRating e origem nulos', async () => {
    const { app, db, actorHeaders } = await montar(tmdbFilme({ release_dates: { results: [] } }));
    const { titleId } = await vinculado(db, { ageRating: '12', ageRatingSource: 'us' });
    const r = await app.inject({ method: 'POST', url: REFRESH(titleId), headers: actorHeaders });
    expect(r.json()).toMatchObject({ ageRating: null, ageRatingSource: null });
  });

  it('409 sem vínculo com o TMDB, 404 sem título, 503 com o TMDB fora', async () => {
    const { app, db, actorHeaders } = await montar(tmdbFilme());
    const m = await seedMovie(db);
    expect((await app.inject({ method: 'POST', url: REFRESH(m.titleId), headers: actorHeaders })).statusCode).toBe(409);
    expect((await app.inject({ method: 'POST', url: REFRESH(9999), headers: actorHeaders })).statusCode).toBe(404);
    const fora = await montar(() => new Response('{}', { status: 500 }));
    const v = await vinculado(fora.db);
    expect((await fora.app.inject({ method: 'POST', url: REFRESH(v.titleId), headers: fora.actorHeaders })).statusCode).toBe(503);
  });

  it('o corpo do POST /titles com tmdbId dispara o refresh em segundo plano', async () => {
    const { app, db, actorHeaders, f } = await montar(tmdbFilme());
    const r = await app.inject({ method: 'POST', url: '/api/v1/titles', headers: actorHeaders, payload: { kind: 'movie', name: 'Novo', tmdbId: TID, tmdbKind: 'movie' } });
    expect(r.statusCode).toBe(200);
    await vi.waitFor(async () => expect(await db.title.findUniqueOrThrow({ where: { id: r.json().id } })).toMatchObject({ ageRating: '14' }), { timeout: 10_000 }); // o refresh roda depois da resposta e grava elenco e empresas
    expect(f).toHaveBeenCalledTimes(1);
  });

  it('o PATCH que muda o tmdbId dispara o refresh; o que não mexe nele, não', async () => {
    const { app, db, actorHeaders, f } = await montar(tmdbFilme());
    const m = await seedMovie(db);
    await app.inject({ method: 'PATCH', url: `/api/v1/titles/${m.titleId}`, headers: actorHeaders, payload: { name: 'Só o nome' } });
    expect(f).not.toHaveBeenCalled();
    await app.inject({ method: 'PATCH', url: `/api/v1/titles/${m.titleId}`, headers: actorHeaders, payload: { tmdbId: TID, tmdbKind: 'movie' } });
    await vi.waitFor(async () => expect(await db.title.findUniqueOrThrow({ where: { id: m.titleId } })).toMatchObject({ ageRating: '14' }), { timeout: 10_000 }); // o refresh roda depois da resposta e grava elenco e empresas
  });
});

// ---- qualidade e áudio ----

const get = async (t: Awaited<ReturnType<typeof makeApp>>, id: number) => (await t.app.inject({ url: `/api/v1/titles/${id}`, headers: t.actorHeaders })).json();
const dims = (t: Awaited<ReturnType<typeof makeApp>>, sourceId: number, width: number, height: number) => t.db.source.update({ where: { id: sourceId }, data: { width, height } });
const ready = (t: Awaited<ReturnType<typeof makeApp>>, playableId: number, slot: string) =>
  t.db.version.update({ where: { playableId_slot: { playableId, slot } }, data: { state: 'ready' } });

describe('qualidade', () => {
  it('sem versão pronta: null', async () => {
    const t = await makeApp({ scanIntervalMs: 0 });
    const { titleId } = await seedMovie(t.db);
    expect((await get(t, titleId)).quality).toBeNull();
  });

  it('original 1920x800 vale 1080p; 3840x1600 vale 4K; 640x480 vale 480p; 320x200 mostra a altura', async () => {
    const t = await makeApp({ scanIntervalMs: 0 });
    const { titleId, playableId, sourceId } = await seedMovie(t.db, { state: 'ready' });
    for (const [w, h, q] of [[1920, 800, '1080p'], [3840, 1600, '4K'], [1280, 720, '720p'], [640, 480, '480p'], [320, 200, '200p']] as const) {
      await dims(t, sourceId, w, h);
      expect((await get(t, titleId)).quality).toBe(q);
    }
    expect(playableId).toBeGreaterThan(0);
  });

  it('a melhor versão pronta vence; o slot 2160p aparece como 4K', async () => {
    const t = await makeApp({ scanIntervalMs: 0 });
    const { titleId, playableId, sourceId } = await seedMovie(t.db, { state: 'ready' });
    await dims(t, sourceId, 1280, 720);
    await ready(t, playableId, '1080p');
    expect((await get(t, titleId)).quality).toBe('1080p');
    await ready(t, playableId, '2160p');
    expect((await get(t, titleId)).quality).toBe('4K');
  });

  it('versão que não está pronta não conta', async () => {
    const t = await makeApp({ scanIntervalMs: 0 });
    const { titleId, sourceId } = await seedMovie(t.db, { state: 'queued' });
    await dims(t, sourceId, 1920, 1080);
    expect((await get(t, titleId)).quality).toBeNull();
  });

  it('a lista traz a qualidade de cada título, na série pelo melhor episódio', async () => {
    const t = await makeApp({ scanIntervalMs: 0 });
    const a = await seedMovie(t.db, { name: 'A', state: 'ready' });
    await dims(t, a.sourceId, 1920, 1080);
    const b = await seedMovie(t.db, { name: 'B' });
    const e1 = await seedEpisode(t.db, { state: 'ready' });
    const e2 = await seedEpisode(t.db, { titleId: e1.titleId, episode: 2, state: 'ready' });
    await dims(t, e1.sourceId!, 1280, 720);
    await dims(t, e2.sourceId!, 3840, 2160);
    const items = (await t.app.inject({ url: '/api/v1/titles?sort=name', headers: t.actorHeaders })).json().items as { id: number; quality: string | null }[];
    expect(Object.fromEntries(items.map((i) => [i.id, i.quality]))).toEqual({ [a.titleId]: '1080p', [b.titleId]: null, [e1.titleId]: '4K' });
  });
});

describe('áudio', () => {
  type T = Awaited<ReturnType<typeof makeApp>>;
  const audio = (t: T, sourceId: number, o: { language: string; channels?: number; isOriginal?: number; enabled?: number; state?: string }) =>
    t.db.audioTrack.create({
      data: {
        sourceId, streamIndex: 1, language: o.language, channels: o.channels ?? 2, isOriginal: o.isOriginal ?? 0, enabled: o.enabled ?? 1,
        state: o.state ?? 'ready', createdAt: new Date(), updatedAt: new Date(),
      },
    });
  const legenda = (t: T, sourceId: number, o: { language: string; enabled?: number; state?: string; forced?: number }) =>
    t.db.subtitleTrack.create({
      data: { sourceId, streamIndex: 1, language: o.language, enabled: o.enabled ?? 1, forced: o.forced ?? 0, state: o.state ?? 'ready', createdAt: new Date(), updatedAt: new Date() },
    });

  it('sem faixas: tudo falso', async () => {
    const t = await makeApp({ scanIntervalMs: 0 });
    const { titleId } = await seedMovie(t.db);
    expect((await get(t, titleId)).audio).toEqual({ dubbed: false, subtitled: false, surround: false });
  });

  it('dublado: português que não é a original; legendado: legenda em português; 5.1: seis canais', async () => {
    const t = await makeApp({ scanIntervalMs: 0 });
    const { titleId, sourceId } = await seedMovie(t.db);
    await audio(t, sourceId, { language: 'eng', isOriginal: 1, channels: 2 });
    expect((await get(t, titleId)).audio).toEqual({ dubbed: false, subtitled: false, surround: false });
    await audio(t, sourceId, { language: 'pt-BR', channels: 6 });
    expect((await get(t, titleId)).audio).toEqual({ dubbed: true, subtitled: false, surround: true });
    await legenda(t, sourceId, { language: 'pt-BR' });
    expect((await get(t, titleId)).audio).toEqual({ dubbed: true, subtitled: true, surround: true });
  });

  it('português original não é dublagem; faixa desligada ou não pronta não conta', async () => {
    const t = await makeApp({ scanIntervalMs: 0 });
    const { titleId, sourceId } = await seedMovie(t.db);
    await audio(t, sourceId, { language: 'por', isOriginal: 1 });
    await audio(t, sourceId, { language: 'pt-BR', enabled: 0, channels: 8 });
    await audio(t, sourceId, { language: 'pt-BR', state: 'queued', channels: 8 });
    await legenda(t, sourceId, { language: 'pt-BR', enabled: 0 });
    await legenda(t, sourceId, { language: 'en' });
    expect((await get(t, titleId)).audio).toEqual({ dubbed: false, subtitled: false, surround: false });
  });

  it('legenda forçada não conta como Legendado', async () => {
    const t = await makeApp({ scanIntervalMs: 0 });
    const { titleId, sourceId } = await seedMovie(t.db);
    await legenda(t, sourceId, { language: 'pt-BR', forced: 1 });
    expect((await get(t, titleId)).audio.subtitled).toBe(false);
    await legenda(t, sourceId, { language: 'por' });
    expect((await get(t, titleId)).audio.subtitled).toBe(true);
  });

  it('dublado segue o idioma original do título, não a faixa padrão do arquivo', async () => {
    const t = await makeApp({ scanIntervalMs: 0 });
    const { titleId, sourceId } = await seedMovie(t.db);
    // original em português: a faixa em português não é dublagem, mesmo sem marca de original
    await t.db.title.update({ where: { id: titleId }, data: { originalLanguage: 'pt' } });
    await audio(t, sourceId, { language: 'pt-BR', isOriginal: 0 });
    expect((await get(t, titleId)).audio.dubbed).toBe(false);
    // original em inglês: o português é dublagem, mesmo que o arquivo o marque como padrão
    await t.db.title.update({ where: { id: titleId }, data: { originalLanguage: 'en' } });
    await t.db.audioTrack.updateMany({ where: { sourceId }, data: { isOriginal: 1 } });
    expect((await get(t, titleId)).audio.dubbed).toBe(true);
  });

  it('o refresh grava o idioma original do TMDB', async () => {
    const { app, db, actorHeaders } = await montar(tmdbFilme({ original_language: 'ja' }));
    const { titleId } = await vinculado(db);
    await app.inject({ method: 'POST', url: REFRESH(titleId), headers: actorHeaders });
    expect(await db.title.findUniqueOrThrow({ where: { id: titleId } })).toMatchObject({ originalLanguage: 'ja' });
  });

  it('a faixa, a legenda e os seis canais olham a série inteira', async () => {
    const t = await makeApp({ scanIntervalMs: 0 });
    const e1 = await seedEpisode(t.db);
    const e2 = await seedEpisode(t.db, { titleId: e1.titleId, episode: 2 });
    await audio(t, e1.sourceId!, { language: 'eng', channels: 2 });
    await audio(t, e2.sourceId!, { language: 'por', channels: 6 });
    await legenda(t, e2.sourceId!, { language: 'pt-BR' });
    expect((await get(t, e1.titleId)).audio).toEqual({ dubbed: true, subtitled: true, surround: true });
  });
});

describe('vínculo com o TMDB no PATCH e no refresh', () => {
  it('desvincular (tmdbId null) zera os dados automáticos e mantém a faixa manual', async () => {
    const { app, db, actorHeaders } = await montar(tmdbFilme());
    const { titleId } = await vinculado(db, {
      ageRating: '14', ageRatingSource: 'br', ageRatingManual: '18', voteAverage: 8, voteCount: 5, tagline: 'F', status: 'Released',
      releaseDate: '2021-10-22', countries: 'US', originalLanguage: 'en',
    });
    const r = await app.inject({ method: 'PATCH', url: `/api/v1/titles/${titleId}`, headers: actorHeaders, payload: { tmdbId: null, tmdbKind: null } });
    expect(r.statusCode).toBe(200);
    expect(await db.title.findUniqueOrThrow({ where: { id: titleId } })).toMatchObject({
      tmdbId: null, ageRating: null, ageRatingSource: null, ageRatingManual: '18', voteAverage: null, voteCount: null, tagline: null,
      status: null, releaseDate: null, countries: null, originalLanguage: null,
    });
  });

  it('mudar só o tmdbKind, com o mesmo id, dispara o refresh', async () => {
    const { app, db, actorHeaders, f } = await montar(tmdbFilme());
    const { titleId } = await vinculado(db);
    await app.inject({ method: 'PATCH', url: `/api/v1/titles/${titleId}`, headers: actorHeaders, payload: { tmdbId: TID, tmdbKind: 'tv' } });
    await vi.waitFor(() => expect(f).toHaveBeenCalledTimes(1));
    expect(new URL(String((f.mock.calls[0] as unknown[])[0])).pathname).toBe(`/3/tv/${TID}`);
  });

  it('se o vínculo muda durante a leitura do TMDB, descarta sem gravar nem registrar atividade', async () => {
    const { db } = await montar(tmdbFilme());
    const { titleId } = await vinculado(db);
    const tmdb = {
      details: async () => {
        await db.title.update({ where: { id: titleId }, data: { tmdbId: 777 } });
        return {
          ageRating: { value: '12', source: 'br' }, voteAverage: 5, voteCount: 1, tagline: 'Velha', status: 'x', releaseDate: null, countries: [], originalLanguage: 'en',
          cast: [], directors: [], creators: [], studios: [], networks: [],
        };
      },
    };
    const out = await refreshTitleTmdb(db, tmdb as never, titleId, { name: 'ator', accountId: null }, { fresh: true });
    expect(out.tmdbId).toBe(777);
    expect(await db.title.findUniqueOrThrow({ where: { id: titleId } })).toMatchObject({ tagline: null, ageRating: null });
    expect(await db.activity.count({ where: { entity: 'title', entityId: titleId, action: 'update' } })).toBe(0);
  });
});
