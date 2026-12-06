import { describe, it, expect } from 'vitest';
import { parseMediaFilename } from '../src/index.js';

describe('parseMediaFilename', () => {
  it('filme com ano solto e lixo de release', () => {
    expect(parseMediaFilename('Jogos Vorazes A Cantiga dos Pássaros e das Serpentes 2023 1080p WEB-DL DUAL 5.1.mkv'))
      .toEqual({ title: 'Jogos Vorazes A Cantiga dos Pássaros e das Serpentes', year: 2023, season: null, episode: null });
    expect(parseMediaFilename('Filme.2019.1080p.BluRay.x264.mkv'))
      .toEqual({ title: 'Filme', year: 2019, season: null, episode: null });
    expect(parseMediaFilename('Filme (1999).avi')).toEqual({ title: 'Filme', year: 1999, season: null, episode: null });
  });
  it('SxxEyy, NxM e episódio duplo', () => {
    expect(parseMediaFilename('Show.Name.S01E03.1080p.WEB.mkv')).toEqual({ title: 'Show Name', year: null, season: 1, episode: 3 });
    expect(parseMediaFilename('Show.Name.S01E03.2160p.HDR.HEVC.mkv')).toEqual({ title: 'Show Name', year: null, season: 1, episode: 3 });
    expect(parseMediaFilename('Show Name 2x11 720p.mp4')).toEqual({ title: 'Show Name', year: null, season: 2, episode: 11 });
    expect(parseMediaFilename('Show.S02E05E06.mkv').episode).toBe(5);
  });
  it('anime com grupo e episódio absoluto', () => {
    expect(parseMediaFilename('[Grupo] Frieren - 07 [1080p][ABCD1234].mkv'))
      .toEqual({ title: 'Frieren', year: null, season: 1, episode: 7 });
    expect(parseMediaFilename('[Sub] One Piece - 1089 (1080p).mkv'))
      .toEqual({ title: 'One Piece', year: null, season: 1, episode: 1089 });
  });
  it('resolução, codec e canais nunca viram ano nem episódio', () => {
    const r = parseMediaFilename('Filme 1920x1080 HEVC 10bit DUAL 5.1.mkv');
    expect(r).toEqual({ title: 'Filme', year: null, season: null, episode: null });
  });
  it('ano no início faz parte do título', () => {
    expect(parseMediaFilename('2012.mkv')).toEqual({ title: '2012', year: null, season: null, episode: null });
  });
});

describe('parseMediaFilename: casos da revisão', () => {
  it('ano é o último antes do marcador técnico', () => {
    expect(parseMediaFilename('Blade.Runner.2049.2017.1080p.BluRay.mkv'))
      .toEqual({ title: 'Blade Runner 2049', year: 2017, season: null, episode: null });
  });
  it('ano depois de " - " é ano, não episódio', () => {
    expect(parseMediaFilename('Homem-Aranha - 2002 (1080p).mkv'))
      .toEqual({ title: 'Homem-Aranha', year: 2002, season: null, episode: null });
  });
  it('S01 sozinho marca temporada', () => {
    expect(parseMediaFilename('Show.S01.1080p.mkv')).toEqual({ title: 'Show', year: null, season: 1, episode: null });
  });
  it('áudio é marcador técnico', () => {
    for (const tag of ['DTS-HD', '7.1', '5.1', 'DDP5.1', 'AAC', 'Atmos'])
      expect(parseMediaFilename(`Filme 2020 ${tag}.mkv`).title).toBe('Filme');
    expect(parseMediaFilename('Filme DTS-HD 7.1.mkv')).toEqual({ title: 'Filme', year: null, season: null, episode: null });
  });
});

describe('parseMediaFilename: temporada abreviada com episódio absoluto', () => {
  it('S2 - 2019: o número é ano, não episódio', () => {
    expect(parseMediaFilename('Show S2 - 2019.mkv')).toEqual({ title: 'Show', year: 2019, season: 2, episode: null });
  });
  it('S2 - 05 vale temporada 2, episódio 5', () => {
    expect(parseMediaFilename('[Grupo] Dr Stone S2 - 05 [1080p].mkv'))
      .toEqual({ title: 'Dr Stone', year: null, season: 2, episode: 5 });
  });
});
