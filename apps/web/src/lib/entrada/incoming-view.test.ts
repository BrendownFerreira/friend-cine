import { describe, expect, it } from 'vitest';
import { fixtures } from '../../mocks/fixtures';
import { matchExisting, mergeRows, toClassify, toRow, validateRow } from './incoming-view';

const base = fixtures.incoming[0]!;
const withName = (filename: string) => toRow({ ...base, filename });

describe('toRow', () => {
  it('nunca mostra caminho de disco', () => {
    for (const filename of ['/mnt/media/entrada/Filme (2020).mkv', 'C:\\Users\\dono\\Videos\\Filme (2020).mkv', 'Filme (2020).mkv']) {
      const row = withName(filename);
      expect(row.filename).toBe('Filme (2020).mkv');
      const texts = Object.values(row).filter((v): v is string => typeof v === 'string');
      expect(texts.some((t) => /[\\/]/.test(t))).toBe(false);
    }
  });

  it('expõe nome, tamanho e a sugestão para edição', () => {
    const row = toRow(fixtures.incoming[1]!);
    expect(row).toMatchObject({ filename: 'Nave Mae (2023) 2160p HDR.mkv', sizeLabel: '13,8 GB', title: 'Nave Mãe', year: '2023', mode: 'new', selected: false });
    expect(row.tmdb?.tmdbId).toBe(9001);
  });
});

describe('toClassify', () => {
  it('gera titleId quando um título existente foi escolhido, nunca os dois', () => {
    const row = { ...toRow(base), mode: 'existing' as const, titleId: 7, titleKind: 'series' as const };
    const body = toClassify(row);
    expect(body).toEqual({ titleId: 7, seasonNumber: 2, episodeNumber: 3 });
    expect('newTitle' in body).toBe(false);
  });

  it('gera newTitle quando não, sem titleId', () => {
    const body = toClassify(toRow(base));
    expect(body).toMatchObject({ newTitle: { kind: 'series', name: 'Noites de Cobre', year: 2021 }, seasonNumber: 2, episodeNumber: 3 });
    expect('titleId' in body).toBe(false);
  });

  it('filme não leva temporada nem episódio, e o TMDB sugerido vai junto', () => {
    const body = toClassify(toRow(fixtures.incoming[1]!));
    expect(body).toMatchObject({ newTitle: { kind: 'movie', tmdbId: 9001, tmdbKind: 'movie' } });
    expect('seasonNumber' in body).toBe(false);
  });
});

describe('validateRow', () => {
  it('pede título existente, nome e números válidos', () => {
    expect(validateRow({ ...toRow(base), mode: 'existing' })).toMatch(/título/i);
    expect(validateRow({ ...toRow(base), title: '  ' })).toMatch(/nome/i);
    expect(validateRow({ ...toRow(base), year: '20x1' })).toMatch(/ano/i);
    expect(validateRow({ ...toRow(base), episode: 'a' })).toMatch(/episódio/i);
    expect(validateRow(toRow(base))).toBeNull();
  });
});

describe('mergeRows', () => {
  it('mantém a edição das linhas conhecidas e acrescenta as novas', () => {
    const [a, b] = fixtures.incoming;
    const edited = { ...toRow(a!), title: 'Editado', selected: true };
    const merged = mergeRows([edited], [a!, b!]);
    expect(merged.map((r) => r.id)).toEqual([a!.id, b!.id]);
    expect(merged[0]).toMatchObject({ title: 'Editado', selected: true });
  });
  it('tira as que sumiram do servidor', () => {
    const [a, b] = fixtures.incoming;
    expect(mergeRows([toRow(a!), toRow(b!)], [b!]).map((r) => r.id)).toEqual([b!.id]);
  });
});

describe('matchExisting', () => {
  const titles = [{ id: 3, name: 'Noites de Cobre (SIMULADO)', kind: 'series' as const }];
  it('escolhe o título existente de mesmo nome, sem acento nem caixa', () => {
    const row = matchExisting({ ...toRow(base), title: 'noites de cóbre' }, titles);
    expect(row).toMatchObject({ mode: 'existing', titleId: 3, titleKind: 'series' });
  });
  it('mantém título novo quando nada bate', () => {
    expect(matchExisting({ ...toRow(base), title: 'Outro' }, titles).mode).toBe('new');
  });
});
