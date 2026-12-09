import { describe, expect, it } from 'vitest';
import { fixtures } from '../../mocks/fixtures';
import type { Category, Genre } from '@friend-cine/shared';
import { applyTmdb, buildCatalog, destinationOf, dropTmdb, existingNotice, hasEpisode, idsOf, labelsOf, matchExisting, mergeRows, rowState, tallyText, toClassify, toRow, validateRow, type Row } from './incoming-view';

const base = fixtures.incoming[0]!;
const cat = (id: number, name: string): Category => ({ id, slug: name.toLowerCase(), name, names: { 'pt-BR': name }, position: id, count: 0 });
const gen = (id: number, name: string, extra: Partial<Genre> = {}): Genre => ({ id, slug: null, name, names: { 'pt-BR': name }, parentId: null, categoryId: null, tmdbGenreId: null, count: 0, ...extra });
// categorias 1 e 7, gêneros 2, 3 e 6 (6 é filho do 2)
const catalog = buildCatalog([cat(1, 'Anime'), cat(7, 'Documentário')], [gen(2, 'Fantasia'), gen(3, 'Drama'), gen(6, 'Isekai', { parentId: 2 })]);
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

describe('toClassify com legendas do torrent', () => {
  const subs = [
    { fileId: 11, name: 'a.srt', language: 'pt-BR', size: 10, paired: true, usedIn: null },
    { fileId: 12, name: 'b.srt', language: 'en', size: 10, paired: false, usedIn: null },
  ];
  const fromTorrent = toRow({ ...base, torrent: { id: 1, name: 'Pacote', subtitles: subs } });

  it('a linha de torrent já vem com as do par marcadas', () => {
    expect(fromTorrent.subtitleIds).toEqual([11]);
  });
  it('manda exatamente os ids marcados', () => {
    expect(toClassify({ ...fromTorrent, subtitleIds: [11, 12] }, catalog).subtitleFileIds).toEqual([11, 12]);
  });
  it('marcar nada manda lista vazia', () => {
    expect(toClassify({ ...fromTorrent, subtitleIds: [] }, catalog).subtitleFileIds).toEqual([]);
  });
  it('arquivo comum não manda o campo', () => {
    expect('subtitleFileIds' in toClassify(toRow(base), catalog)).toBe(false);
  });
});

describe('toClassify', () => {
  it('gera titleId quando um título existente foi escolhido, nunca os dois', () => {
    const row = { ...toRow(base), mode: 'existing' as const, titleId: 7, titleKind: 'series' as const };
    const body = toClassify(row, catalog);
    expect(body).toEqual({ titleId: 7, seasonNumber: 2, episodeNumber: 3 });
    expect('newTitle' in body).toBe(false);
  });

  it('gera newTitle quando não, sem titleId', () => {
    const body = toClassify(toRow(base), catalog);
    expect(body).toMatchObject({ newTitle: { kind: 'series', name: 'Noites de Cobre', year: 2021 }, seasonNumber: 2, episodeNumber: 3 });
    expect('titleId' in body).toBe(false);
  });

  it('toClassify leva categorias e gêneros', () => {
    const body = toClassify({ ...toRow(base), kind: 'series', categories: [1], genres: [2] }, catalog);
    expect(body.newTitle).toMatchObject({ kind: 'series', categories: [1], genres: [2] });
  });

  it('só manda ids que existem no catálogo: o que não aparece como etiqueta não é gravado', () => {
    const body = toClassify({ ...toRow(base), categories: [1, 99], genres: [2, 98] }, catalog);
    expect(body.newTitle).toMatchObject({ categories: [1], genres: [2] });
  });

  it('sem catálogo (carregando ou falhou) manda listas vazias', () => {
    const body = toClassify({ ...toRow(base), categories: [1], genres: [2] }, null);
    expect(body.newTitle).toMatchObject({ categories: [], genres: [] });
  });

  it('filme não leva temporada nem episódio, e o TMDB sugerido vai junto', () => {
    const body = toClassify(toRow(fixtures.incoming[1]!), catalog);
    expect(body).toMatchObject({ newTitle: { kind: 'movie', tmdbId: 9001, tmdbKind: 'movie' } });
    expect('seasonNumber' in body).toBe(false);
  });
});

describe('hasEpisode', () => {
  it('filme não tem episódio, mesmo com categoria anime', () => {
    expect(hasEpisode({ ...toRow(base), kind: 'movie', categories: [1] })).toBe(false);
  });
  it('só série tem episódio', () => {
    expect(hasEpisode({ ...toRow(base), kind: 'series' })).toBe(true);
    expect(hasEpisode({ ...toRow(base), kind: 'other' })).toBe(false);
  });
});

describe('applyTmdb', () => {
  const details = { tmdbKind: 'tv' as const, suggested: { categoryIds: [1], genreIds: [2, 3] } };
  it('põe o formato do TMDB e as sugestões, sem repetir o que já está, e guarda o que veio dele', () => {
    const row = applyTmdb({ ...toRow(base), kind: 'other', categories: [1], genres: [3] }, details, catalog);
    expect(row).toMatchObject({ kind: 'series', categories: [1], genres: [3, 2], tmdbSuggested: { categories: [], genres: [2] } });
  });
  it('filme do TMDB vira Filme', () => {
    expect(applyTmdb(toRow(base), { ...details, tmdbKind: 'movie' }, catalog).kind).toBe('movie');
  });
  it('ignora ids que o catálogo não tem: o que não vira etiqueta não entra na linha', () => {
    const row = applyTmdb(toRow(base), { tmdbKind: 'tv', suggested: { categoryIds: [1, 99], genreIds: [98, 3] } }, catalog);
    expect(row).toMatchObject({ categories: [1], genres: [3], tmdbSuggested: { categories: [1], genres: [3] } });
  });
  it('formato que o dono mudou durante a espera fica como ele pôs', () => {
    const row = applyTmdb({ ...toRow(base), kind: 'other' }, details, catalog, 'series');
    expect(row.kind).toBe('other');
  });
});

describe('dropTmdb', () => {
  it('desmarcar tira só o que veio da sugestão e deixa o que o dono pôs', () => {
    const applied = applyTmdb({ ...toRow(base), genres: [3] }, { tmdbKind: 'tv', suggested: { categoryIds: [1], genreIds: [2, 3] } }, catalog);
    const dropped = dropTmdb(applied);
    expect(dropped).toMatchObject({ categories: [], genres: [3], tmdbSuggested: null, tmdbFailed: false });
  });
});

describe('idsOf e labelsOf', () => {
  const names = new Map([[1, 'Ação'], [2, 'Drama'], [3, 'Ação']]);
  it('labelsOf dá o rótulo de cada id e pula id desconhecido', () => {
    expect(labelsOf([2, 99, 1], names)).toEqual(['Drama', 'Ação']);
  });
  it('idsOf acha o id do rótulo e ignora rótulo desconhecido', () => {
    expect(idsOf(['Drama', 'Nada'], names)).toEqual([2]);
  });
  it('rótulos iguais: mantém os ids que a linha já tinha, sem trocar um pelo outro', () => {
    expect(idsOf(['Ação', 'Ação'], names, [3, 1])).toEqual([3, 1]);
    expect(idsOf(['Ação'], names, [3, 1])).toEqual([3]);
    expect(idsOf(['Ação', 'Ação'], names)).toEqual([1, 3]);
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

// linha de uma série que o acervo já tem (o TMDB casou); `titleId` do título escolhido é o mesmo de `existing`
const existingRow = (hasFile: boolean, over: Partial<Row> = {}): Row => ({
  ...toRow(base),
  mode: 'existing',
  titleId: 3,
  titleKind: 'series',
  existing: { titleId: 3, name: 'Noites de Cobre (SIMULADO)', kind: 'series', episodeHasFile: hasFile },
  ...over,
});

describe('toRow e o título que já existe', () => {
  it('leva existing e a temporada e o episódio sugeridos, que a validação compara depois da edição', () => {
    const row = toRow({ ...base, existing: { titleId: 3, name: 'X', kind: 'series', episodeHasFile: true } });
    expect(row).toMatchObject({ existing: { titleId: 3, episodeHasFile: true }, suggestedSeason: 2, suggestedEpisode: 3 });
    expect(toRow(base)).toMatchObject({ existing: null, suggestedSeason: 2, suggestedEpisode: 3 });
  });
});

describe('existingNotice e validateRow com episódio que já tem arquivo', () => {
  const AVISO = 'Esse episódio já tem arquivo; troque a original pelo editor.';
  it('episódio que já tem arquivo não passa na validação', () => {
    expect(validateRow(existingRow(true))).toBe(AVISO);
  });
  it('o aviso existe desde o carregamento da linha, antes de qualquer confirmação', () => {
    const row = matchExisting(toRow({ ...base, existing: { titleId: 3, name: 'Noites de Cobre (SIMULADO)', kind: 'series', episodeHasFile: true } }), [
      { id: 3, name: 'Noites de Cobre (SIMULADO)', kind: 'series', categories: [], genres: [] },
    ]);
    expect(existingNotice(row)).toBe(AVISO);
  });
  it('par positivo: sem existing.episodeHasFile não há aviso nem erro', () => {
    expect(existingNotice(existingRow(false))).toBeNull();
    expect(validateRow(existingRow(false))).toBeNull();
    expect(existingNotice({ ...existingRow(true), existing: null })).toBeNull();
  });
  it('some quando o dono troca o episódio, a temporada ou o título, ou passa para título novo', () => {
    for (const over of [{ episode: '4' }, { season: '1' }, { titleId: 9 }, { mode: 'new' as const }]) {
      expect(existingNotice(existingRow(true, over))).toBeNull();
      expect(validateRow(existingRow(true, over))).toBeNull();
    }
  });
  it('episódio em branco ou com texto inválido segue os outros erros, não o aviso', () => {
    expect(validateRow(existingRow(true, { episode: 'a' }))).toMatch(/episódio/i);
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
  it('linha editada durante a espera do carregamento não perde a edição; a nova entra com o que foi buscado', () => {
    const [a, b] = fixtures.incoming;
    const edited = { ...toRow(a!), title: 'Editado' };
    const enriched = new Map([[b!.id, { ...toRow(b!), mode: 'existing' as const, titleId: 9 }]]);
    const merged = mergeRows([edited], [a!, b!], enriched);
    expect(merged[0]!.title).toBe('Editado');
    expect(merged[1]).toMatchObject({ id: b!.id, mode: 'existing', titleId: 9 });
  });
  it('tira as que sumiram do servidor', () => {
    const [a, b] = fixtures.incoming;
    expect(mergeRows([toRow(a!), toRow(b!)], [b!]).map((r) => r.id)).toEqual([b!.id]);
  });
});

describe('matchExisting', () => {
  const titles = [{ id: 3, name: 'Noites de Cobre (SIMULADO)', kind: 'series' as const, categories: [{ id: 7 }], genres: [{ id: 4 }, { id: 5 }] }];
  it('escolhe o título existente de mesmo nome, sem acento nem caixa', () => {
    const row = matchExisting({ ...toRow(base), title: 'noites de cóbre' }, titles);
    expect(row).toMatchObject({ mode: 'existing', titleId: 3, titleKind: 'series', titleCategories: [7], titleGenres: [4, 5] });
  });
  it('mantém título novo quando nada bate', () => {
    expect(matchExisting({ ...toRow(base), title: 'Outro' }, titles).mode).toBe('new');
  });
  it('casa pelo TMDB antes do nome', () => {
    // o nome da sugestão bate com o título 8, mas o TMDB aponta o 3
    const dois = [...titles, { id: 8, name: 'Outro Nome', kind: 'series' as const, categories: [], genres: [] }];
    const row = matchExisting({ ...toRow(base), title: 'Outro Nome', existing: { titleId: 3, name: titles[0]!.name, kind: 'series', episodeHasFile: false } }, dois);
    expect(row).toMatchObject({ mode: 'existing', titleId: 3, title: 'Noites de Cobre (SIMULADO)', titleCategories: [7], titleGenres: [4, 5] });
  });
  it('casa pelo TMDB mesmo com o título da sugestão vazio', () => {
    const row = matchExisting({ ...toRow(base), title: '', existing: { titleId: 3, name: titles[0]!.name, kind: 'series', episodeHasFile: false } }, titles);
    expect(row).toMatchObject({ mode: 'existing', titleId: 3 });
  });
  it('sem existing, ou com o título de existing fora da lista, vale o nome (como antes)', () => {
    expect(matchExisting({ ...toRow(base), title: 'noites de cóbre', existing: null }, titles).titleId).toBe(3);
    const outro = { titleId: 99, name: 'Sumiu', kind: 'series' as const, episodeHasFile: false };
    expect(matchExisting({ ...toRow(base), title: 'Outro', existing: outro }, titles).mode).toBe('new');
  });

  describe('casamento por nome só com o mesmo filme ou série', () => {
    const dune84 = { id: 20, name: 'Dune', kind: 'movie' as const, year: 1984, tmdbId: 841, categories: [], genres: [] };
    const filme = (over: Partial<Row> = {}): Row => ({ ...toRow(base), title: 'Dune', kind: 'movie', year: '2021', tmdb: null, existing: null, ...over });
    it('mesmo nome e ano diferente (filme) não casa', () => {
      expect(matchExisting(filme(), [{ ...dune84, tmdbId: undefined }]).mode).toBe('new');
    });
    it('mesmo nome, mesmo ano e título sem tmdbId casa', () => {
      expect(matchExisting(filme(), [{ ...dune84, year: 2021, tmdbId: null }])).toMatchObject({ mode: 'existing', titleId: 20 });
    });
    it('mesmo nome com tmdbId diferente não casa; o mesmo tmdbId casa', () => {
      const tmdb = { tmdbId: 438631, tmdbKind: 'movie' as const, name: 'Dune', year: 2021, posterPath: null };
      const t = { ...dune84, year: 2021, tmdbId: 841 };
      expect(matchExisting(filme({ tmdb }), [t]).mode).toBe('new');
      expect(matchExisting(filme({ tmdb }), [{ ...t, tmdbId: 438631 }]).mode).toBe('existing');
    });
    it('filme e série de mesmo nome não casam', () => {
      expect(matchExisting(filme({ year: '' }), [{ ...dune84, kind: 'series' as const, year: null, tmdbId: null }]).mode).toBe('new');
    });
    it('série de mesmo nome casa mesmo com ano diferente', () => {
      const serie = { id: 21, name: 'Dune', kind: 'series' as const, year: 2000, tmdbId: null, categories: [], genres: [] };
      expect(matchExisting(filme({ kind: 'series', year: '2003' }), [serie])).toMatchObject({ mode: 'existing', titleId: 21 });
    });
    it('o casamento por existing.titleId continua valendo, sem olhar ano nem formato', () => {
      const existing = { titleId: 20, name: 'Dune', kind: 'movie' as const, episodeHasFile: false };
      expect(matchExisting(filme({ existing, kind: 'series' }), [dune84])).toMatchObject({ mode: 'existing', titleId: 20 });
    });
  });
});

describe('rowState e destinationOf (resumo da triagem)', () => {
  it('pronto quando valida; para revisar com o porquê; erro e ocupado vêm do status', () => {
    const r = toRow(base);
    expect(rowState(r)).toEqual({ tone: 'ready', text: 'Pronto' });
    expect(rowState({ ...r, title: ' ' })).toEqual({ tone: 'review', text: 'Dê um nome ao título.' });
    expect(rowState({ ...r, mode: 'existing', titleId: null }).tone).toBe('review');
    expect(rowState({ ...r, status: 'error', message: 'Conflito' })).toEqual({ tone: 'error', text: 'Conflito' });
    expect(rowState({ ...r, status: 'busy' }).tone).toBe('busy');
  });
  it('o aviso de episódio com arquivo pede revisão', () => {
    const e = { titleId: 3, name: 'Noites de Cobre', kind: 'series' as const, episodeHasFile: true };
    const r = { ...toRow({ ...base, existing: e }), mode: 'existing' as const, titleId: 3, titleKind: 'series' as const };
    expect(rowState(r)).toEqual({ tone: 'review', text: 'Esse episódio já tem arquivo; troque a original pelo editor.' });
  });
  it('mostra o destino, a origem e "T2 E3" só em série', () => {
    const r = toRow(base); // Noites de Cobre, série, T2 E3
    expect(destinationOf(r)).toEqual({ name: 'Noites de Cobre', existing: false, kind: 'series', episode: 'T2 E3' });
    expect(destinationOf({ ...r, episode: '' }).episode).toBe('T2');
    expect(destinationOf({ ...r, kind: 'movie' }).episode).toBeNull();
    expect(destinationOf({ ...r, mode: 'existing', titleId: null }).name).toBe('');
    expect(destinationOf({ ...r, mode: 'existing', titleId: 3, titleKind: 'series' })).toMatchObject({ name: 'Noites de Cobre', existing: true });
  });
});

describe('tallyText (placar da Entrada)', () => {
  const ok = toRow(base);
  const bad = { ...toRow(base), title: '' };
  it('vazio sem linhas; singular e plural; só as partes que existem', () => {
    expect(tallyText([])).toBe('');
    expect(tallyText([ok])).toBe('1 arquivo esperando: pronto para confirmar.');
    expect(tallyText([bad])).toBe('1 arquivo esperando: pede revisão.');
    expect(tallyText([ok, ok])).toBe('2 arquivos esperando, todos prontos para confirmar.');
    expect(tallyText([ok, bad, bad])).toBe('3 arquivos esperando: 1 pronto, 2 para revisar.');
    expect(tallyText([bad, { ...ok, status: 'busy' }])).toBe('2 arquivos esperando: 1 para revisar.');
  });
});
