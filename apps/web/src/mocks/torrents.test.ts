// @vitest-environment jsdom
import { JobServerEvents, routes } from '@friend-cine/shared';
import { setupServer } from 'msw/node';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { fixtures } from './fixtures';
import { handlers } from './handlers';
import { forceTorrentState, resetTorrents, tickTorrents } from './torrents';

const server = setupServer(...handlers);
beforeAll(() => server.listen({ onUnhandledFrame: 'error' }));
afterAll(() => server.close());

type Name = keyof typeof routes;
async function call(name: Name, o: { params?: Record<string, string | number>; body?: unknown } = {}) {
  const route = routes[name];
  const path = route.path.replace(/:(\w+)/g, (_, k: string) => String(o.params?.[k]));
  const res = await fetch(new URL(path, location.href), {
    method: route.method,
    headers: { 'content-type': 'application/json' },
    body: o.body === undefined ? undefined : JSON.stringify(o.body),
  });
  const json = (await res.json()) as never;
  return { status: res.status, data: res.ok ? (route.response as unknown as { parse: (v: unknown) => never }).parse(json) : (json as { error: { code: string; message: string } }) };
}
type T = ReturnType<typeof torrentOf>;
const torrentOf = (data: unknown) => data as import('@friend-cine/shared').Torrent;
const MAGNET = 'magnet:?xt=urn:btih:c12fe1c06bba254a9dc9f519b335aa7c1367a88a&dn=Nave+Sombra+%282024%29';
const add = async (magnet = MAGNET) => {
  const r = await call('addTorrentMagnet', { body: { magnet } });
  expect(r.status).toBe(200);
  return torrentOf(r.data);
};
const list = async () => (await call('getTorrents')).data as unknown as { available: boolean; items: T[] };
const ticks = (n: number) => Array.from({ length: n }, () => tickTorrents());
const toChoosing = async () => {
  const t = await add();
  ticks(3);
  return (await list()).items.find((x) => x.id === t.id)!;
};
const setUrl = (q: string) => history.replaceState(null, '', q);

beforeEach(() => resetTorrents());
afterEach(() => setUrl('/'));

describe('mock do torrent: entrada', () => {
  it('magnet válido cria em metadata, com nome do dn, e vira choosing em ~3 s com 6 arquivos', async () => {
    const t = await add();
    expect(t).toMatchObject({ state: 'metadata', origin: 'magnet', name: 'Nave Sombra (2024)', files: [] });
    ticks(2);
    expect((await list()).items[0]!.state).toBe('metadata');
    ticks(1);
    const c = (await list()).items[0]!;
    expect(c.state).toBe('choosing');
    expect(c.files.map((f) => [f.kind, f.chosen, f.lockedReason])).toEqual([
      ['video', true, null], ['video', false, null], ['subtitle', true, null], ['subtitle', true, null], ['other', false, 'Não usado pelo Friend Cine'], ['other', false, 'Não usado pelo Friend Cine'],
    ]);
    expect(c.files.filter((f) => f.kind === 'subtitle').map((f) => f.path)).toEqual(expect.arrayContaining([expect.stringContaining('pt-BR'), expect.stringContaining('.en.')]));
    expect(c.files[1]!.path).toContain('Sample');
    expect(c.totalSize).toBe(c.files.reduce((s, f) => s + f.size, 0));
  });

  it('?torrent=semfontes deixa em metadata com 0 pares', async () => {
    setUrl('/?torrent=semfontes');
    await add();
    ticks(10);
    expect((await list()).items[0]).toMatchObject({ state: 'metadata', peers: 0 });
  });

  it('ao revelar os arquivos, o progresso em choosing sai junto do changed (como a API)', async () => {
    const t = await add();
    const all = ticks(3);
    const at = all.find((x) => x.changed.includes(t.id))!;
    expect(at.progress).toEqual([expect.objectContaining({ torrentId: t.id, state: 'choosing' })]);
  });

  it('o mesmo magnet duas vezes devolve o mesmo card', async () => {
    const a = await add();
    const b = await add();
    expect(b.id).toBe(a.id);
    expect((await list()).items).toHaveLength(1);
  });

  it('magnet inválido é recusado com 400 e o motivo', async () => {
    for (const magnet of ['http://exemplo.com', 'magnet:?dn=sem-hash', 'magnet:?xt=urn:btih:curto']) {
      const r = await call('addTorrentMagnet', { body: { magnet } });
      expect(r.status).toBe(400);
      expect((r.data as { error: { code: string } }).error.code).toBe('VALIDATION');
    }
  });

  it('.torrent cria direto em choosing; outro nome é recusado', async () => {
    const r = await call('addTorrentFile', { body: { filename: 'Meu Filme.torrent', content: btoa('d4:infoe') } });
    expect(torrentOf(r.data)).toMatchObject({ state: 'choosing', origin: 'file', name: 'Meu Filme' });
    expect(torrentOf(r.data).files).toHaveLength(6);
    expect((await call('addTorrentFile', { body: { filename: 'filme.mkv', content: 'AAAA' } })).status).toBe(400);
  });

  it('?torrent=indisponivel: lista com available falso e as demais rotas respondem 503', async () => {
    setUrl('/?torrent=indisponivel');
    expect(await list()).toMatchObject({ available: false, items: [] });
    const r = await call('addTorrentMagnet', { body: { magnet: MAGNET } });
    expect(r.status).toBe(503);
    expect((r.data as { error: { code: string } }).error.code).toBe('TORRENT_UNAVAILABLE');
    expect((await call('startTorrent', { params: { id: 1 }, body: { fileIds: [1] } })).status).toBe(503);
    expect((await call('controlTorrent', { params: { id: 1, action: 'cancel' } })).status).toBe(503);
  });

  it('sem a marca, available é verdadeiro', async () => expect((await list()).available).toBe(true));
});

describe('mock do torrent: baixar', () => {
  it('start com arquivo travado ou de outro torrent é 400; escolher nada é recusado pelo schema', async () => {
    const t = await toChoosing();
    const locked = t.files.find((f) => f.lockedReason)!;
    expect((await call('startTorrent', { params: { id: t.id }, body: { fileIds: [locked.id] } })).status).toBe(400);
    expect((await call('startTorrent', { params: { id: t.id }, body: { fileIds: [999999] } })).status).toBe(400);
    expect((await call('startTorrent', { params: { id: t.id }, body: { fileIds: [] } })).status).toBe(400);
  });

  it('start fora de choosing é 409', async () => {
    const t = await add();
    expect((await call('startTorrent', { params: { id: t.id }, body: { fileIds: [1] } })).status).toBe(409);
  });

  it('?disco=baixo: 507 com a mensagem de espaço, e o torrent segue em choosing', async () => {
    setUrl('/?disco=baixo');
    const t = await toChoosing();
    const r = await call('startTorrent', { params: { id: t.id }, body: { fileIds: [t.files[0]!.id] } });
    expect(r.status).toBe(507);
    expect(r.data).toMatchObject({ error: { code: 'INSUFFICIENT_STORAGE', message: expect.stringMatching(/^Sem espaço no servidor: faltam [\d,]+ GB \(o servidor guarda 10 GB de reserva\)$/) } });
    expect((await list()).items[0]!.state).toBe('choosing');
  });

  it('start grava a escolha, passa a downloading e o progresso avança até entregar os vídeos à Entrada', async () => {
    const t = await toChoosing();
    const [movie, , srtPt] = t.files;
    const r = await call('startTorrent', { params: { id: t.id }, body: { fileIds: [movie!.id, srtPt!.id] } });
    const started = torrentOf(r.data);
    expect(started).toMatchObject({ state: 'downloading', chosenSize: movie!.size + srtPt!.size, downloaded: 0 });
    expect(started.files.filter((f) => f.chosen).map((f) => f.id)).toEqual([movie!.id, srtPt!.id]);

    const before = fixtures.incoming.length;
    const events = ticks(1)[0]!;
    expect(events.progress).toHaveLength(1);
    expect(JobServerEvents['torrents:progress'].safeParse(events.progress[0]).success).toBe(true);
    expect(events.progress[0]!.downloaded).toBeGreaterThan(0);

    let guard = 0;
    while ((await list()).items[0]!.state === 'downloading' && guard++ < 50) ticks(1);
    expect((await list()).items[0]!.state).toBe('delivering');
    const last = ticks(1)[0]!;
    expect(last.changed).toContain(t.id);
    expect((await list()).items[0]).toMatchObject({ state: 'done', videosInIncoming: 1 });
    expect(fixtures.incoming).toHaveLength(before + 1);
    expect(fixtures.incoming.at(-1)!.filename).toMatch(/\.mkv$/);
    // o torrent de origem e só a legenda escolhida (a en ficou de fora)
    expect(fixtures.incoming.at(-1)!.torrent).toEqual({
      id: t.id,
      name: 'Nave Sombra (2024)',
      subtitles: [{ fileId: srtPt!.id, name: 'Nave Sombra (2024).pt-BR.srt', language: 'pt-BR', size: 92_160, paired: true, usedIn: null }],
    });
    fixtures.incoming.pop(); // o simulado é compartilhado com os outros testes
  });
});

describe('mock do torrent: controlar', () => {
  const downloading = async () => {
    const t = await toChoosing();
    await call('startTorrent', { params: { id: t.id }, body: { fileIds: [t.files[0]!.id] } });
    return t.id;
  };
  const control = (id: number, action: string) => call('controlTorrent', { params: { id, action } });

  it('retomar leva a queued e o relógio leva a downloading', async () => {
    const id = await downloading();
    await control(id, 'pause');
    expect(torrentOf((await control(id, 'resume')).data).state).toBe('queued');
    expect(ticks(1)[0]!.changed).toContain(id);
    expect((await list()).items[0]!.state).toBe('downloading');
  });

  it('dispensar só em concluído, cancelado ou com erro; delivering não dispensa', async () => {
    const id = await downloading();
    const msg = 'Só dá para dispensar um torrent concluído, cancelado ou com erro';
    for (const state of ['downloading', 'paused', 'queued', 'delivering'] as const) {
      forceTorrentState(id, state);
      const r = await control(id, 'dismiss');
      expect(r.status, state).toBe(409);
      expect((r.data as { error: { message: string } }).error.message).toBe(msg);
    }
    forceTorrentState(id, 'failed', 'O Transmission perdeu este torrent; adicione de novo');
    expect((await control(id, 'dismiss')).status).toBe(200);
  });

  it('cancelar vale também em failed', async () => {
    const id = await downloading();
    forceTorrentState(id, 'failed', 'x');
    expect(torrentOf((await control(id, 'cancel')).data).state).toBe('canceled');
  });

  it('o mesmo magnet devolve o card enquanto ativo e cria outro depois de done, canceled ou failed', async () => {
    const a = await add();
    for (const state of ['metadata', 'choosing', 'queued', 'downloading', 'paused', 'delivering'] as const) {
      forceTorrentState(a.id, state);
      expect((await add()).id, state).toBe(a.id);
    }
    let last = a.id;
    for (const state of ['done', 'canceled', 'failed'] as const) {
      forceTorrentState(last, state);
      const b = await add();
      expect(b.id, state).not.toBe(last);
      expect(b.state).toBe('metadata');
      last = b.id;
    }
  });

  it('pausar e retomar só valem no estado certo', async () => {
    const id = await downloading();
    expect(torrentOf((await control(id, 'pause')).data).state).toBe('paused');
    expect((await control(id, 'pause')).status).toBe(409);
    const before = (await list()).items[0]!.downloaded;
    ticks(2);
    expect((await list()).items[0]!.downloaded).toBe(before); // pausado não avança
    expect(torrentOf((await control(id, 'resume')).data).state).toBe('queued');
    expect((await control(id, 'resume')).status).toBe(409);
  });

  it('cancelar vale até o fim do download e dispensar só depois de terminar', async () => {
    const id = await downloading();
    expect((await control(id, 'dismiss')).status).toBe(409);
    expect(torrentOf((await control(id, 'cancel')).data).state).toBe('canceled');
    expect((await control(id, 'cancel')).status).toBe(409);
    expect((await control(id, 'dismiss')).status).toBe(200);
    expect((await list()).items).toHaveLength(0);
    expect((await control(id, 'dismiss')).status).toBe(404);
  });

  it('cancelar em metadata e em choosing também vale', async () => {
    const a = await add();
    expect(torrentOf((await control(a.id, 'cancel')).data).state).toBe('canceled');
    const b = await toChoosing();
    expect(torrentOf((await control(b.id, 'cancel')).data).state).toBe('canceled');
  });
});
