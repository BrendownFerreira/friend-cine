import { describe, it, expect } from 'vitest';
import { normalizeLanguage } from '../src/index.js';

describe('normalizeLanguage', () => {
  it('português em todas as grafias', () => {
    for (const c of ['pt', 'pt-br', 'pt_BR', 'por', 'pob']) expect(normalizeLanguage(c)).toBe('por');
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
