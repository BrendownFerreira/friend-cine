import type { Tag, Title } from '@friend-cine/shared';
import { describe, expect, it } from 'vitest';
import { applySuggestion, keywordField, listsBody, listsFrom, pendingKeywords, reconcile, tagChoices, type Lists } from './classification';

const title = {
  categories: [{ id: 1, slug: 'anime', name: 'Anime' }],
  genres: [{ id: 6, name: 'Fantasia', parentId: null }],
  tags: [{ id: 3, name: 'Distopia' }],
  collections: [{ id: 9, name: 'Cyberpunk', kind: 'franchise', role: 'prequel', position: 1 }],
} as unknown as Title;
const base = listsFrom(title);

describe('listsFrom', () => {
  it('guarda ids de categoria e gênero, tags e coleções com o papel', () => {
    expect(base).toEqual({
      categories: [1],
      genres: [6],
      tags: [{ id: 3, name: 'Distopia' }],
      collections: [{ id: 9, name: 'Cyberpunk', role: 'prequel' }],
    });
  });
});

describe('listsBody', () => {
  it('sem mudança, não manda lista nenhuma', () => {
    expect(listsBody(base, base)).toEqual({});
  });
  it('manda só a lista que mudou', () => {
    expect(listsBody({ ...base, categories: [1, 2] }, base)).toEqual({ categories: [1, 2] });
  });
  it('gênero vai pelo id ou pelo nome novo', () => {
    expect(listsBody({ ...base, genres: [6, { name: 'Cyberpunk' }] }, base)).toEqual({ genres: [6, { name: 'Cyberpunk' }] });
  });
  it('tag vai nas três formas: id, palavra-chave e nome', () => {
    const tags = [{ id: 3, name: 'Distopia' }, { tmdbKeywordId: 4565, name: 'dystopia' }, { name: 'Neon' }];
    expect(listsBody({ ...base, tags }, base)).toEqual({ tags: [{ id: 3 }, { tmdbKeywordId: 4565, name: 'dystopia' }, { name: 'Neon' }] });
  });
  it('coleção vai nas três formas e leva o papel quando já existe', () => {
    const collections = [
      { id: 9, name: 'Cyberpunk', role: 'sequel' as const },
      { tmdbId: 131635, name: 'Jogos Vorazes', posterPath: '/p.jpg', backdropPath: null },
      { name: 'Nova', kind: 'franchise' as const },
    ];
    expect(listsBody({ ...base, collections }, base)).toEqual({
      collections: [{ id: 9, role: 'sequel' }, { tmdbId: 131635, name: 'Jogos Vorazes', posterPath: '/p.jpg', backdropPath: null }, { name: 'Nova', kind: 'franchise' }],
    });
  });
});

describe('applySuggestion', () => {
  it('soma o que o TMDB sugere sem repetir nem tirar o que já está', () => {
    const f: Lists = { ...base, categories: [1], genres: [6] };
    const out = applySuggestion(f, { suggested: { categoryIds: [1, 2], genreIds: [6, 7] } });
    expect(out.categories).toEqual([1, 2]);
    expect(out.genres).toEqual([6, 7]);
  });
  it('gênero novo digitado pelo dono continua', () => {
    const out = applySuggestion({ ...base, genres: [{ name: 'X' }] }, { suggested: { categoryIds: [], genreIds: [7] } });
    expect(out.genres).toEqual([{ name: 'X' }, 7]);
  });
});

const kw = (tmdbId: number, name: string, tagId: number | null = null, tagName: string | null = null) => ({ tmdbId, name, tagId, tagName });

describe('palavras-chave do TMDB', () => {
  it('com tag ligada, entra a tag existente pelo id', () => {
    expect(keywordField(kw(4565, 'dystopia', 3, 'Distopia'))).toEqual({ id: 3, name: 'Distopia' });
  });
  it('sem tag ligada, entra com o id da palavra-chave e o nome em inglês', () => {
    expect(keywordField(kw(1234, 'survival game'))).toEqual({ tmdbKeywordId: 1234, name: 'survival game' });
  });
  it('some da lista a que já virou tag do título, por id, por palavra-chave ou por nome', () => {
    const list = [kw(4565, 'dystopia', 3, 'Distopia'), kw(9748, 'revenge', 4, 'Vingança'), kw(1234, 'survival game'), kw(77, 'neon')];
    const tags = [{ id: 3, name: 'Distopia' }, { tmdbKeywordId: 1234, name: 'survival game' }, { name: 'Neon' }];
    expect(pendingKeywords(list, tags).map((k) => k.tmdbId)).toEqual([9748]);
  });
  it('não repete a mesma palavra-chave', () => {
    expect(pendingKeywords([kw(1, 'a'), kw(1, 'a')], []).length).toBe(1);
  });
});

const tag = (id: number, name: string, count: number) => ({ id, name, names: { 'pt-BR': name }, tmdbKeywordIds: [], count }) as Tag;

describe('tagChoices', () => {
  it('esconde as sem título, menos as que casam com palavra-chave do título', () => {
    const all = [tag(1, 'Família', 2), tag(2, 'Vingança', 0), tag(3, 'Distopia', 0)];
    const out = tagChoices(all, [kw(4565, 'dystopia', 3, 'Distopia')]);
    expect(out.map((t) => t.id)).toEqual([1, 3]);
  });
});

describe('reconcile', () => {
  it('mantém o item que já estava e cria só o que é novo', () => {
    const cur = [{ id: 1, n: 'a' }, { id: 2, n: 'b' }];
    const out = reconcile(['b', 'c'], cur, (x) => x.n, (n) => ({ id: 0, n }));
    expect(out).toEqual([{ id: 2, n: 'b' }, { id: 0, n: 'c' }]);
  });
});
