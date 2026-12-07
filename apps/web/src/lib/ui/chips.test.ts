import { describe, expect, it } from 'vitest';
import { acceptChip, blurChip, chipOptions } from './chips';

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

describe('chipOptions e acentos', () => {
  it('ficcao casa com Ficção', () => {
    expect(chipOptions('ficcao', [], sug, false)[0]?.label).toBe('Ficção científica');
  });
});

describe('acceptChip', () => {
  it('duplicata por caixa ou acento vira null', () => {
    expect(acceptChip('drama', ['Drama'], sug, true)).toBeNull();
    expect(acceptChip(' DRAMA ', ['Drama'], sug, true)).toBeNull();
    expect(acceptChip('ficcao cientifica', ['Ficção científica'], sug, true)).toBeNull();
  });
  it('vazio vira null', () => {
    expect(acceptChip('  ', [], sug, true)).toBeNull();
  });
  it('allowCreate false recusa texto fora da lista', () => {
    expect(acceptChip('xyz', [], sug, false)).toBeNull();
  });
  it('allowCreate false aceita o rótulo canônico da sugestão', () => {
    expect(acceptChip('drama', [], sug, false)).toBe('Drama');
  });
  it('allowCreate true cria o texto aparado', () => {
    expect(acceptChip(' nova ', [], sug, true)).toBe('nova');
  });
});

describe('blurChip (sair do campo)', () => {
  it('texto que casa exato, sem caixa e acento, escolhe a opção existente', () => {
    expect(blurChip('FICCAO CIENTIFICA', [], sug)).toBe('Ficção científica');
  });
  it('texto que não casa com nada não vira item novo', () => {
    expect(blurChip('nova', [], sug)).toBeNull();
    expect(blurChip('fic', [], sug)).toBeNull();
  });
});
