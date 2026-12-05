import { describe, expect, it } from 'vitest';
import { decodeActor, encodeActor } from '../src/index.js';

describe('x-actor', () => {
  it.each(['João 🎬', '日本', 'Ana'])('ida e volta com %s (cabeçalho só ASCII)', (nick) => {
    const header = encodeActor(nick);
    expect(header).toMatch(/^[\x20-\x7e]*$/);
    expect(decodeActor(header)).toBe(nick);
  });

  it('ausente, malformado ou inválido vira null sem lançar', () => {
    expect(decodeActor(undefined)).toBeNull();
    expect(decodeActor('%E0%A4%A')).toBeNull();
    expect(decodeActor('')).toBeNull();
    expect(decodeActor(encodeActor('x'.repeat(33)))).toBeNull();
  });
});
