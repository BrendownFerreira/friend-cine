import { describe, expect, it } from 'vitest';
import { roleNote } from './roles';

describe('nota do papel na prateleira da coleção', () => {
  it('o título aberto sempre é marcado, com o papel se não for o principal', () => {
    expect(roleNote('main', true)).toBe('Este título');
    expect(roleNote('prequel', true)).toBe('Este título: prelúdio');
  });
  it('os outros só mostram o papel quando não é o principal', () => {
    expect(roleNote('main', false)).toBeNull();
    expect(roleNote('spinoff', false)).toBe('Derivado');
  });
});
