import { describe, expect, it } from 'vitest';
import { chipOptions } from './chips';

const sug = [{ label: 'Ficção científica' }, { label: 'Drama' }];

describe('chipOptions', () => {
  it('filtra por texto dobrado', () => {
    const o = chipOptions('fic', [], sug, true);
    expect(o[0]).toMatchObject({ label: 'Ficção científica', create: false });
    expect(o[o.length - 1]).toMatchObject({ label: 'fic', create: true });
  });
  it('não oferece o que já foi escolhido', () => {
    const o = chipOptions('', ['drama'], sug, true);
    expect(o.map((x) => x.label)).toEqual(['Ficção científica']);
  });
  it('sem criar quando casa exato', () => {
    expect(chipOptions('drama', [], sug, true).some((x) => x.create)).toBe(false);
  });
  it('sem criar quando já escolhida', () => {
    expect(chipOptions('Drama', ['Drama'], sug, true)).toEqual([]);
  });
  it('allowCreate false nunca cria', () => {
    expect(chipOptions('xyz', [], sug, false)).toEqual([]);
  });
  it('texto vazio lista as sugestões', () => {
    const o = chipOptions('', [], sug, true);
    expect(o).toHaveLength(2);
    expect(o.some((x) => x.create)).toBe(false);
  });
});
