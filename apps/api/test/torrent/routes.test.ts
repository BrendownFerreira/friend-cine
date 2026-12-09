import { routes } from '@friend-cine/shared';
import { afterEach, describe, expect, it } from 'vitest';
import { unavailableEngine } from '../../src/torrent/engine.js';
import { accountSession } from '../auth.helpers.js';
import { closeApps } from '../catalog/helpers.js';
import type { FakeEngine } from './fake-engine.js';
import { makeTorrent, makeTorrentApp, waitFor } from './helpers.js';

afterEach(closeApps);

const HASH = 'c'.repeat(40);
const MAGNET = `magnet:?xt=urn:btih:${HASH}&dn=Filme`;
const FILM = [
  { index: 0, path: 'Filme/Filme.mkv', size: 500 },
  { index: 1, path: 'Filme/leia.nfo', size: 5 },
];
const T = routes.getTorrents.path;
const at = (path: string, id: number, tail = '') => path.replace(':id', String(id)).replace('/:action', tail ? `/${tail}` : '');

describe('torrent sem motor', () => {
  it('GET /torrents sem motor responde available false e as rotas que mexem respondem 503', async () => {
    const { app, actorHeaders } = await makeTorrentApp({ engine: unavailableEngine });
    const list = await app.inject({ method: 'GET', url: T, headers: actorHeaders });
    expect(list.statusCode).toBe(200);
    expect(routes.getTorrents.response.parse(list.json())).toEqual({ available: false, items: [] });

    const magnet = await app.inject({ method: 'POST', url: routes.addTorrentMagnet.path, headers: actorHeaders, payload: { magnet: MAGNET } });
    expect(magnet.statusCode).toBe(503);
    expect(magnet.json().error).toEqual({ code: 'TORRENT_UNAVAILABLE', message: 'O torrent não está disponível neste servidor' });

    const { buf } = makeTorrent({ name: 'Filme', length: 10 });
    const file = await app.inject({
      method: 'POST', url: routes.addTorrentFile.path, headers: actorHeaders, payload: { filename: 'a.torrent', content: buf.toString('base64') },
    });
    expect(file.statusCode).toBe(503);
    expect(file.json().error.code).toBe('TORRENT_UNAVAILABLE');
  });
});

describe('torrent com o FakeEngine', () => {
  it('ciclo magnet → tick (metadados) → start → advance → complete pelas rotas', async () => {
    const { app, actorHeaders, engine, dataDir } = await makeTorrentApp();
    const fake = engine as FakeEngine;
    const get = async () => routes.getTorrents.response.parse((await app.inject({ method: 'GET', url: T, headers: actorHeaders })).json());
    const bodies: string[] = [];

    const added = await app.inject({ method: 'POST', url: routes.addTorrentMagnet.path, headers: actorHeaders, payload: { magnet: MAGNET } });
    bodies.push(added.body);
    expect(added.statusCode).toBe(200);
    const card = routes.addTorrentMagnet.response.parse(added.json());
    expect(card).toMatchObject({ infoHash: HASH, state: 'metadata', origin: 'magnet', name: 'Filme' });
    expect((await get()).available).toBe(true);

    fake.setMetadata(HASH, 'Filme', FILM);
    const choosing = await waitFor(async () => (await get()).items.find((t) => t.id === card.id && t.state === 'choosing'));
    expect(choosing.files.map((f) => f.kind)).toEqual(['video', 'other']);

    const started = await app.inject({
      method: 'POST', url: at(routes.startTorrent.path, card.id), headers: actorHeaders, payload: { fileIds: [choosing.files[0]!.id] },
    });
    bodies.push(started.body);
    expect(started.statusCode).toBe(200);
    expect(routes.startTorrent.response.parse(started.json())).toMatchObject({ state: 'queued', chosenSize: 500 });
    const disk = routes.getDisk.response.parse((await app.inject({ method: 'GET', url: routes.getDisk.path, headers: actorHeaders })).json());
    expect(disk.committed).toBe(500);

    fake.advance(HASH, 200, 1200, 5);
    const moving = await waitFor(async () => (await get()).items.find((t) => t.state === 'downloading' && t.downloaded === 200));
    expect(moving).toMatchObject({ rate: 1200, peers: 5 });
    expect((await app.inject({ method: 'GET', url: routes.getDisk.path, headers: actorHeaders })).json().committed).toBe(300);

    const paused = await app.inject({ method: 'POST', url: at(routes.controlTorrent.path, card.id, 'pause'), headers: actorHeaders });
    expect(routes.controlTorrent.response.parse(paused.json()).state).toBe('paused');

    const resumed = await app.inject({ method: 'POST', url: at(routes.controlTorrent.path, card.id, 'resume'), headers: actorHeaders });
    expect(resumed.statusCode).toBe(200);
    bodies.push(resumed.body);
    // o motor conclui UMA vez, depois do resume: nada aqui depende da ordem entre as chamadas ao motor falso e a passada do poll.
    // A entrega já roda: sem os arquivos no disco o torrent passa por `delivering` (só passagem) e termina `failed`
    fake.complete(HASH);
    const done = await waitFor(async () => (await get()).items.find((t) => t.id === card.id && t.state === 'failed'));
    expect(done.error).toBe('Arquivo ausente: Filme.mkv'); // só o nome do arquivo, nunca o caminho
    bodies.push(JSON.stringify(done), JSON.stringify(await get()));

    // sem caminho do servidor em nenhuma resposta
    const dir = JSON.stringify(dataDir).slice(1, -1);
    for (const b of bodies) {
      expect(b).not.toContain(dir);
      expect(b).not.toContain('torrents/');
      expect(b).not.toContain('torrents\\');
    }
  });

  it('as respostas de torrents e de legendas soltas não trazem o caminho do servidor', async () => {
    const { app, actorHeaders, dataDir } = await makeTorrentApp();
    const { buf } = makeTorrent({ name: 'Filme', files: [{ path: ['Filme.mkv'], length: 100 }] });
    const added = await app.inject({
      method: 'POST', url: routes.addTorrentFile.path, headers: actorHeaders, payload: { filename: 'a.torrent', content: buf.toString('base64') },
    });
    expect(added.statusCode).toBe(200);
    const card = routes.addTorrentFile.response.parse(added.json());
    const started = await app.inject({
      method: 'POST', url: at(routes.startTorrent.path, card.id), headers: actorHeaders, payload: { fileIds: [card.files[0]!.id] },
    });
    const all = [added.body, started.body, (await app.inject({ method: 'GET', url: T, headers: actorHeaders })).body];
    // shortcut: a rota de legendas soltas é da Tarefa 8; o mesmo teste ganha a resposta dela lá
    const dir = JSON.stringify(dataDir).slice(1, -1);
    for (const b of all) {
      expect(b).not.toContain(dir);
      expect(b).not.toContain('torrents/');
      expect(b).not.toContain('torrents\\');
      expect(b).not.toContain('.torrent"'); // nem o arquivo guardado
    }
  });

  it('sem sessão → 401; conta sem torrent.manage → 403', async () => {
    const { app, db } = await makeTorrentApp();
    const outra = await accountSession(app, db, { permissions: ['incoming.manage'] });
    const calls = [
      { url: routes.addTorrentMagnet.path, payload: { magnet: MAGNET } },
      { url: routes.addTorrentFile.path, payload: { filename: 'a.torrent', content: 'AAAA' } },
      { url: at(routes.startTorrent.path, 1), payload: { fileIds: [1] } },
      { url: at(routes.controlTorrent.path, 1, 'pause'), payload: undefined },
    ];
    for (const c of calls) {
      const res = await app.inject({ method: 'POST', ...c });
      expect(res.statusCode, c.url).toBe(401);
      expect(res.json().error.code).toBe('UNAUTHORIZED');
      expect((await app.inject({ method: 'POST', ...c, headers: outra.headers })).statusCode, c.url).toBe(403);
    }
    expect((await app.inject({ method: 'GET', url: T })).statusCode).toBe(401);
    expect((await app.inject({ method: 'GET', url: T, headers: outra.headers })).statusCode).toBe(403);
  });

  it('start sem espaço → 507 com INSUFFICIENT_STORAGE', async () => {
    const { app, actorHeaders, engine } = await makeTorrentApp({ appOptions: { diskStatfs: async () => ({ bsize: 1, blocks: 100, bavail: 100 }) } });
    const { buf } = makeTorrent({ name: 'Filme', files: [{ path: ['Filme.mkv'], length: 1000 }] });
    const card = routes.addTorrentFile.response.parse(
      (await app.inject({ method: 'POST', url: routes.addTorrentFile.path, headers: actorHeaders, payload: { filename: 'a.torrent', content: buf.toString('base64') } })).json(),
    );
    const res = await app.inject({
      method: 'POST', url: at(routes.startTorrent.path, card.id), headers: actorHeaders, payload: { fileIds: [card.files[0]!.id] },
    });
    expect(res.statusCode).toBe(507);
    expect(res.json().error.code).toBe('INSUFFICIENT_STORAGE');
    expect((engine as FakeEngine).calls).toEqual([]);
    const list = routes.getTorrents.response.parse((await app.inject({ method: 'GET', url: T, headers: actorHeaders })).json());
    expect(list.items[0]!.state).toBe('choosing');
  });

  it('controlTorrent com ação inválida → 400', async () => {
    const { app, actorHeaders } = await makeTorrentApp();
    const res = await app.inject({ method: 'POST', url: '/api/v1/torrents/1/explodir', headers: actorHeaders });
    expect(res.statusCode).toBe(400);
    expect(res.json().error.code).toBe('VALIDATION');
  });
});
