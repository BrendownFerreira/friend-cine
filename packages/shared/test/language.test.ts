import { describe, it, expect } from 'vitest';
import { normalizeLanguage } from '../src/index.js';

describe('normalizeLanguage', () => {
  it('português em todas as grafias', () => {
    for (const c of ['pt', 'pt-br', 'pt_BR', 'por', 'pob']) expect(normalizeLanguage(c)).toBe('por');
  });
  it('demais idiomas e desconhecidos', () => {
    expect(normalizeLanguage('en')).toBe('eng');
    expect(normalizeLanguage('JPN')).toBe('jpn');
    expect(normalizeLanguage('es')).toBe('spa');
    expect(normalizeLanguage(undefined)).toBe('und');
    expect(normalizeLanguage('')).toBe('und');
    expect(normalizeLanguage('xx')).toBe('und');
  });
});
