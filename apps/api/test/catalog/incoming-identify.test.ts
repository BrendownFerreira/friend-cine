import { IMDB_UNKNOWN } from '@friend-cine/shared';
import { afterEach, describe, expect, it } from 'vitest';
import { suggestionFromMatch } from '../../src/catalog/incoming-store.js';
import type { ImdbMatch } from '../../src/tmdb/client.js';
import { seedTorrent } from '../torrent/seed.js';
import { closeApps, makeApp } from './helpers.js';

afterEach(closeApps);

const SERIE = { tmdbId: 1409, tmdbKind: 'tv' as const, name: 'Filhos da Anarquia', originalName: 'Sons of Anarchy', year: 2008, overview: null, posterPath: null };
const serie: ImdbMatch = { imdbId: 'tt1124373', tmdb: SERIE, season: null, episode: null, episodeName: null };
const piloto: ImdbMatch = { imdbId: 'tt1284388', tmdb: SERIE, season: 1, episode: 1, episodeName: 'Piloto' };
const filme: ImdbMatch = { imdbId: 'tt0000007', tmdb: { ...SERIE, tmdbId: 7, tmdbKind: 'movie', name: 'Filme', year: 2010 }, season: null, episode: null, episodeName: null };
const TORRENT = 'Sons of Anarchy  1ª Temporada (2008) BDRip 720p Dual Audio';
// os 13 arquivos do caso real (produção, 2026-12-08)
const CASO = ['01 - Pilot.mp4', '02 - Seeds.mp4', '03 - Fun Town.mp4', '04 - Patch Over.mp4', '05 - Giving Back.mp4', '06 - AK-51.mp4', '07 - Old Bones.mp4',
  '08 - The Pull.mp4', '09 - Hell Followed.mp4', '10 - Better Half.mp4', '11 - Capybara.mp4', '12 - The Sleep of Babies.mp4', '13 - The Revelator.mp4'];

describe('suggestionFromMatch', () => {
  const ctx = { texts: [TORRENT], season: null };
  it('série: título e ano do TMDB, temporada do nome do torrent, episódio do começo do arquivo', () => {
    expect(suggestionFromMatch(serie, '01 - Pilot.mp4', ctx)).toEqual({
      suggestedKind: 'series', suggestion: { title: 'Filhos da Anarquia', year: 2008, season: 1, episode: 1, tmdb: SERIE },
    });
    expect(CASO.map((n) => suggestionFromMatch(serie, n, ctx).suggestion)).toEqual(CASO.map((_, i) => expect.objectContaining({ season: 1, episode: i + 1 })));
  });
  it('série: o SxxEyy do arquivo vale sobre a temporada do torrent', () => {
    expect(suggestionFromMatch(serie, 'Show.S02E05.mkv', ctx).suggestion).toMatchObject({ season: 2, episode: 5 });
  });
  it('série: a temporada do contexto vale sobre o texto', () => {
    expect(suggestionFromMatch(serie, '03 - Fun Town.mp4', { texts: [TORRENT], season: 4 }).suggestion).toMatchObject({ season: 4, episode: 3 });
  });
  it('série sem temporada em lugar nenhum: nula', () => {
    expect(suggestionFromMatch(serie, '03 - Fun Town.mp4', { texts: [], season: null }).suggestion).toMatchObject({ season: null, episode: 3 });
  });
  it('série: "Nome - 05" não inventa temporada 1 sobre a do contexto ou do texto', () => {
    expect(suggestionFromMatch(serie, 'Sons of Anarchy - 05 - Giving Back.mkv', { texts: ['Sons of Anarchy 2ª Temporada'], season: null }).suggestion).toMatchObject({ season: 2, episode: 5 });
    expect(suggestionFromMatch(serie, 'Sons of Anarchy - 05 - Giving Back.mkv', { texts: [], season: 3 }).suggestion).toMatchObject({ season: 3, episode: 5 });
    expect(suggestionFromMatch(serie, 'Sons of Anarchy - 05 - Giving Back.mkv', { texts: [], season: null }).suggestion).toMatchObject({ season: 1, episode: 5 });
  });
  it('série: a pasta vale sobre o nome do torrent, e faixa de temporadas não decide', () => {
    expect(suggestionFromMatch(serie, '01 - Pilot.mp4', { texts: ['Season 3', 'Sons of Anarchy Season 1-7'], season: null }).suggestion).toMatchObject({ season: 3, episode: 1 });
    expect(suggestionFromMatch(serie, '01 - Pilot.mp4', { texts: ['.', 'Sons of Anarchy 1ª a 7ª Temporada'], season: null }).suggestion).toMatchObject({ season: null, episode: 1 });
  });
  it('episódio: temporada e número do TMDB, qualquer que seja o nome', () => {
    expect(suggestionFromMatch(piloto, 'Qualquer.mkv', { texts: [], season: null }).suggestion).toMatchObject({ season: 1, episode: 1 });
  });
  it('filme: sem temporada nem episódio', () => {
    expect(suggestionFromMatch(filme, '01 - Pilot.mp4', ctx)).toEqual({
      suggestedKind: 'movie', suggestion: { title: 'Filme', year: 2010, season: null, episode: null, tmdb: filme.tmdb },
    });
  });
});

describe('identifyIncoming', () => {
  const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
  const vazio = { movie_results: [], tv_results: [], tv_episode_results: [] };
  const show = { id: 1409, name: 'Filhos da Anarquia', original_name: 'Sons of Anarchy', first_air_date: '2008-09-03', overview: null, poster_path: null };

  async function setup(onFind: () => Promise<Response> | Response) {
    const fetch = async (u: string | URL) => (new URL(String(u)).pathname.startsWith('/3/find/') ? onFind() : json(show));
    const t = await makeApp({ scanIntervalMs: 0, fetch: fetch as never }, { TMDB_API_KEY: 'k' });
    await t.app.ready();
    const s = await seedTorrent(t.db, t.dataDir, { name: TORRENT, videos: ['01 - Pilot.mp4'] });
    const id = s.videos[0]!.incomingId;
    const identify = (imdbId: string) => t.app.inject({ method: 'POST', url: `/api/v1/incoming/${id}/identify`, headers: t.actorHeaders, payload: { imdbId } });
    return { ...t, id, identify };
  }

  it('regrava a sugestão e devolve o item com existing', async () => {
    const t = await setup(() => json({ ...vazio, tv_results: [show] }));
    const agora = new Date();
    const titulo = await t.db.title.create({ data: { kind: 'series', name: 'Filhos', nameFold: 'filhos', tmdbId: 1409, tmdbKind: 'tv', createdAt: agora, updatedAt: agora } });
    const res = await t.identify('https://www.imdb.com/pt/title/tt1124373/');
    expect(res.statusCode).toBe(200);
    const item = res.json();
    expect(item).toMatchObject({ id: t.id, suggestedKind: 'series', suggestion: { title: 'Filhos da Anarquia', season: 1, episode: 1 }, existing: { titleId: titulo.id } });
    expect(item.torrent.name).toBe(TORRENT);
    const row = await t.db.incomingFile.findUniqueOrThrow({ where: { id: t.id } });
    expect(row.suggestedKind).toBe('series');
    expect(row.suggestion).toMatchObject({ season: 1, episode: 1, tmdb: { tmdbId: 1409 } });
    const act = await t.db.activity.findFirst({ where: { entity: 'incoming', entityId: t.id }, orderBy: { id: 'desc' } });
    expect(act?.action).toBe('update');
  });

  it('id que o TMDB não conhece: 404 e nada gravado', async () => {
    const t = await setup(() => json(vazio));
    const antes = await t.db.incomingFile.findUniqueOrThrow({ where: { id: t.id } });
    const res = await t.identify('tt9999999');
    expect(res.statusCode).toBe(404);
    expect(res.json().error.message).toBe(IMDB_UNKNOWN);
    expect(await t.db.incomingFile.findUniqueOrThrow({ where: { id: t.id } })).toEqual(antes);
  });

  it('item que sumiu durante a busca: 404 e nada recriado', async () => {
    let apagar: () => Promise<unknown> = async () => {};
    const t = await setup(async () => {
      await apagar();
      return json({ ...vazio, tv_results: [show] });
    });
    apagar = () => t.db.$transaction([t.db.torrentFile.updateMany({ where: { incomingId: t.id }, data: { incomingId: null } }), t.db.incomingFile.delete({ where: { id: t.id } })]);
    const res = await t.identify('tt1124373');
    expect(res.statusCode).toBe(404);
    expect(await t.db.incomingFile.count({ where: { id: t.id } })).toBe(0);
  });

  it('texto sem id: 400 com a mensagem do desenho', async () => {
    const t = await setup(() => json(vazio));
    const res = await t.identify('Sons of Anarchy');
    expect(res.statusCode).toBe(400);
  });
});
