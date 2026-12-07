import { IMAGES_PREFIX, MEDIA_PREFIX, routes } from '@friend-cine/shared';
import { describe, expect, it } from 'vitest';
import { fixtures } from './fixtures';

const list = <T>(items: T[]) => ({ items, total: items.length });

describe('fixtures simuladas', () => {
  it('cada coleção passa no schema de resposta da rota', () => {
    expect(() => routes.listTitles.response.parse(list(fixtures.titles))).not.toThrow();
    for (const d of fixtures.titleDetails) routes.getTitle.response.parse(d);
    expect(() => routes.listSeasons.response.parse(list(fixtures.seasons))).not.toThrow();
    expect(() => routes.listEpisodes.response.parse(list(fixtures.episodes))).not.toThrow();
    for (const p of fixtures.playables) routes.getPlayable.response.parse(p);
    expect(() => routes.listIncoming.response.parse(list(fixtures.incoming))).not.toThrow();
    expect(() => routes.listJobs.response.parse(list(fixtures.jobs))).not.toThrow();
    expect(() => routes.listActivity.response.parse(list(fixtures.activity))).not.toThrow();
    expect(() => routes.listRooms.response.parse(list(fixtures.rooms))).not.toThrow();
  });

  it('toda URL de imagem e mídia começa pelo prefixo do backend', () => {
    const urls = [...JSON.stringify(fixtures).matchAll(/"((?:posterUrl|backdropUrl|stillUrl|masterUrl|thumbsUrl|previewUrl|vttUrl))":"([^"]*)"/g)].map((m) => m[2] as string);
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
});
