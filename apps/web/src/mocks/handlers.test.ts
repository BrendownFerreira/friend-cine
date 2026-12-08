// @vitest-environment jsdom
import { routes } from '@friend-cine/shared';
import { setupServer } from 'msw/node';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { fixtures } from './fixtures';
import { handlers } from './handlers';
import { mockRoomPasswords } from './room-passwords';
import { mockRoomStart } from './room-start';

const server = setupServer(...handlers);
beforeAll(() => server.listen({ onUnhandledFrame: 'error' }));
afterAll(() => server.close());

type Name = keyof typeof routes;
// chama a rota como o app faz e valida a resposta com o schema de resposta do shared
async function call(name: Name, o: { params?: Record<string, string | number>; query?: Record<string, string | number | boolean>; body?: unknown } = {}) {
  const route = routes[name];
  const path = route.path.replace(/:(\w+)/g, (_, k: string) => String(o.params?.[k]));
  const qs = o.query ? `?${new URLSearchParams(Object.entries(o.query).map(([k, v]) => [k, String(v)]))}` : '';
  const res = await fetch(new URL(`${path}${qs}`, location.href), {
    method: route.method,
    headers: { 'content-type': 'application/json' },
    body: o.body === undefined ? undefined : JSON.stringify(o.body),
  });
  const json: unknown = await res.json();
  if (!res.ok) return { status: res.status, data: json as { error: { message: string } } };
  return { status: res.status, data: (route.response as { parse: (v: unknown) => unknown }).parse(json) as never };
}
const ok = async (name: Name, o?: Parameters<typeof call>[1]) => {
  const r = await call(name, o);
  expect(r.status, `${name} ${JSON.stringify(r.data)}`).toBe(200);
  return r.data as never as Record<string, unknown> & { items: Record<string, unknown>[] };
};

describe('legendas soltas simuladas', () => {
  it('lista, liga mantendo a solta, apaga e responde 404 para o que não existe', async () => {
    const before = (await ok('getLooseSubtitles')).items;
    expect(before.length).toBeGreaterThanOrEqual(2);
    const id = before[0]!.id as number;
    const track = (await ok('attachLooseSubtitle', { params: { id: 2 }, body: { looseId: id, language: 'pt-BR', label: 'Minha' } })) as never as { streamIndex: number | null; state: string; label: string };
    expect(track).toMatchObject({ streamIndex: null, state: 'ready', label: 'Minha' });
    expect((await ok('getLooseSubtitles')).items).toHaveLength(before.length);
    // a faixa ligada aparece no editor (getPlayable), com o idioma e o rótulo escolhidos
    const shown = ((await ok('getPlayable', { params: { id: 2 } })) as never as { subtitleTracks: { id: number; language: string; label: string | null; streamIndex: number | null }[] }).subtitleTracks;
    expect(shown.find((t) => (t as { id: number }).id === (track as never as { id: number }).id)).toMatchObject({ language: 'pt-BR', label: 'Minha', streamIndex: null });
    expect((await call('attachLooseSubtitle', { params: { id: 99999 }, body: { looseId: id, language: 'en', label: null } })).status).toBe(404);
    expect((await call('attachLooseSubtitle', { params: { id: 2 }, body: { looseId: 99999, language: 'en', label: null } })).status).toBe(404);
    await ok('deleteLooseSubtitle', { params: { id } });
    expect((await ok('getLooseSubtitles')).items).toHaveLength(before.length - 1);
    expect((await call('deleteLooseSubtitle', { params: { id } })).status).toBe(404);
  });
});

describe('classificar vídeo de torrent no simulado', () => {
  const classify = async (id: number, subtitleFileIds: number[]) => {
    const body = { newTitle: { kind: 'series', name: 'Série do torrent', year: null, categories: [], genres: [] }, seasonNumber: 1, episodeNumber: 5, subtitleFileIds };
    const playable = (await ok('classifyIncoming', { params: { id }, body })) as never as { id: number };
    const p = (await ok('getPlayable', { params: { id: playable.id } })) as never as { subtitleTracks: { language: string; streamIndex: number | null }[] };
    return p.subtitleTracks.filter((t) => t.streamIndex === null).map((t) => t.language); // só as ligadas, não as do arquivo
  };
  it('liga uma faixa por id marcado, e só as marcadas', async () => {
    expect(await classify(6, [901, 902])).toEqual(['pt-BR', 'en']);
  });
  it('lista vazia não liga nenhuma', async () => {
    fixtures.incoming.push({ ...structuredClone(fixtures.incoming[0]!), id: 77, torrent: { id: 90, name: 'Pacote', subtitles: [{ fileId: 907, name: 'a.srt', language: 'pt-BR', size: 1, paired: true, usedIn: null }] } });
    expect(await classify(77, [])).toEqual([]);
  });
  it('marcar só uma liga só ela', async () => {
    fixtures.incoming.push({ ...structuredClone(fixtures.incoming[0]!), id: 78, torrent: { id: 90, name: 'Pacote', subtitles: [{ fileId: 905, name: 'a.srt', language: 'es', size: 1, paired: false, usedIn: null }, { fileId: 906, name: 'b.srt', language: 'fr', size: 1, paired: false, usedIn: null }] } });
    expect(await classify(78, [906])).toEqual(['fr']);
  });
});

describe('handlers simulados', () => {
  it('rotas de leitura respondem no formato do contrato', async () => {
    await ok('health');
    await ok('metrics');
    await ok('listTitles');
    await ok('getTitle', { params: { id: 1 } });
    await ok('listSeasons', { params: { id: 3 } });
    await ok('listEpisodes', { params: { id: 1 } });
    await ok('listIncoming');
    await ok('getPlayable', { params: { id: 1 } });
    await ok('listJobs');
    await ok('listActivity');
    await ok('listRooms');
    await ok('getRoom', { params: { id: 'sala-sexta' } });
    await ok('tmdbSearch', { query: { q: 'nave' } });
    await ok('listCategories');
    await ok('listGenres');
    await ok('listTags');
    await ok('listCollections');
    await ok('listCollections', { query: { root: '1', kind: 'franchise' } });
    await ok('getCollection', { params: { id: 1 } });
    await ok('getSimilar', { params: { id: 1 } });
  });

  it('listar temporadas traz quantos episódios têm arquivo, contados na hora', async () => {
    const counts = async (id: number) => (await ok('listSeasons', { params: { id } })).items.map((s) => [s.number, s.episodesWithFile]);
    expect(await counts(3)).toEqual([[1, 4], [2, 2]]); // a T2 tem um episódio sem arquivo
    expect(await counts(6)).toEqual([[1, 3]]);
    // arquivo classificado num episódio novo de uma temporada nova passa a contar
    const nova = (await ok('classifyIncoming', { params: { id: 1 }, body: { titleId: 3, seasonNumber: 7, episodeNumber: 1 } })) as never as { id: number };
    expect(nova.id).toBeGreaterThan(0);
    expect(await counts(3)).toEqual([[1, 4], [2, 2], [7, 1]]);
  });

  it('editar o título grava as tags com id, achando a existente pelo nome', async () => {
    const t = (await ok('updateTitle', { params: { id: 1 }, body: { tags: [{ name: 'Distopia' }, { name: 'memória' }] } })) as never as { tags: { id: number; name: string }[] };
    expect(t.tags.map((x) => x.name)).toEqual(['Distopia', 'Memória']);
    const again = (await ok('updateTitle', { params: { id: 4 }, body: { tags: [{ id: t.tags[0]!.id }] } })) as never as typeof t;
    expect(again.tags).toEqual([t.tags[0]]);
  });

  it('editar o título com a categoria anime devolve a categoria com slug', async () => {
    const cats = await ok('listCategories');
    const anime = cats.items.find((c) => c.slug === 'anime') as { id: number };
    const t = (await ok('updateTitle', { params: { id: 2 }, body: { categories: [anime.id] } })) as never as { categories: { slug: string }[] };
    expect(t.categories[0]!.slug).toBe('anime');
    const kaze = (await ok('getTitle', { params: { id: 5 } })) as never as { kind: string; categories: { slug: string }[] };
    expect(kaze.kind).toBe('series');
    expect(kaze.categories.map((c) => c.slug)).toEqual(['anime']);
  });

  it('sincronizar pelo TMDB: 404 sem título, 409 sem série do TMDB (filme ou série sem tmdbId)', async () => {
    expect((await call('syncTitleTmdb', { params: { id: 99999 } })).status).toBe(404);
    const filme = await call('syncTitleTmdb', { params: { id: 1 } });
    expect(filme.status).toBe(409);
    expect((filme.data as { error: { message: string } }).error.message).toBe('Este título não tem série do TMDB');
    expect((await call('syncTitleTmdb', { params: { id: 6 } })).status).toBe(409); // série das fixtures, sem tmdbId (a 5 tem, para a Entrada)
  });

  it('sincronizar pelo TMDB devolve as quatro contagens, coerentes com os episódios da série das fixtures', async () => {
    const eps = async (titleId: number) =>
      (await Promise.all((await ok('listSeasons', { params: { id: titleId } })).items.map((s) => ok('listEpisodes', { params: { id: s.id as number } })))).flatMap((r) => r.items);
    const antes = await eps(5);
    const r = await ok('syncTitleTmdb', { params: { id: 5 } });
    expect(Object.keys(r).sort()).toEqual(['episodesCreated', 'episodesUpdated', 'seasonsCreated', 'seasonsUpdated']);
    // o dublê não inventa episódio: atualiza os que existem (todos, inclusive os sem arquivo) e não cria nem recria nada
    expect(r).toEqual({ seasonsCreated: 0, seasonsUpdated: 1, episodesCreated: 0, episodesUpdated: antes.length });
    expect(antes.filter((e) => e.playableId === null).length).toBeGreaterThanOrEqual(2);
    expect((await eps(5)).map((e) => e.id)).toEqual(antes.map((e) => e.id));
  });

  it('gêneros: nome novo cria, filtro pelo pai traz os filhos', async () => {
    const genres = (await ok('listGenres')).items as { id: number; name: string; parentId: number | null; categoryId: number | null }[];
    const fantasia = genres.find((g) => g.name === 'Fantasia')!;
    const isekai = genres.find((g) => g.name === 'Isekai')!;
    expect(isekai.parentId).toBe(fantasia.id);
    expect(isekai.categoryId).not.toBeNull();
    const t = (await ok('updateTitle', { params: { id: 11 }, body: { genres: [isekai.id, { name: 'Mecha' }] } })) as never as { genres: { name: string }[] };
    expect(t.genres.map((g) => g.name)).toEqual(['Isekai', 'Mecha']);
    const byParent = await ok('listTitles', { query: { genre: fantasia.id } });
    expect(byParent.items.map((x) => x.id)).toContain(11);
  });

  it('categorias, gêneros e tags: criar, renomear, nome repetido e apagar', async () => {
    const cat = await ok('createCategory', { body: { names: { 'pt-BR': 'Infantil', en: 'Kids' } } });
    expect(cat).toMatchObject({ slug: 'infantil', name: 'Infantil', count: 0 });
    expect((await call('createCategory', { body: { names: { 'pt-BR': 'infantil' } } })).status).toBe(409);
    expect(await ok('updateCategory', { params: { id: cat.id as number }, body: { position: 0 } })).toMatchObject({ position: 0 });
    const g = await ok('createGenre', { body: { names: { 'pt-BR': 'Desenho' }, categoryId: cat.id } });
    expect(await ok('updateGenre', { params: { id: g.id as number }, body: { categoryId: null } })).toMatchObject({ categoryId: null });
    await ok('deleteCategory', { params: { id: cat.id as number } });
    await ok('deleteGenre', { params: { id: g.id as number } });
    const tags = (await ok('listTags')).items as { id: number; name: string }[];
    const tag = tags.find((x) => x.name === 'Verão')!;
    expect(await ok('updateTag', { params: { id: tag.id }, body: { names: { 'pt-BR': 'Verão', en: 'Summer' } } })).toMatchObject({ names: { en: 'Summer' } });
    await ok('deleteTag', { params: { id: tag.id } });
    expect((await ok('getTitle', { params: { id: 8 } })).tags).toEqual([]);
    const acts = await ok('listActivity', { query: { entity: 'tag' } });
    expect(acts.items.map((a) => a.action)).toEqual(['delete', 'update']);
  });

  it('gênero: mover para dentro de si ou de um descendente é 409; para outro pai ou para a raiz vale', async () => {
    const genres = (await ok('listGenres')).items as { id: number; name: string; parentId: number | null }[];
    const fantasia = genres.find((g) => g.name === 'Fantasia')!;
    const isekai = genres.find((g) => g.name === 'Isekai')!;
    const drama = genres.find((g) => g.name === 'Drama')!;
    expect((await call('updateGenre', { params: { id: fantasia.id }, body: { parentId: isekai.id } })).status).toBe(409);
    expect((await call('updateGenre', { params: { id: fantasia.id }, body: { parentId: fantasia.id } })).status).toBe(409);
    expect(await ok('updateGenre', { params: { id: isekai.id }, body: { parentId: drama.id } })).toMatchObject({ parentId: drama.id });
    expect(await ok('updateGenre', { params: { id: isekai.id }, body: { parentId: null } })).toMatchObject({ parentId: null });
  });

  it('renomear a tag troca o nome em listTags e no título', async () => {
    const tag = ((await ok('listTags')).items as { id: number; name: string; count: number }[]).find((t) => t.name === 'Espaço')!;
    await ok('updateTag', { params: { id: tag.id }, body: { names: { 'pt-BR': 'Cosmos', en: 'Space' } } });
    const after = (await ok('listTags')).items as { id: number; name: string; names: Record<string, string> }[];
    expect(after.find((t) => t.id === tag.id)).toMatchObject({ name: 'Cosmos', names: { en: 'Space' } });
    expect(after.some((t) => t.name === 'Espaço')).toBe(false);
    expect((await ok('getTitle', { params: { id: 2 } })).tags).toContainEqual({ id: tag.id, name: 'Cosmos' });
  });

  it('detalhes do TMDB trazem coleção e palavras-chave, e editar aplica as coleções', async () => {
    const d = await ok('tmdbDetails', { params: { kind: 'movie', id: 9001 } });
    expect(d.collection).toMatchObject({ tmdbId: 131635 });
    expect((d.keywords as { tagName: string | null }[]).length).toBeGreaterThan(1);
    expect(d.suggested).toMatchObject({ categoryIds: expect.any(Array), genreIds: expect.any(Array) });
    const body = { collections: [{ tmdbId: 131635, name: 'Jogos Vorazes', posterPath: null, backdropPath: null }] };
    const t = (await ok('updateTitle', { params: { id: 3 }, body })) as never as { collections: { id: number; name: string }[] };
    expect(t.collections.map((c) => c.name)).toEqual(['Jogos Vorazes']);
    const again = (await ok('updateTitle', { params: { id: 3 }, body: { collections: [{ id: t.collections[0]!.id }] } })) as never as typeof t;
    expect(again.collections).toEqual(t.collections);
  });

  it('legenda enviada: aparece no playable, só ela se apaga; refazer miniaturas enfileira dois jobs', async () => {
    const sent = (await ok('addSubtitle', { params: { id: 2 }, body: { filename: 'a.srt', language: 'pt-br', label: null, content: '1' } })) as never as { id: number; streamIndex: number | null };
    expect(sent.streamIndex).toBeNull();
    const p = (await ok('getPlayable', { params: { id: 2 } })) as never as { subtitleTracks: { id: number }[] };
    expect(p.subtitleTracks.some((t) => t.id === sent.id)).toBe(true);
    await ok('deleteSubtitleTrack', { params: { id: sent.id } });
    const embedded = p.subtitleTracks.find((t) => t.id !== sent.id)!;
    expect((await call('deleteSubtitleTrack', { params: { id: embedded.id } })).status).toBe(409);
    expect((await call('addSubtitle', { params: { id: 99999 }, body: { filename: 'a.srt', language: 'en', label: null, content: '1' } })).status).toBe(404);
    const jobs = (await call('refreshThumbnails', { params: { id: 2 } })).data as never as { kind: string; state: string }[];
    expect(jobs.map((j) => [j.kind, j.state])).toEqual([['thumbnails', 'queued'], ['preview', 'queued']]);
  });

  it('todo playable tem as cinco posições de versão', async () => {
    const p = (await ok('getPlayable', { params: { id: 2 } })) as never as { versions: { slot: string; state: string }[] };
    expect(p.versions.map((v) => v.slot)).toEqual(['original', '2160p', '1080p', '720p', '360p']);
  });

  it('mensagem de não encontrado concorda em gênero', async () => {
    const r = await call('getRoom', { params: { id: 'nao-existe' } });
    expect(r.status).toBe(404);
    expect((r.data as { error: { message: string } }).error.message).toBe('Sala não encontrada');
  });

  it('mutações principais seguem válidas, e atividade guarda cópia', async () => {
    await ok('updateTitle', { params: { id: 1 }, body: { year: 2001 } });
    const act = await ok('listActivity', { query: { entity: 'title', entityId: 1 } });
    const first = act.items[0] as { before: { year: number }; after: { year: number } };
    expect(first.before.year).toBe(2019);
    expect(first.after.year).toBe(2001);
    await ok('updateTitle', { params: { id: 1 }, body: { year: 2002 } });
    const again = await ok('listActivity', { query: { entity: 'title', entityId: 1 } });
    expect((again.items[1] as { after: { year: number } }).after.year).toBe(2001); // não virou 2002

    await ok('createRoom', { body: { name: 'Teste', playableId: 1 } });
    await ok('retryJob', { params: { id: 6 } });
    await ok('cancelJob', { params: { id: 3 } });
    await ok('activateVersion', { params: { id: 1, slot: '2160p' } });
    await ok('deactivateVersion', { params: { id: 1, slot: '2160p' } });
  });

  it('createRoom com senha no simulado', async () => {
    const room = await ok('createRoom', { body: { name: 'Trancada', playableId: 1, password: '555555' } });
    expect(room.hasPassword).toBe(true);
    expect(room).not.toHaveProperty('password');
    const id = room.id as string;
    expect(mockRoomPasswords.get(id)).toBe('555555');
    const listed = await ok('listRooms');
    expect(JSON.stringify(listed)).not.toContain('"password"');
    expect(JSON.stringify(await ok('listActivity'))).not.toContain('"password"');
    await ok('closeRoom', { params: { id } });
    expect(mockRoomPasswords.has(id)).toBe(false);
    const open = await ok('createRoom', { body: { name: 'Aberta', playableId: 1 } });
    expect(open.hasPassword).toBe(false);
    expect(mockRoomPasswords.has(open.id as string)).toBe(false);
  });

  it('createRoom com startAt guarda a posição inicial; sem startAt não guarda; fechar a sala a apaga', async () => {
    const at = await ok('createRoom', { body: { name: 'Do meio', playableId: 1, startAt: 90 } });
    expect(mockRoomStart.get(at.id as string)).toBe(90);
    expect(JSON.stringify(await ok('listActivity'))).not.toContain('startAt');
    const zero = await ok('createRoom', { body: { name: 'Do começo', playableId: 1 } });
    expect(mockRoomStart.has(zero.id as string)).toBe(false);
    const past = await ok('createRoom', { body: { name: 'Além do fim', playableId: 1, startAt: 9999 } });
    expect(mockRoomStart.get(past.id as string)).toBe(120); // a duração do vídeo simulado
    await ok('closeRoom', { params: { id: at.id as string } });
    expect(mockRoomStart.has(at.id as string)).toBe(false);
  });

  it('apagar o vídeo 1 tira o playable do detalhe do título', async () => {
    const locked = await ok('createRoom', { body: { name: 'Some junto', playableId: 1, password: '999999' } });
    await ok('deletePlayable', { params: { id: 1 }, query: { deleteOriginals: false } });
    expect(mockRoomPasswords.has(locked.id as string)).toBe(false); // a senha sai junto com a sala
    expect((await call('getPlayable', { params: { id: 1 } })).status).toBe(404);
    const t = (await ok('getTitle', { params: { id: 1 } })) as never as { playables: { id: number }[] };
    expect(t.playables.find((p) => p.id === 1)).toBeUndefined();
  });

  it('apagar o título 2 e criar outro não quebra', async () => {
    await ok('deleteTitle', { params: { id: 2 }, query: { deleteOriginals: false } });
    expect((await call('getTitle', { params: { id: 2 } })).status).toBe(404);
    const created = await call('createTitle', { body: { kind: 'movie', name: 'Novo' } });
    expect(created.status).toBe(200);
    const id = (created.data as unknown as { id: number }).id;
    await ok('getTitle', { params: { id } });
  });

  it('coleções: criar, reordenar, nome repetido e apagar', async () => {
    const c = (await ok('createCollection', { body: { names: { 'pt-BR': 'Trilogia teste' } } })) as never as { id: number; kind: string };
    expect(c.kind).toBe('franchise');
    expect((await call('createCollection', { body: { names: { 'pt-BR': 'trilogia TESTE' } } })).status).toBe(409);
    type Detail = { items: { type: string; role: string; title?: { id: number } }[] };
    const base = (await ok('getCollection', { params: { id: 1 } })) as never as Detail;
    const items = base.items.map((i) => ({ titleId: i.title!.id, role: 'sequel' })).reverse();
    await ok('updateCollection', { params: { id: 1 }, body: { items } });
    const after = (await ok('getCollection', { params: { id: 1 } })) as never as Detail;
    expect(after.items.map((i) => i.title!.id)).toEqual(items.map((i) => i.titleId));
    expect(after.items.every((i) => i.role === 'sequel')).toBe(true);
    expect((await call('updateCollection', { params: { id: 1 }, body: { items: [{ titleId: 999 }] } })).status).toBe(404);
    await ok('deleteCollection', { params: { id: c.id } });
    expect((await call('getCollection', { params: { id: c.id } })).status).toBe(404);
  });

  it('coleções aninhadas: filha com papel, pais, raízes, ciclo recusado e trilha no título', async () => {
    const universo = (await ok('createCollection', { body: { names: { 'pt-BR': 'Universo teste' }, kind: 'universe' } })) as never as { id: number };
    await ok('updateCollection', { params: { id: universo.id }, body: { items: [{ collectionId: 1, role: 'spinoff' }] } });
    const d = (await ok('getCollection', { params: { id: universo.id } })) as never as { items: { type: string; role: string; collection?: { id: number } }[] };
    expect(d.items).toMatchObject([{ type: 'collection', role: 'spinoff', collection: { id: 1 } }]);
    const filha = (await ok('getCollection', { params: { id: 1 } })) as never as { parents: { id: number }[] };
    expect(filha.parents.map((p) => p.id)).toEqual([universo.id]);
    const roots = (await ok('listCollections', { query: { root: '1' } })).items.map((c) => c.id);
    expect(roots).toContain(universo.id);
    expect(roots).not.toContain(1);
    expect((await call('updateCollection', { params: { id: 1 }, body: { items: [{ collectionId: universo.id }] } })).status).toBe(409);
    expect((await call('updateCollection', { params: { id: 1 }, body: { items: [{ collectionId: 1 }] } })).status).toBe(409);
    const t = (await ok('getTitle', { params: { id: 11 } })) as never as { collectionPaths: { id: number }[][] };
    expect(t.collectionPaths.map((p) => p.map((x) => x.id))).toEqual([[universo.id, 1]]);
    const all = await ok('listTitles', { query: { collection: universo.id } });
    expect(all.items.map((x) => x.id)).toContain(11);
  });

  it('coleções aninhadas: pôr o avô dentro da neta fecha ciclo e dá 409 com a mensagem', async () => {
    const make = async (name: string) => ((await ok('createCollection', { body: { names: { 'pt-BR': name } } })) as never as { id: number }).id;
    const [avo, mae, neta] = [await make('Avô ciclo'), await make('Mãe ciclo'), await make('Neta ciclo')];
    await ok('updateCollection', { params: { id: avo }, body: { items: [{ collectionId: mae }] } });
    await ok('updateCollection', { params: { id: mae }, body: { items: [{ collectionId: neta }] } });
    const r = await call('updateCollection', { params: { id: neta }, body: { items: [{ titleId: 1 }, { collectionId: avo, role: 'related' }] } });
    expect(r.status).toBe(409);
    expect((r.data as { error: { message: string } }).error.message).toBe('Uma coleção não pode ficar dentro dela mesma');
    // a recusa não grava nada pela metade: o título 1 não entrou na neta
    expect(((await ok('getCollection', { params: { id: neta } })) as never as { items: unknown[] }).items).toEqual([]);
  });

  it('criar título com categoria inexistente dá 404 e não grava nada pela metade', async () => {
    const genresBefore = (await ok('listGenres')).items.length;
    const r = await call('createTitle', { body: { kind: 'movie', name: 'Pela metade', genres: [{ name: 'Gênero novo' }], categories: [999] } });
    expect(r.status).toBe(404);
    expect((await ok('listTitles', { query: { q: 'Pela metade' } })).items).toEqual([]);
    expect((await ok('listGenres')).items.length).toBe(genresBefore);
    const bad = await call('updateTitle', { params: { id: 1 }, body: { genres: [{ name: 'Outro novo' }], tags: [{ id: 999 }] } });
    expect(bad.status).toBe(404);
    expect((await ok('listGenres')).items.length).toBe(genresBefore);
  });

  it('editar o título cria coleção pelo nome com a imagem do título', async () => {
    const t = (await ok('updateTitle', { params: { id: 6 }, body: { collections: [{ name: 'Plantão', kind: 'saga' }] } })) as never as { collections: { id: number; kind: string; role: string }[] };
    expect(t.collections).toMatchObject([{ kind: 'saga', role: 'main' }]);
    const c = (await ok('getCollection', { params: { id: t.collections[0]!.id } })) as never as { posterUrl: string | null };
    expect(c.posterUrl).toContain('poster-06');
  });

  it('editar o título cria a coleção Cyberpunk como franquia e a lista passa a trazê-la', async () => {
    const t = (await ok('updateTitle', { params: { id: 6 }, body: { collections: [{ name: 'Cyberpunk' }] } })) as never as { collections: { name: string; kind: string }[] };
    expect(t.collections).toMatchObject([{ name: 'Cyberpunk', kind: 'franchise' }]);
    expect((await ok('listCollections')).items.map((c) => c.name)).toContain('Cyberpunk');
  });

  it('editar o título com palavra-chave do TMDB devolve a tag', async () => {
    const t = (await ok('updateTitle', { params: { id: 6 }, body: { tags: [{ tmdbKeywordId: 4565, name: 'dystopia' }] } })) as never as { tags: { name: string }[] };
    expect(t.tags.map((x) => x.name)).toEqual(['Distopia']);
  });

  it('alinhado com a API: textos dos erros, ordem das coleções, nome em qualquer idioma e contagem com as filhas', async () => {
    const fantasia = ((await ok('listGenres')).items as { id: number; name: string }[]).find((g) => g.name === 'Fantasia')!;
    const ciclo = await call('updateGenre', { params: { id: fantasia.id }, body: { parentId: fantasia.id } });
    expect(ciclo.data.error.message).toBe('Um gênero não pode ficar dentro dele mesmo');
    // coleção 2: a filha 3 (títulos 4 e 7) e o título 1; o título 5 é de fora
    const fora = await call('updateCollection', { params: { id: 2 }, body: { posterFromTitleId: 5 } });
    expect(fora.status).toBe(400);
    expect(fora.data.error.message).toBe('A imagem tem de vir de um título da coleção ou de uma coleção de dentro dela');
    expect((await ok('updateCollection', { params: { id: 2 }, body: { backdropFromTitleId: 7 } })).backdropUrl).toContain('backdrop');
    const repetido = await call('updateCollection', { params: { id: 2 }, body: { items: [{ titleId: 1 }, { titleId: 1 }] } });
    expect(repetido.status).toBe(400);
    expect(repetido.data.error.message).toBe('Item repetido na lista');
    expect((await ok('getCollection', { params: { id: 2 } })).count).toBe(3);
    const nomes = (await ok('listCollections', { query: { pageSize: 100 } })).items.map((c) => c.name as string);
    const fold = (s: string) => s.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase();
    expect(nomes).toEqual([...nomes].sort((a, b) => fold(a).localeCompare(fold(b))));
    // nome en acha o gênero e a tag existentes em vez de criar outros
    const t = (await ok('updateTitle', { params: { id: 6 }, body: { genres: [{ name: 'science fiction' }], tags: [{ name: 'Revenge' }] } })) as never as { genres: { name: string }[]; tags: { name: string }[] };
    expect(t.genres.map((x) => x.name)).toEqual(['Ficção científica']);
    expect(t.tags.map((x) => x.name)).toEqual(['Vingança']);
  });

  it('buscar coleções no TMDB traz títulos na primeira vez e nada na segunda', async () => {
    const first = (await ok('fillCollectionsFromTmdb')) as never as { added: number };
    expect(first.added).toBeGreaterThan(0);
    expect(((await ok('fillCollectionsFromTmdb')) as never as { added: number }).added).toBe(0);
  });

  type Rated = { ageRating: string | null; ageRatingSource: string | null; voteCount: number | null };
  const rated = (r: unknown) => r as Rated;

  it('classificação: a escolha à mão grava manual, null volta à automática, e sem o campo nada muda', async () => {
    expect(rated(await ok('updateTitle', { params: { id: 11 }, body: { ageRating: '18' } }))).toMatchObject({ ageRating: '18', ageRatingSource: 'manual' });
    expect(rated(await ok('updateTitle', { params: { id: 11 }, body: { year: 2019 } }))).toMatchObject({ ageRating: '18', ageRatingSource: 'manual' });
    expect(rated(await ok('updateTitle', { params: { id: 11 }, body: { ageRating: null } }))).toMatchObject({ ageRating: '12', ageRatingSource: 'us' });
    // sem TMDB, limpar a manual deixa sem classificação
    expect(rated(await ok('updateTitle', { params: { id: 6 }, body: { ageRating: null } }))).toMatchObject({ ageRating: null, ageRatingSource: null });
    // a lista e o detalhe trazem a mesma faixa
    expect((await ok('getTitle', { params: { id: 11 } })).ageRating).toBe('12');
  });

  it('desvincular do TMDB zera os dados automáticos e esvazia créditos e empresas; a faixa manual fica', async () => {
    const t = (await ok('updateTitle', { params: { id: 10 }, body: { tmdbId: null, tmdbKind: null } })) as never as Record<string, unknown>;
    expect(t).toMatchObject({ tmdbId: null, ageRating: null, ageRatingSource: null, voteAverage: null, voteCount: null, tagline: null, status: null, releaseDate: null, countries: [], trailerKey: null, logoUrl: null });
    const d = (await ok('getTitle', { params: { id: 10 } })) as never as { credits: { cast: unknown[] }; companies: { studios: unknown[] } };
    expect(d.credits.cast).toEqual([]);
    expect(d.companies.studios).toEqual([]);
    await ok('updateTitle', { params: { id: 9 }, body: { ageRating: '16' } });
    expect(rated(await ok('updateTitle', { params: { id: 9 }, body: { tmdbId: null, tmdbKind: null } }))).toMatchObject({ ageRating: '16', ageRatingSource: 'manual', voteCount: null });
  });

  it('atualizar pelo TMDB: preserva a manual, 409 sem vínculo, erro do TMDB no título 7', async () => {
    await ok('updateTitle', { params: { id: 8 }, body: { ageRating: '16' } });
    const before = rated(await ok('getTitle', { params: { id: 8 } }));
    const after = rated(await ok('refreshTitleTmdb', { params: { id: 8 } }));
    expect(after).toMatchObject({ ageRating: '16', ageRatingSource: 'manual', voteCount: before.voteCount! + 1 });
    expect((await call('refreshTitleTmdb', { params: { id: 12 } })).status).toBe(409);
    expect((await call('refreshTitleTmdb', { params: { id: 7 } })).status).toBe(503);
    expect((await call('refreshTitleTmdb', { params: { id: 99999 } })).status).toBe(404);
  });

  it('trailer e logo: o destaque tem os dois, o logo é um SVG com o nome e o título sem logo dá null', async () => {
    const t = await ok('getTitle', { params: { id: 11 } });
    expect(t).toMatchObject({ trailerKey: 'SimHoshi-11', logoUrl: '/images/logo-11.svg' });
    const res = await fetch(new URL(t.logoUrl as string, location.href));
    expect(res.headers.get('content-type')).toBe('image/svg+xml');
    expect(await res.text()).toContain('>HOSHI NO KAKERA<');
    expect((await fetch(new URL('/images/logo-99999.svg', location.href))).status).toBe(404);
    expect(await ok('getTitle', { params: { id: 4 } })).toMatchObject({ trailerKey: null, logoUrl: null });
  });

  it('detalhes do TMDB trazem classificação, nota, frase, situação, estreia e países', async () => {
    const d = await ok('tmdbDetails', { params: { kind: 'tv', id: 9002 } });
    expect(d).toMatchObject({ ageRating: { value: '12', source: 'us' }, countries: ['JP'], status: 'Returning Series' });
  });

  it('getNextEpisode: próximo do simulado e 404 para vídeo inexistente', async () => {
    expect(await ok('getNextEpisode', { params: { id: 12 } })).toMatchObject({ next: { label: 'T2:E1', playableId: 13, ready: true } });
    expect(await ok('getNextEpisode', { params: { id: 8 } })).toEqual({ next: null });
    expect((await call('getNextEpisode', { params: { id: 999 } })).status).toBe(404);
  });

  it('pessoa: o detalhe traz créditos e empresas, a lista filtra por ela e a pessoa desconhecida dá 404', async () => {
    const t = (await ok('getTitle', { params: { id: 3 } })) as unknown as { credits: { creators: { id: number }[]; cast: { character: string | null }[] }; companies: { networks: unknown[] } };
    expect(t.credits.creators.map((p) => p.id)).toEqual([9, 10]);
    expect(t.credits.cast[0]?.character).toBe('Perita Joana Leal');
    expect(t.companies.networks).toHaveLength(1);
    const ids = (await ok('listTitles', { query: { person: 13 } })).items.map((x) => x.id as number);
    expect(ids.sort((x, y) => x - y)).toEqual([4, 7, 10]); // direção do 4, do 7 e do 10
    expect((await ok('listTitles', { query: { person: 13, kind: 'series' } })).items).toEqual([]);
    expect(await ok('getPerson', { params: { id: 13 } })).toMatchObject({ id: 13, name: 'Pedro Henrique Sá', photoUrl: expect.any(String) });
    const missing = await call('getPerson', { params: { id: 9999 } });
    expect(missing.status).toBe(404);
    expect((missing.data as { error: { message: string } }).error.message).toBe('Pessoa não encontrada');
  });
});
