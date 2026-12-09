import { afterEach, describe, expect, it, vi } from 'vitest';
import { createTmdbClient } from '../../src/tmdb/client.js';
import { closeApps, makeApp, seedMovie } from './helpers.js';

afterEach(closeApps);

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
const client = (body: unknown) => {
  const f = vi.fn(async () => json(body));
  return { tmdb: createTmdbClient({ apiKey: 'k3y', fetch: f as never }), f };
};
const video = (key: string, o: Record<string, unknown> = {}) => ({ site: 'YouTube', type: 'Trailer', iso_639_1: 'pt', official: true, published_at: '2021-01-01T00:00:00.000Z', key, ...o });
const logo = (file_path: string, iso_639_1: string | null, vote_average = 5) => ({ file_path, iso_639_1, vote_average });
const trailerOf = async (videos: unknown[]) => (await client({ id: 1, title: 'F', videos: { results: videos } }).tmdb.details('movie', 1)).trailerKey;
const logoOf = async (logos: unknown[]) => (await client({ id: 1, title: 'F', images: { logos } }).tmdb.details('movie', 1)).logoPath;

describe('leitura: trailer e logo', () => {
  it('pede videos e images, com os idiomas liberados', async () => {
    const { tmdb, f } = client({ id: 1, title: 'F' });
    await tmdb.details('movie', 1);
    await tmdb.details('tv', 2);
    const urls = f.mock.calls.map((c) => new URL(String((c as unknown[])[0])));
    expect(urls[0]!.searchParams.get('append_to_response')).toBe('keywords,release_dates,credits,videos,images');
    expect(urls[1]!.searchParams.get('append_to_response')).toBe('keywords,content_ratings,aggregate_credits,videos,images');
    for (const u of urls) {
      expect(u.searchParams.get('include_video_language')).toBe('pt,en');
      expect(u.searchParams.get('include_image_language')).toBe('pt,en,null');
    }
  });

  it('trailer: português antes de inglês, mesmo sendo o inglês oficial e mais novo', async () => {
    expect(await trailerOf([video('enEnEnEn1', { iso_639_1: 'en', published_at: '2022-01-01T00:00:00.000Z' }), video('ptPtPtPt1', { official: false })])).toBe('ptPtPtPt1');
  });

  it('trailer: dentro do idioma, oficial antes e depois o mais recente', async () => {
    expect(await trailerOf([video('novoNaoOf1', { official: false, published_at: '2023-01-01T00:00:00.000Z' }), video('velhoOfici1', { published_at: '2020-01-01T00:00:00.000Z' })])).toBe('velhoOfici1');
    expect(await trailerOf([video('velhoOfici1', { published_at: '2020-01-01T00:00:00.000Z' }), video('novoOfici1', { published_at: '2022-01-01T00:00:00.000Z' })])).toBe('novoOfici1');
  });

  it('trailer: só YouTube e Trailer; idioma de fora e chave inválida são descartados; sem nada, null', async () => {
    expect(await trailerOf([video('vimeoVimeo1', { site: 'Vimeo' }), video('teaserTeas1', { type: 'Teaser' }), video('frFrFrFr1', { iso_639_1: 'fr' })])).toBeNull();
    expect(await trailerOf([video('a b"><x'), video('curta'), video('x'.repeat(21)), video('boaChave123', { iso_639_1: 'en' })])).toBe('boaChave123');
    expect(await trailerOf([])).toBeNull();
    expect((await client({ id: 1, title: 'F' }).tmdb.details('movie', 1)).trailerKey).toBeNull();
  });

  it('logo: pt, depois en, depois sem idioma; só esses', async () => {
    expect(await logoOf([logo('/nul.png', null, 9), logo('/en.png', 'en', 8), logo('/pt.png', 'pt', 1)])).toBe('/pt.png');
    expect(await logoOf([logo('/nul.png', null, 9), logo('/en.png', 'en', 1)])).toBe('/en.png');
    expect(await logoOf([logo('/fr.png', 'fr', 9), logo('/nul.png', null, 1)])).toBe('/nul.png');
    expect(await logoOf([logo('/fr.png', 'fr', 9)])).toBeNull();
  });

  it('logo: dentro do idioma, a maior nota; só png em caminho aceito pela rota de imagens', async () => {
    expect(await logoOf([logo('/baixa.png', 'pt', 1), logo('/alta.png', 'pt', 7)])).toBe('/alta.png');
    expect(await logoOf([logo('/vetor.svg', 'pt', 9), logo('/foto.jpg', 'pt', 8), logo('/../x.png', 'pt', 7), logo('/ok.png', 'pt', 1)])).toBe('/ok.png');
    expect(await logoOf([logo('/vetor.svg', 'pt', 9)])).toBeNull();
    expect(await logoOf([])).toBeNull();
  });

  it('a rota tmdbDetails não expõe trailerKey nem logoPath', async () => {
    const t = await makeApp({ fetch: (async () => json({ id: 1, title: 'F', videos: { results: [video('boaChave123')] }, images: { logos: [logo('/l.png', 'pt')] } })) as never, scanIntervalMs: 0 }, { TMDB_API_TOKEN: 'k3y' });
    const r = await t.app.inject({ url: '/api/v1/tmdb/movie/1', headers: t.actorHeaders });
    expect(r.statusCode).toBe(200);
    for (const k of ['trailerKey', 'logoPath']) expect(r.json()).not.toHaveProperty(k);
  });
});

describe('refresh grava trailer e logo', () => {
  const TID = 42;
  const corpo = (extra: Record<string, unknown> = {}) => ({ id: TID, title: 'F', videos: { results: [video('boaChave123')] }, images: { logos: [logo('/lg.png', 'pt')] }, ...extra });
  async function montar(body: () => unknown) {
    const t = await makeApp({ fetch: (async () => json(body())) as never, scanIntervalMs: 0 }, { TMDB_API_TOKEN: 'k3y' });
    const m = await seedMovie(t.db, { name: 'F' });
    await t.db.title.update({ where: { id: m.titleId }, data: { tmdbId: TID, tmdbKind: 'movie' } });
    return { t, id: m.titleId };
  }
  const refresh = (t: Awaited<ReturnType<typeof makeApp>>, id: number) => t.app.inject({ method: 'POST', url: `/api/v1/titles/${id}/tmdb-refresh`, headers: t.actorHeaders });
  const detalhe = async (t: Awaited<ReturnType<typeof makeApp>>, id: number) => (await t.app.inject({ url: `/api/v1/titles/${id}`, headers: t.actorHeaders })).json();

  it('grava a chave e o logo (w500) e o detalhe os devolve; sem refresh, vêm nulos', async () => {
    const { t, id } = await montar(() => corpo());
    expect(await detalhe(t, id)).toMatchObject({ trailerKey: null, logoUrl: null });
    expect((await refresh(t, id)).statusCode).toBe(200);
    expect(await t.db.title.findUniqueOrThrow({ where: { id } })).toMatchObject({ trailerKey: 'boaChave123', logoPath: 'tmdb/w500/lg.png' });
    expect(await detalhe(t, id)).toMatchObject({ trailerKey: 'boaChave123', logoUrl: '/images/tmdb/w500/lg.png' });
  });

  it('mudar só o trailer ou o logo conta como mudança e é gravado', async () => {
    let n = 0;
    const { t, id } = await montar(() => corpo({ videos: { results: [video(n ? 'outraChave12' : 'boaChave123')] }, images: { logos: [logo(n ? '/novo.png' : '/lg.png', 'pt')] } }));
    await refresh(t, id);
    n = 1;
    await refresh(t, id);
    expect(await t.db.title.findUniqueOrThrow({ where: { id } })).toMatchObject({ trailerKey: 'outraChave12', logoPath: 'tmdb/w500/novo.png' });
  });

  it('desvincular do TMDB zera os dois', async () => {
    const { t, id } = await montar(() => corpo());
    await refresh(t, id);
    const r = await t.app.inject({ method: 'PATCH', url: `/api/v1/titles/${id}`, headers: t.actorHeaders, payload: { tmdbId: null, tmdbKind: null } });
    expect(r.statusCode).toBe(200);
    expect(await t.db.title.findUniqueOrThrow({ where: { id } })).toMatchObject({ trailerKey: null, logoPath: null });
    expect(r.json()).toMatchObject({ trailerKey: null, logoUrl: null });
  });

  it('religar a outro TMDB limpa trailer, logo, elenco e dados automáticos do vínculo anterior, mesmo com o refresh falhando; a faixa manual fica', async () => {
    let down = false;
    const { t, id } = await montar(() => {
      if (down) throw new Error('TMDB fora');
      return corpo({ vote_average: 7.5, credits: { cast: [{ id: 5, name: 'Ator', order: 0, character: 'X' }], crew: [] }, production_companies: [{ id: 2, name: 'Estúdio' }] });
    });
    await t.app.inject({ method: 'PATCH', url: `/api/v1/titles/${id}`, headers: t.actorHeaders, payload: { ageRating: '12' } });
    await refresh(t, id);
    expect((await detalhe(t, id)).credits.cast).toHaveLength(1);
    down = true;
    const r = await t.app.inject({ method: 'PATCH', url: `/api/v1/titles/${id}`, headers: t.actorHeaders, payload: { tmdbId: TID + 1, tmdbKind: 'movie' } });
    expect(r.statusCode).toBe(200);
    await new Promise((res) => setTimeout(res, 50));
    expect(await t.db.title.findUniqueOrThrow({ where: { id } })).toMatchObject({ tmdbId: TID + 1, trailerKey: null, logoPath: null, voteAverage: null, ageRatingManual: '12' });
    const d = await detalhe(t, id);
    expect(d).toMatchObject({ trailerKey: null, logoUrl: null });
    expect(d.credits.cast).toHaveLength(0);
    expect(d.companies.studios).toHaveLength(0);
  });
});
