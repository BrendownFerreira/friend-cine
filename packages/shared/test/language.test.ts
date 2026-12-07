import { describe, it, expect } from 'vitest';
import { normalizeLanguage, LanguageCodeSchema } from '../src/index.js';

describe('normalizeLanguage', () => {
  it('português: região do Brasil guardada, sem região vira por', () => {
    for (const c of ['pt-br', 'pt_BR', 'pob']) expect(normalizeLanguage(c)).toBe('pt-BR');
    for (const c of ['pt', 'por']) expect(normalizeLanguage(c)).toBe('por');
  });
  it('2 letras comuns viram 3', () => {
    expect(normalizeLanguage('en')).toBe('eng');
    expect(normalizeLanguage('es')).toBe('spa');
    expect(normalizeLanguage('ko')).toBe('kor');
    expect(normalizeLanguage('it')).toBe('ita');
    expect(normalizeLanguage('ja')).toBe('jpn');
    expect(normalizeLanguage('zh-TW')).toBe('chi');
  });
  it('3 letras passam como vieram (minúsculas)', () => {
    expect(normalizeLanguage('JPN')).toBe('jpn');
    expect(normalizeLanguage('fre')).toBe('fre');
    expect(normalizeLanguage('ita')).toBe('ita');
    expect(normalizeLanguage('kor')).toBe('kor');
  });
  it('vazio ou inválido vira und', () => {
    for (const c of [undefined, null, '', 'xx', 'abcd', '12a']) expect(normalizeLanguage(c)).toBe('und');
  });
});
describe('LanguageCodeSchema', () => {
  it('aceita e canoniza', () => {
    for (const [i, o] of [['por', 'por'], ['und', 'und'], ['pt-BR', 'pt-BR'], ['pt-br', 'pt-BR'], ['es-419', 'es-419'], ['en', 'en']])
      expect(LanguageCodeSchema.parse(i)).toBe(o);
  });
  it('recusa', () => {
    for (const c of ['pt_BR', 'portugues', '', 'p', 'pt-BRA', 'pt-'])
      expect(LanguageCodeSchema.safeParse(c).success).toBe(false);
  });
});
