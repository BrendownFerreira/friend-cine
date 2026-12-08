import { IMAGES_PREFIX, MEDIA_PREFIX, routes } from '@friend-cine/shared';
import { describe, expect, it } from 'vitest';
import { localToday } from '../lib/ui/format';
import { fixtures, seasonListItem } from './fixtures';

const list = <T>(items: T[]) => ({ items, total: items.length });

describe('fixtures simuladas', () => {
  it('cada coleção passa no schema de resposta da rota', () => {
    expect(() => routes.listTitles.response.parse(list(fixtures.titles))).not.toThrow();
    for (const d of fixtures.titleDetails) routes.getTitle.response.parse(d);
    expect(() => routes.listSeasons.response.parse(list(fixtures.seasons.map(seasonListItem)))).not.toThrow();
    expect(() => routes.listEpisodes.response.parse(list(fixtures.episodes))).not.toThrow();
    for (const p of fixtures.playables) routes.getPlayable.response.parse(p);
    expect(() => routes.listIncoming.response.parse(list(fixtures.incoming))).not.toThrow();
    expect(() => routes.listJobs.response.parse(list(fixtures.jobs))).not.toThrow();
    expect(() => routes.listActivity.response.parse(list(fixtures.activity))).not.toThrow();
    expect(() => routes.listRooms.response.parse(list(fixtures.rooms))).not.toThrow();
  });

  it('a Entrada tem arquivos que apontam para um título do acervo, com e sem arquivo no episódio', () => {
    const achados = fixtures.incoming.flatMap((f) => (f.existing ? [f.existing] : []));
    expect(achados.map((e) => e.episodeHasFile).sort()).toEqual([false, true]);
    // a API só aponta um título de mesmo TMDB da sugestão: o dublê não pode inventar um par que ela não produziria
    for (const f of fixtures.incoming.filter((x) => x.existing)) {
      const { tmdb } = f.suggestion;
      expect(fixtures.titles.find((t) => t.id === f.existing!.titleId)).toMatchObject({ name: f.existing!.name, kind: f.existing!.kind, tmdbId: tmdb?.tmdbId, tmdbKind: tmdb?.tmdbKind });
    }
  });

  it('a série com TMDB (título 5) tem um episódio sem arquivo com estreia futura e outro sem arquivo e sem data', () => {
    const sem = fixtures.seasons.filter((s) => s.titleId === 5).flatMap((s) => fixtures.episodes.filter((e) => e.seasonId === s.id)).filter((e) => e.playableId === null);
    const futuro = sem.find((e) => e.airDate !== null);
    expect(futuro?.airDate && futuro.airDate > localToday()).toBe(true);
    expect(sem.some((e) => e.airDate === null)).toBe(true);
    // o arquivo 4 da Entrada aponta para o episódio 4, que existe sem arquivo
    expect(sem.map((e) => e.number)).toContain(4);
  });

  it('toda URL de imagem e mídia começa pelo prefixo do backend', () => {
    const urls = [...JSON.stringify(fixtures).matchAll(/"((?:posterUrl|backdropUrl|stillUrl|masterUrl|thumbsUrl|previewUrl|vttUrl|photoUrl|logoUrl))":"([^"]*)"/g)].map((m) => m[2] as string);
    expect(urls.length).toBeGreaterThan(50);
    for (const u of urls) expect(u.startsWith(MEDIA_PREFIX + '/') || u.startsWith(IMAGES_PREFIX + '/')).toBe(true);
  });

  it('cobre os casos de tela: título sem pôster, jobs em todos os estados, três salas (uma trancada)', () => {
    expect(fixtures.titles).toHaveLength(12);
    expect(fixtures.titles.some((t) => t.posterUrl === null)).toBe(true);
    expect(new Set(fixtures.jobs.map((j) => j.state))).toEqual(new Set(['queued', 'running', 'done', 'failed', 'canceled']));
    expect(fixtures.rooms).toHaveLength(3);
    expect(fixtures.rooms.filter((r) => r.hasPassword).map((r) => r.id)).toEqual(['sala-trancada']);
    expect(fixtures.titles.every((t) => t.name.includes('SIMULADO'))).toBe(true);
  });

  it('badges: as seis faixas, as três origens, sem classificação, qualidades variadas e áudio variado', () => {
    const ts = fixtures.titles;
    expect(new Set(ts.map((t) => t.ageRating))).toEqual(new Set(['L', '10', '12', '14', '16', '18', null]));
    expect(new Set(ts.map((t) => t.ageRatingSource))).toEqual(new Set(['br', 'us', 'manual', null]));
    expect(new Set(ts.map((t) => t.quality))).toEqual(new Set(['4K', '1080p', '720p', null]));
    // faixa e origem andam juntas
    expect(ts.every((t) => (t.ageRating === null) === (t.ageRatingSource === null))).toBe(true);
    const audios = fixtures.titleDetails.map((d) => d.audio);
    expect(audios).toContainEqual({ dubbed: true, subtitled: true, surround: true });
    expect(audios).toContainEqual({ dubbed: false, subtitled: true, surround: false });
  });

  it('créditos e empresas: filme com direção e elenco, série com criação e canal, pessoa sem foto, personagem vazio, título sem nada', () => {
    const d = (id: number) => fixtures.titleDetails.find((x) => x.id === id)!;
    expect(d(1).credits.directors).toHaveLength(1);
    expect(d(1).credits.cast.length).toBeGreaterThan(3);
    expect(d(3).credits.creators).toHaveLength(2);
    expect(d(3).companies.networks).toHaveLength(1);
    expect(d(2).credits.cast.length).toBeLessThanOrEqual(20);
    const cast = fixtures.titleDetails.flatMap((x) => x.credits.cast);
    expect(cast.some((p) => p.photoUrl === null)).toBe(true);
    expect(cast.some((p) => p.character === null)).toBe(true);
    expect(d(12)).toMatchObject({ credits: { directors: [], creators: [], cast: [] }, companies: { studios: [], networks: [] } });
    // a mesma pessoa é o mesmo objeto em todo título: id estável para o filtro
    const helena = cast.filter((p) => p.name === 'Helena Prado');
    expect(helena.length).toBeGreaterThan(2);
    expect(new Set(helena.map((p) => p.id))).toEqual(new Set([1]));
  });
});
