import { describe, expect, it } from 'vitest';
import { leadingEpisode, parseImdbId, seasonFromText } from '../src/index.js';

describe('parseImdbId', () => {
  it.each([
    ['tt1284388', 'tt1284388'],
    ['https://www.imdb.com/pt/title/tt1124373/', 'tt1124373'],
    ['https://m.imdb.com/pt/title/tt1284388/?ref_=x', 'tt1284388'],
    ['  TT1284388 ', 'tt1284388'],
    ['https://www.imdb.com/title/tt12345678901', null], // 11 dígitos
    ['tt123456', null], // 6 dígitos
    ['Sons of Anarchy', null],
  ])('parseImdbId(%j) = %j', (t, id) => expect(parseImdbId(t)).toBe(id));
});

describe('leadingEpisode', () => {
  it.each([
    ['01 - Pilot.mp4', 1],
    ['13. The Revelator.mkv', 13],
    ['07 Old Bones.mp4', 7],
    ['Pilot.mp4', null],
    ['2008 - Filme.mkv', null],
  ])('leadingEpisode(%j) = %j', (n, e) => expect(leadingEpisode(n)).toBe(e));
});

describe('seasonFromText', () => {
  it.each([
    ['Sons of Anarchy  1ª Temporada (2008) BDRip 720p', 1],
    ['Serie Temporada 3', 3],
    ['Show Season 2 1080p', 2],
    ['Show.S04.720p', 4],
    ['Filme (2008) 1080p', null],
    ['Show Season 1-7 Completa', null],
    ['Serie 1ª a 7ª Temporada', null],
    ['Show S01-S07', null],
    ['Show Seasons 1 to 3', null],
    ['Show 2008 - S02 720p', 2],
    ['Show Season 1 - 1080p', 1],
  ])('seasonFromText(%j) = %j', (t, s) => expect(seasonFromText(t)).toBe(s));
});
