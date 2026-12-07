// @vitest-environment jsdom
import { routes } from '@friend-cine/shared';
import { setupServer } from 'msw/node';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { handlers } from './handlers';
import { mockRoomPasswords } from './room-passwords';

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

describe('handlers simulados', () => {
  it('rotas de leitura respondem no formato do contrato', async () => {
    await ok('health');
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
    await ok('listGenres');
    await ok('listTags');
    await ok('listCollections');
    await ok('getCollection', { params: { id: 1 } });
    await ok('getSimilar', { params: { id: 1 } });
  });

  it('editar o título grava as tags como lista de nomes', async () => {
    const t = await ok('updateTitle', { params: { id: 1 }, body: { tags: [{ name: 'Distopia' }] } });
    expect(t.tags).toEqual(['Distopia']);
  });

  it('detalhes do TMDB trazem coleção e palavras-chave, e editar aplica as coleções', async () => {
    const d = await ok('tmdbDetails', { params: { kind: 'movie', id: 9001 } });
    expect(d.collection).toMatchObject({ tmdbId: 131635 });
    expect((d.keywords as { tagName: string | null }[]).length).toBeGreaterThan(1);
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
    const c = (await ok('createCollection', { body: { name: 'Trilogia teste' } })) as never as { id: number };
    expect((await call('createCollection', { body: { name: 'trilogia TESTE' } })).status).toBe(409);
    const base = (await ok('getCollection', { params: { id: 1 } })) as never as { titles: { id: number }[] };
    const order = base.titles.map((t) => t.id).reverse();
    await ok('updateCollection', { params: { id: 1 }, body: { order } });
    const after = (await ok('getCollection', { params: { id: 1 } })) as never as { titles: { id: number }[] };
    expect(after.titles.map((t) => t.id)).toEqual(order);
    expect((await call('updateCollection', { params: { id: 1 }, body: { order: [999] } })).status).toBe(400);
    await ok('deleteCollection', { params: { id: c.id } });
    expect((await call('getCollection', { params: { id: c.id } })).status).toBe(404);
  });

  it('buscar coleções no TMDB traz títulos na primeira vez e nada na segunda', async () => {
    const first = (await ok('fillCollectionsFromTmdb')) as never as { added: number };
    expect(first.added).toBeGreaterThan(0);
    expect(((await ok('fillCollectionsFromTmdb')) as never as { added: number }).added).toBe(0);
  });
});
