import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { resolveInside, toRel } from '../../src/catalog/paths.js';

const base = path.resolve('/tmp/base');

describe('resolveInside', () => {
  it('aceita a própria base e caminhos dentro dela', () => {
    expect(resolveInside(base, '.')).toBe(base);
    expect(resolveInside(base, 'a/b.mkv')).toBe(path.join(base, 'a', 'b.mkv'));
  });
  it('recusa .. , absoluto fora e pasta irmã com mesmo prefixo', () => {
    for (const rel of ['../x', 'a/../../x', path.resolve('/etc/passwd'), '../base2/x'])
      expect(() => resolveInside(base, rel), rel).toThrowError(expect.objectContaining({ status: 403, code: 'FORBIDDEN' }));
  });
  it('toRel usa barras', () => {
    expect(toRel(base, path.join(base, 'a', 'b.mkv'))).toBe('a/b.mkv');
  });
});
