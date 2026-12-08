import { describe, expect, it } from 'vitest';
import { languageFromName, pairSubtitles } from '../../src/torrent/subtitles.js';

describe('languageFromName', () => {
  it.each([
    ['Filme.pt-BR.srt', 'pt-BR'],
    ['Filme.por.srt', 'por'],
    ['Filme.PT_BR.forced.srt', 'pt-BR'],
    ['Filme.en.srt', 'eng'],
    ['Filme.srt', 'und'],
    ['[Grupo] Filme 720p.spa.ass', 'spa'],
    ['Legendas/Filme.pob.srt', 'pt-BR'],
  ])('%s → %s', (name, lang) => expect(languageFromName(name)).toBe(lang));
});

describe('pairSubtitles', () => {
  it('par pelo nome-base, com ou sem idioma no nome da legenda', () => {
    const m = pairSubtitles(
      [{ id: 1, name: 'Filme.mkv' }, { id: 2, name: 'Outro.mkv' }],
      [{ id: 10, name: 'Filme.pt-BR.srt' }, { id: 11, name: 'Filme.srt' }, { id: 12, name: 'Filme.EN.forced.srt' }, { id: 13, name: 'Solta.srt' }],
    );
    expect(m.get(1)).toEqual([10, 11, 12]);
    expect(m.get(2)).toEqual([]);
  });
  it('dois episódios: a legenda fica só com o dela', () => {
    const m = pairSubtitles(
      [{ id: 1, name: 'S01E01.mkv' }, { id: 2, name: 'S01E02.mkv' }], [{ id: 10, name: 'S01E01.por.srt' }],
    );
    expect(m.get(1)).toEqual([10]);
    expect(m.get(2)).toEqual([]);
  });
  it('um vídeo só leva todas as legendas, inclusive de nome diferente', () => {
    const m = pairSubtitles([{ id: 1, name: 'Filme.mkv' }], [{ id: 10, name: 'Qualquer.srt' }, { id: 11, name: 'Filme.eng.srt' }]);
    expect(m.get(1)).toEqual([10, 11]);
  });
  it('dois vídeos e legenda sem par: nenhum fica com ela', () => {
    const m = pairSubtitles([{ id: 1, name: 'A.mkv' }, { id: 2, name: 'B.mkv' }], [{ id: 10, name: 'C.srt' }]);
    expect([...m.values()].flat()).toEqual([]);
  });
});
