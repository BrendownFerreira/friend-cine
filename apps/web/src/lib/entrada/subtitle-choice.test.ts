import { describe, expect, it } from 'vitest';
import { defaultSubtitleIds, languageLabel, subtitleNote, type IncomingSubtitle } from './subtitle-choice';

const sub = (fileId: number, extra: Partial<IncomingSubtitle> = {}): IncomingSubtitle => ({ fileId, name: `s${fileId}.srt`, language: 'pt-BR', size: 100, paired: false, usedIn: null, ...extra });

describe('defaultSubtitleIds', () => {
  it('marca as do par que ainda não foram usadas', () => {
    const subs = [sub(1, { paired: true }), sub(2), sub(3, { paired: true, usedIn: 'T1:E1' }), sub(4, { paired: true })];
    expect(defaultSubtitleIds(subs)).toEqual([1, 4]);
  });
  it('lista vazia não marca nada', () => {
    expect(defaultSubtitleIds([])).toEqual([]);
  });
});

describe('subtitleNote', () => {
  it('avisa onde a legenda já foi usada', () => {
    expect(subtitleNote(sub(1, { usedIn: 'T1:E1' }))).toBe('Já usada em T1:E1');
  });
  it('sem uso, sem nota', () => {
    expect(subtitleNote(sub(1))).toBeNull();
  });
});

describe('languageLabel', () => {
  it('nomeia o idioma em português', () => {
    expect(languageLabel('en')).toBe('Inglês');
    expect(languageLabel('pt-BR')).toBe('Português (Brasil)');
  });
  it('und vira "Idioma não identificado"', () => {
    expect(languageLabel('und')).toBe('Idioma não identificado');
  });
});
