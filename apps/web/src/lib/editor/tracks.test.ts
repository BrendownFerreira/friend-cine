import { describe, expect, it } from 'vitest';
import { applyTrackUpdate, languagePatch, languageName } from './tracks';

const t = (id: number, sourceId: number, isDefault: boolean) => ({ id, sourceId, isDefault });

describe('applyTrackUpdate', () => {
  it('marcar uma faixa como padrão desmarca as outras do mesmo arquivo', () => {
    const out = applyTrackUpdate([t(1, 10, true), t(2, 10, false), t(3, 20, true)], t(2, 10, true));
    expect(out.map((x) => x.isDefault)).toEqual([false, true, true]);
  });
  it('desmarcar não mexe nas outras', () => {
    const out = applyTrackUpdate([t(1, 10, true), t(2, 10, false)], t(2, 10, false));
    expect(out.map((x) => x.isDefault)).toEqual([true, false]);
  });
});

describe('languageName', () => {
  it('nomeia em português e devolve o código quando não conhece', () => {
    expect(languageName('en')).toBe('Inglês');
    expect(languageName('!!')).toBe('!!');
  });
});

describe('languagePatch', () => {
  it('rascunho de rótulo não salvo conta como rótulo escrito', () => {
    expect(languagePatch({ label: 'Rascunho' }, 'en')).toEqual({ language: 'en' });
  });
  it('und vira Indefinido', () => {
    expect(languageName('und')).toBe('Indefinido');
    expect(languagePatch({ label: null }, 'und')).toEqual({ language: 'und', label: 'Indefinido' });
  });
  it('rótulo escrito nunca é tocado', () => {
    expect(languagePatch({ label: 'COMPLETA PT-BR' }, 'pt-BR')).toEqual({ language: 'pt-BR' });
  });
  it('sem rótulo, leva o nome do idioma', () => {
    expect(languagePatch({ label: null }, 'es-419')).toEqual({ language: 'es-419', label: 'Espanhol (América Latina)' });
  });
});
