import { TORRENT_FILE_MAX_BYTES, type Torrent } from '@friend-cine/shared';
import { existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { BuildAppOptions } from '../../src/app.js';
import type { Db } from '../../src/db/index.js';
import { MAX_FILES } from '../../src/torrent/files.js';
import type { ImdbMatch } from '../../src/tmdb/client.js';
import { createTorrentService } from '../../src/torrent/service.js';
import { AppError } from '../../src/errors.js';
import { closeApps, makeApp } from '../catalog/helpers.js';
import { FakeEngine } from './fake-engine.js';
import { encodeBencode, makeTorrent } from './helpers.js';
import { seedTorrent } from './seed.js';
import { staleReads } from './stale-db.js';

afterEach(closeApps);

const HASH = 'a'.repeat(40);
const magnetOf = (hash = HASH, dn = 'Filme') => `magnet:?xt=urn:btih:${hash}&dn=${dn}&tr=${encodeURIComponent('http://t.example/announce?k=segredo')}`;
const ME = 'Ana';
const EU = { name: ME, accountId: null };
const FILM = [
  { index: 0, path: 'Filme/Filme.mkv', size: 1000 },
  { index: 1, path: 'Filme/Filme.sample.mkv', size: 10 },
  { index: 2, path: 'Filme/leia.nfo', size: 5 },
  { index: 3, path: 'Filme/Filme.srt', size: 50 },
];

async function setup(appOptions: Partial<BuildAppOptions> = {}, tmdb?: { find: (imdbId: string) => Promise<ImdbMatch> }) {
  const t = await makeApp({ scanIntervalMs: 0 }, {}, appOptions);
  const engine = new FakeEngine();
  const events: { event: string; payload: Record<string, unknown> }[] = [];
  const deliver = vi.fn(async () => {});
  const mk = (db: Db = t.db) =>
    createTorrentService({
      db, dataDir: t.dataDir, engine, disk: t.app.disk, log: t.app.log, deliver, tmdb,
      emit: (event, payload) => events.push({ event, payload: payload as Record<string, unknown> }),
    });
  const svc = mk();
  t.app.disk.addCommitment(svc.committed);
  const calls = (m: string) => engine.calls.filter((c) => c.method === m);
  const dirOf = (id: number) => path.join(t.dataDir, 'torrents', String(id));
  return { ...t, engine, events, deliver, svc, mk, calls, dirOf };
}

const fileTorrent = (name = 'Filme') =>
  makeTorrent({
    name,
    files: [
      { path: ['Filme.mkv'], length: 1000 },
      { path: ['leia.nfo'], length: 5 },
      { path: ['Filme.srt'], length: 50 },
    ],
  });
const b64 = (b: Buffer) => b.toString('base64');
const videoAndSub = (t: Torrent) => t.files.filter((f) => f.kind !== 'other').map((f) => f.id);

describe('addMagnet', () => {
  it('magnet: cria o card em metadata e chama fetchMetadata com a pasta torrents/<id>', async () => {
    const s = await setup();
    const t = await s.svc.addMagnet(magnetOf(), EU);
    expect(t).toMatchObject({ infoHash: HASH, name: 'Filme', origin: 'magnet', state: 'metadata', addedBy: ME, files: [], rate: 0, peers: 0, etaSeconds: null });
    expect(s.calls('fetchMetadata')).toEqual([{ method: 'fetchMetadata', args: [magnetOf(), s.dirOf(t.id)] }]);
    expect(s.calls('fetchMetadata')[0]!.args[0]).toBe(`magnet:?xt=urn:btih:${HASH}&dn=Filme&tr=http%3A%2F%2Ft.example%2Fannounce%3Fk%3Dsegredo`);
    const sem = await s.svc.addMagnet(magnetOf('b'.repeat(40), '').replace('&dn=&', '&'), EU);
    expect(sem.name).toBe('b'.repeat(40));
    const act = await s.db.activity.findMany({ where: { entityId: t.id } });
    expect(act).toHaveLength(1);
    expect(act[0]).toMatchObject({
      entity: 'torrent', action: 'create', actor: ME, summary: `Torrent adicionado: Filme (${HASH})`, after: { infoHash: HASH, origin: 'magnet', name: 'Filme' },
    });
  });

  it('o mesmo hash ativo devolve o mesmo card sem nova chamada ao motor', async () => {
    const s = await setup();
    const a = await s.svc.addMagnet(magnetOf(), EU);
    const b = await s.svc.addMagnet(magnetOf(), { name: 'Bia', accountId: null });
    expect(b.id).toBe(a.id);
    expect(s.calls('fetchMetadata')).toHaveLength(1);
    expect(await s.db.torrent.count()).toBe(1);
  });

  it('o hash é normalizado para minúsculo', async () => {
    const s = await setup();
    const a = await s.svc.addMagnet(magnetOf('ABCDEF0123456789ABCDEF0123456789ABCDEF01'), EU);
    const b = await s.svc.addMagnet(magnetOf('abcdef0123456789abcdef0123456789abcdef01'), EU);
    expect(b.id).toBe(a.id);
    expect(a.infoHash).toBe('abcdef0123456789abcdef0123456789abcdef01');
    expect(s.calls('fetchMetadata')).toHaveLength(1);
    expect(await s.db.torrent.count()).toBe(1);
  });

  it('duas adições simultâneas do mesmo magnet dão um card só', async () => {
    const s = await setup();
    const [a, b] = await Promise.all([s.svc.addMagnet(magnetOf(), EU), s.svc.addMagnet(magnetOf(), { name: 'Bia', accountId: null })]);
    expect(b.id).toBe(a.id);
    expect(s.engine.calls.filter((c) => c.method === 'fetchMetadata')).toHaveLength(1);
    expect(await s.db.torrent.count()).toBe(1);
  });

  it('depois de cancelado, o mesmo hash cria card novo', async () => {
    const s = await setup();
    const a = await s.svc.addMagnet(magnetOf(), EU);
    await s.svc.control(a.id, 'cancel', EU);
    const b = await s.svc.addMagnet(magnetOf(), EU);
    expect(b.id).not.toBe(a.id);
    expect(b.state).toBe('metadata');
    expect(s.calls('fetchMetadata')).toHaveLength(2);
  });

  it('motor que falha ao adicionar: nenhuma linha fica e a resposta é 503', async () => {
    const s = await setup();
    s.engine.failNext('fetchMetadata');
    await expect(s.svc.addMagnet(magnetOf(), EU)).rejects.toMatchObject({ status: 503, code: 'TORRENT_UNAVAILABLE', message: 'Falha simulada do motor' });
    expect(await s.db.torrent.count()).toBe(0);
    expect(await s.db.activity.count({ where: { entity: 'torrent' } })).toBe(0);
  });

  it('motor que estoura o prazo do add: a linha some, a resposta é a de sempre e o torrent que pode ter ficado no motor sai sem os dados', async () => {
    const s = await setup();
    s.engine.failNext('fetchMetadata');
    await expect(s.svc.addMagnet(magnetOf(), EU)).rejects.toMatchObject({ status: 503, code: 'TORRENT_UNAVAILABLE', message: 'Falha simulada do motor' });
    expect(await s.db.torrent.count()).toBe(0);
    expect(s.calls('remove')).toEqual([{ method: 'remove', args: [HASH, false] }]);
  });

  it('o add que estoura com o mesmo hash de um torrent já entregue não apaga os arquivos dele', async () => {
    const s = await setup();
    const old = await seedTorrent(s.db, s.dataDir, { name: 'Velho', videos: ['Velho.2020.mkv'] });
    await s.db.torrent.update({ where: { id: old.id }, data: { infoHash: HASH } }); // a parada da entrega falhou: o motor ainda o tem
    const video = path.join(s.dirOf(old.id), 'Velho', 'Velho.2020.mkv');
    s.engine.failNext('fetchMetadata');
    await expect(s.svc.addMagnet(magnetOf(), EU)).rejects.toMatchObject({ status: 503 });
    expect(s.calls('remove')).toEqual([{ method: 'remove', args: [HASH, false] }]);
    expect(existsSync(video)).toBe(true);
    expect(await s.db.torrent.count()).toBe(1);
  });

  it('motor que estoura o prazo do add com outra linha ativa do mesmo hash: o motor não é tocado', async () => {
    const s = await setup();
    s.engine.failNext('fetchMetadata');
    const release = s.engine.holdNext('fetchMetadata');
    const adding = s.svc.addMagnet(magnetOf(), EU);
    const settled = adding.catch((e: unknown) => e);
    await vi.waitFor(() => expect(s.calls('fetchMetadata')).toHaveLength(1));
    await addActiveTwin(s, HASH); // outra linha ativa com o hash chega durante a espera
    release();
    expect(await settled).toMatchObject({ status: 503 });
    expect(s.calls('remove')).toEqual([]);
    expect(await s.db.torrent.count({ where: { state: 'downloading' } })).toBe(1);
  });

  it('remove do órfão que também falha não troca o erro da resposta', async () => {
    const s = await setup();
    s.engine.failNext('fetchMetadata');
    s.engine.failNext('remove');
    await expect(s.svc.addMagnet(magnetOf(), EU)).rejects.toMatchObject({ status: 503, message: 'Falha simulada do motor' });
    expect(await s.db.torrent.count()).toBe(0);
  });

  it('a linha guarda o link canônico; a Atividade, os arquivos, a lista e os eventos não levam o magnet', async () => {
    const s = await setup();
    const uri = `${magnetOf()}&ws=${encodeURIComponent('http://web.example/')}&tr=${encodeURIComponent('wss://x.example/')}`;
    const t = await s.svc.addMagnet(uri, EU);
    expect((await s.db.torrent.findUniqueOrThrow({ where: { id: t.id } })).magnet).toBe(
      `magnet:?xt=urn:btih:${HASH}&dn=Filme&tr=http%3A%2F%2Ft.example%2Fannounce%3Fk%3Dsegredo`,
    );
    s.engine.setMetadata(HASH, 'Filme', FILM);
    await s.svc.tick();
    await s.svc.control(t.id, 'cancel', EU);
    const dump = JSON.stringify(
      { a: await s.db.activity.findMany(), f: await s.db.torrentFile.findMany(), l: await s.svc.list(), e: s.events },
      (_k, v) => (typeof v === 'bigint' ? v.toString() : v),
    );
    expect(dump).not.toContain('tr=');
    expect(dump).not.toContain(uri);
    expect(dump).not.toContain('segredo');
    expect(dump).not.toContain('magnet:');
  });
});

describe('addFile', () => {
  it('.torrent: cria em choosing, grava o arquivo, não chama o motor', async () => {
    const s = await setup();
    const { buf, infoHash } = fileTorrent();
    const t = await s.svc.addFile('filme.torrent', b64(buf), EU);
    expect(t).toMatchObject({ infoHash, name: 'Filme', origin: 'file', state: 'choosing', totalSize: 1055, chosenSize: 0, addedBy: ME });
    expect(t.files.map((f) => [f.index, f.path, f.size, f.kind, f.chosen, f.lockedReason])).toEqual([
      [0, 'Filme/Filme.mkv', 1000, 'video', true, null],
      [1, 'Filme/leia.nfo', 5, 'other', false, 'Não usado pelo Friend Cine'],
      [2, 'Filme/Filme.srt', 50, 'subtitle', true, null],
    ]);
    const file = path.join(s.dataDir, 'torrents', `${t.id}.torrent`);
    expect(readFileSync(file).equals(buf)).toBe(true);
    if (process.platform !== 'win32') expect(statSync(file).mode & 0o777).toBe(0o600);
    expect(s.engine.calls).toEqual([]);
    expect((await s.svc.addFile('de-novo.torrent', b64(buf), EU)).id).toBe(t.id);
    const act = await s.db.activity.findMany({ where: { entityId: t.id } });
    expect(act).toHaveLength(1);
    expect(act[0]).toMatchObject({ action: 'create', summary: `Torrent adicionado: Filme (${infoHash})`, after: { infoHash, origin: 'file', name: 'Filme' } });
  });

  it('.torrent com announce-list: a linha guarda o link com o código, o nome e os rastreadores aceitos, e a resposta não o leva', async () => {
    const s = await setup();
    const info = { name: 'Filme Ç', 'piece length': 16384, pieces: Buffer.alloc(20, 1), length: 1000 };
    const buf = encodeBencode({ announce: 'http://t.example/a?k=segredo', 'announce-list': [['udp://u.example:1', 'wss://w.example/'], ['http://t.example/a?k=segredo']], info });
    const t = await s.svc.addFile('f.torrent', b64(buf), EU);
    const row = await s.db.torrent.findUniqueOrThrow({ where: { id: t.id } });
    expect(row.magnet).toBe(
      `magnet:?xt=urn:btih:${t.infoHash}&dn=Filme%20%C3%87&tr=${encodeURIComponent('http://t.example/a?k=segredo')}&tr=${encodeURIComponent('udp://u.example:1')}`,
    );
    expect(JSON.stringify([t, await s.svc.list(), s.events, await s.db.activity.findMany()])).not.toContain('segredo');
  });

  it('.torrent de 10 MB + 1 → 400', async () => {
    const s = await setup();
    await expect(s.svc.addFile('x.torrent', b64(Buffer.alloc(TORRENT_FILE_MAX_BYTES + 1)), EU)).rejects.toMatchObject({
      status: 400, code: 'VALIDATION', message: 'O arquivo .torrent passa de 10 MB',
    });
    // exatamente 10 MB passa pelo limite e só cai na leitura do conteúdo
    await expect(s.svc.addFile('x.torrent', b64(Buffer.alloc(TORRENT_FILE_MAX_BYTES)), EU)).rejects.toMatchObject({
      status: 400, message: expect.stringContaining('Arquivo .torrent inválido'),
    });
    expect(await s.db.torrent.count()).toBe(0);
  });

  it('base64 inválido → 400', async () => {
    const s = await setup();
    for (const bad of ['isto não é base64!!', 'abc', 'a===']) {
      await expect(s.svc.addFile('x.torrent', bad, EU)).rejects.toMatchObject({
        status: 400, code: 'VALIDATION', message: 'O conteúdo do .torrent não está em base64 válido',
      });
    }
  });
});

describe('tick e start', () => {
  it('tick: metadata vira choosing com os arquivos classificados e o motor é pausado', async () => {
    const s = await setup();
    const t = await s.svc.addMagnet(magnetOf(), EU);
    await s.svc.tick();
    expect((await s.svc.list())[0]!.state).toBe('metadata'); // ainda sem metadados
    s.engine.setMetadata(HASH, 'Filme Bonito', FILM);
    s.events.length = 0;
    await s.svc.tick();
    const [c] = await s.svc.list();
    expect(c).toMatchObject({ id: t.id, state: 'choosing', name: 'Filme Bonito', totalSize: 1065 });
    expect(c!.files.map((f) => [f.index, f.kind, f.chosen, f.lockedReason])).toEqual([
      [0, 'video', true, null],
      [1, 'video', false, null],
      [2, 'other', false, 'Não usado pelo Friend Cine'],
      [3, 'subtitle', true, null],
    ]);
    expect(s.calls('pause')).toEqual([{ method: 'pause', args: [HASH] }]);
    expect(s.events).toContainEqual({ event: 'torrents:changed', payload: { torrentId: t.id } });
    await s.svc.tick(); // choosing não é lido de novo
    expect((await s.svc.list())[0]!.files).toHaveLength(4);
    expect(s.calls('status')).toHaveLength(2);
  });

  it('tick: arquivos do motor com caminho repetido ou inseguro ficam travados', async () => {
    const s = await setup();
    await s.svc.addMagnet(magnetOf(), EU);
    s.engine.setMetadata(HASH, 'F', [
      { index: 0, path: 'F/a.mkv', size: 1 },
      { index: 1, path: 'F/a.mkv', size: 1 },
      { index: 2, path: 'F/../x.mkv', size: 1 },
      { index: 3, path: 'F/b.mkv', size: 1 },
    ]);
    await s.svc.tick();
    const f = (await s.svc.list())[0]!.files;
    expect(f.map((x) => [x.path, x.kind, x.chosen, x.lockedReason])).toEqual([
      ['F/a.mkv', 'video', true, null],
      ['F/a.mkv\\(repetido 1)', 'other', false, 'Nome de arquivo inválido'],
      ['F/../x.mkv', 'other', false, 'Nome de arquivo inválido'],
      ['F/b.mkv', 'video', true, null],
    ]);
  });

  it('start: recusa arquivo travado, arquivo de outro torrent e estado errado; calcula chosenSize; passa FileChoice com wanted e unwanted corretos', async () => {
    const s = await setup();
    const a = await s.svc.addFile('a.torrent', b64(fileTorrent('Filme').buf), EU);
    const b = await s.svc.addFile('b.torrent', b64(fileTorrent('Outro').buf), EU);
    const nfo = a.files.find((f) => f.kind === 'other')!;
    const refuse = { status: 400, code: 'VALIDATION', message: 'Escolha só vídeos e legendas liberados' };
    await expect(s.svc.start(a.id, [nfo.id], EU)).rejects.toMatchObject(refuse);
    await expect(s.svc.start(a.id, [b.files[0]!.id], EU)).rejects.toMatchObject(refuse);
    await expect(s.svc.start(a.id, [99999], EU)).rejects.toMatchObject(refuse);
    expect(s.engine.calls).toEqual([]);

    const started = await s.svc.start(a.id, videoAndSub(a), EU);
    expect(started).toMatchObject({ state: 'queued', chosenSize: 1050 });
    expect(started.files.map((f) => f.chosen)).toEqual([true, false, true]);
    expect(s.calls('addAndStart')[0]!.args[2]).toEqual({ wanted: [0, 2], unwanted: [1] });
    await expect(s.svc.start(a.id, videoAndSub(a), EU)).rejects.toMatchObject({
      status: 409, code: 'CONFLICT', message: 'Este torrent não está esperando a escolha',
    });
    expect(s.calls('addAndStart')).toHaveLength(1);
  });

  it('torrent com um arquivo de caminho longo demais travado e outro livre segue o fluxo', async () => {
    const s = await setup();
    const { buf } = makeTorrent({
      name: 'Filme',
      files: [
        { path: [`${'a'.repeat(740 - 4 - 6)}.mkv`], length: 10 }, // 'Filme/' + componente = 740: livre
        { path: [`${'b'.repeat(741 - 4 - 6)}.mkv`], length: 10 }, // 741: travado
        { path: ['Filme.mkv'], length: 1000 },
      ],
    });
    const a = await s.svc.addFile('a.torrent', b64(buf), EU);
    expect(a.files.map((f) => f.lockedReason)).toEqual([null, 'Caminho longo demais', null]);
    const [livre, longo, normal] = a.files;
    await expect(s.svc.start(a.id, [longo!.id], EU)).rejects.toMatchObject({ status: 400 });
    expect((await s.svc.start(a.id, [livre!.id, normal!.id], EU)).state).toBe('queued');
  });

  it('start: sem espaço → 507 e o torrent continua em choosing', async () => {
    const s = await setup({ diskStatfs: async () => ({ bsize: 1, blocks: 100, bavail: 100 }) });
    const a = await s.svc.addFile('a.torrent', b64(fileTorrent().buf), EU);
    await expect(s.svc.start(a.id, videoAndSub(a), EU)).rejects.toMatchObject({ status: 507, code: 'INSUFFICIENT_STORAGE' });
    expect((await s.svc.list())[0]).toMatchObject({ state: 'choosing', chosenSize: 0 });
    expect(s.engine.calls).toEqual([]);
  });

  const SERIE = { tmdbId: 1409, tmdbKind: 'tv' as const, name: 'Filhos da Anarquia', originalName: null, year: 2008, overview: null, posterPath: null };
  it('start com imdbId de episódio grava a série e a temporada e segue para a fila', async () => {
    const s = await setup({}, { find: async (imdbId) => ({ imdbId, tmdb: SERIE, season: 1, episode: 1, episodeName: 'Piloto' }) });
    const a = await s.svc.addFile('a.torrent', b64(fileTorrent().buf), EU);
    expect((await s.svc.start(a.id, videoAndSub(a), EU, 'https://www.imdb.com/pt/title/tt1284388/')).state).toBe('queued');
    const row = await s.db.torrent.findUniqueOrThrow({ where: { id: a.id } });
    expect(row.identity).toEqual({ imdbId: 'tt1284388', tmdb: SERIE, season: 1, episode: null, episodeName: null });
  });

  it('start com id que não resolve (404 ou TMDB fora) não inicia', async () => {
    for (const err of [new AppError('NOT_FOUND', 'O TMDB não conhece esse id', 404), new AppError('TMDB_UNAVAILABLE', 'fora', 503)]) {
      const s = await setup({}, { find: async () => { throw err; } });
      const a = await s.svc.addFile('a.torrent', b64(fileTorrent().buf), EU);
      await expect(s.svc.start(a.id, videoAndSub(a), EU, 'tt1124373')).rejects.toMatchObject({ status: err.status });
      expect((await s.svc.list())[0]).toMatchObject({ state: 'choosing' });
      expect(s.calls('addAndStart')).toEqual([]);
      expect((await s.db.torrent.findUniqueOrThrow({ where: { id: a.id } })).identity).toBeNull();
    }
  });

  it('start com imdbId sem TMDB configurado: 503 e continua em escolha', async () => {
    const s = await setup();
    const a = await s.svc.addFile('a.torrent', b64(fileTorrent().buf), EU);
    await expect(s.svc.start(a.id, videoAndSub(a), EU, 'tt1124373')).rejects.toMatchObject({ status: 503, code: 'TMDB_UNAVAILABLE' });
    expect((await s.svc.list())[0]).toMatchObject({ state: 'choosing' });
  });

  it('start de .torrent chama addAndStart com o conteúdo gravado e de magnet chama startWanted', async () => {
    const s = await setup();
    const { buf } = fileTorrent();
    const a = await s.svc.addFile('a.torrent', b64(buf), EU);
    await s.svc.start(a.id, videoAndSub(a), EU);
    const [call] = s.calls('addAndStart');
    expect((call!.args[0] as Buffer).equals(buf)).toBe(true);
    expect(call!.args[1]).toBe(s.dirOf(a.id));
    expect(s.calls('startWanted')).toEqual([]);

    const m = await s.svc.addMagnet(magnetOf(), EU);
    s.engine.setMetadata(HASH, 'Filme', FILM);
    await s.svc.tick();
    const [c] = (await s.svc.list()).filter((x) => x.id === m.id);
    const ids = c!.files.filter((f) => f.chosen).map((f) => f.id);
    expect(await s.svc.start(m.id, ids, EU)).toMatchObject({ state: 'queued', chosenSize: 1050 });
    expect(s.calls('startWanted')).toEqual([{ method: 'startWanted', args: [HASH, { wanted: [0, 3], unwanted: [1, 2] }] }]);
  });

  it('start: falha do motor deixa o torrent em failed e responde 503', async () => {
    const s = await setup();
    const a = await s.svc.addFile('a.torrent', b64(fileTorrent().buf), EU);
    s.engine.failNext('addAndStart');
    await expect(s.svc.start(a.id, videoAndSub(a), EU)).rejects.toMatchObject({ status: 503, code: 'TORRENT_UNAVAILABLE' });
    expect((await s.svc.list())[0]).toMatchObject({ state: 'failed', error: 'Falha simulada do motor' });
  });
});

describe('control', () => {
  it('pause/resume/cancel/dismiss: estados válidos e inválidos (409)', async () => {
    const s = await setup();
    const a = await s.svc.addFile('a.torrent', b64(fileTorrent().buf), EU);
    const conflict = { status: 409, code: 'CONFLICT' };
    await expect(s.svc.control(a.id, 'pause', EU)).rejects.toMatchObject(conflict); // choosing
    await expect(s.svc.control(a.id, 'resume', EU)).rejects.toMatchObject(conflict);
    await expect(s.svc.control(a.id, 'dismiss', EU)).rejects.toMatchObject({
      ...conflict, message: 'Só dá para dispensar um torrent concluído, cancelado ou com erro',
    });
    await s.svc.start(a.id, videoAndSub(a), EU);
    await expect(s.svc.control(a.id, 'resume', EU)).rejects.toMatchObject(conflict); // queued
    expect((await s.svc.control(a.id, 'pause', EU)).state).toBe('paused');
    expect(s.calls('pause')).toEqual([{ method: 'pause', args: [fileTorrent().infoHash] }]);
    await expect(s.svc.control(a.id, 'pause', EU)).rejects.toMatchObject(conflict);
    expect((await s.svc.control(a.id, 'resume', EU)).state).toBe('queued');
    expect(s.calls('resume')).toHaveLength(1);
    await expect(s.svc.control(a.id, 'dismiss', EU)).rejects.toMatchObject(conflict);

    expect((await s.svc.control(a.id, 'cancel', EU)).state).toBe('canceled');
    expect(s.calls('remove')).toEqual([{ method: 'remove', args: [fileTorrent().infoHash, true] }]);
    await expect(s.svc.control(a.id, 'cancel', EU)).rejects.toMatchObject(conflict);
    await expect(s.svc.control(a.id, 'pause', EU)).rejects.toMatchObject(conflict);
    const act = await s.db.activity.findMany({ where: { entityId: a.id, action: 'cancel' } });
    expect(act).toHaveLength(1);
    expect(act[0]).toMatchObject({ entity: 'torrent', actor: ME });

    const d = await s.svc.control(a.id, 'dismiss', EU);
    expect(d.state).toBe('canceled');
    expect(await s.svc.list()).toEqual([]);
    await expect(s.svc.control(a.id, 'dismiss', EU)).rejects.toMatchObject(conflict);
    await expect(s.svc.control(9999, 'pause', EU)).rejects.toMatchObject({ status: 404 });
  });

  it('cancel apaga a pasta e o .torrent', async () => {
    const s = await setup();
    const a = await s.svc.addFile('a.torrent', b64(fileTorrent().buf), EU);
    mkdirSync(path.join(s.dirOf(a.id), 'Filme'), { recursive: true });
    writeFileSync(path.join(s.dirOf(a.id), 'Filme', 'Filme.mkv.part'), 'x');
    const file = `${s.dirOf(a.id)}.torrent`;
    expect(existsSync(file)).toBe(true);
    await s.svc.control(a.id, 'cancel', EU);
    expect(existsSync(s.dirOf(a.id))).toBe(false);
    expect(existsSync(file)).toBe(false);
    expect(existsSync(path.join(s.dataDir, 'torrents'))).toBe(true); // só a pasta do torrent sai
  });

  it('cancel segue mesmo com o motor fora do ar', async () => {
    const s = await setup();
    const a = await s.svc.addMagnet(magnetOf(), EU);
    s.engine.failNext('remove');
    expect((await s.svc.control(a.id, 'cancel', EU)).state).toBe('canceled');
  });

  it('cancel de um failed cujo hash foi readicionado não tira o torrent novo do motor nem apaga a pasta dele, mas apaga as pastas do cancelado', async () => {
    const { s, id, hash, file } = await leftover('failed');
    const novo = await readd(s);
    expect((await s.svc.control(id, 'cancel', EU)).state).toBe('canceled');
    expect(s.calls('remove')).toEqual([]);
    expect(s.engine.downloadDir(hash)).toBe(s.dirOf(novo));
    expect(existsSync(s.dirOf(id))).toBe(false);
    expect(existsSync(file)).toBe(false);
    expect(existsSync(path.join(s.dirOf(novo), 'Filme', 'Filme.mkv.part'))).toBe(true);
  });
});

/**
 * O mesmo .torrent adicionado e iniciado de novo depois que o card velho falhou com o torrent ainda no motor; o card novo já gravou um
 * parcial na pasta onde o motor o baixa. Devolve o id do card novo, com o motor já sem chamadas anotadas.
 */
async function readd(s: Awaited<ReturnType<typeof setup>>) {
  const b = await s.svc.addFile('b.torrent', b64(fileTorrent().buf), EU);
  await s.svc.start(b.id, videoAndSub(b), EU);
  const dir = s.engine.downloadDir(fileTorrent().infoHash);
  mkdirSync(path.join(dir, 'Filme'), { recursive: true });
  writeFileSync(path.join(dir, 'Filme', 'Filme.mkv.part'), 'novo');
  s.engine.calls.length = 0;
  return b.id;
}

/** Um torrent com o que sobra no disco (pasta com um arquivo parcial e o .torrent) no estado dado, o motor já sem chamadas anotadas. */
async function leftover(state: 'failed' | 'canceled' | 'done' | 'downloading' | 'delivering') {
  const s = await setup();
  const a = await s.svc.addFile('a.torrent', b64(fileTorrent().buf), EU);
  await s.svc.start(a.id, videoAndSub(a), EU);
  mkdirSync(path.join(s.dirOf(a.id), 'Filme'), { recursive: true });
  writeFileSync(path.join(s.dirOf(a.id), 'Filme', 'Filme.mkv.part'), 'x');
  const file = `${s.dirOf(a.id)}.torrent`;
  const hash = fileTorrent().infoHash;
  if (state === 'canceled') await s.svc.control(a.id, 'cancel', EU);
  else await s.db.torrent.update({ where: { id: a.id }, data: { state, error: state === 'failed' ? 'Algo falhou' : null } });
  if (state === 'canceled') {
    // o cancel já limpou: o teste quer a sobra, então ela é recriada
    mkdirSync(path.join(s.dirOf(a.id), 'Filme'), { recursive: true });
    writeFileSync(path.join(s.dirOf(a.id), 'Filme', 'Filme.mkv.part'), 'x');
    writeFileSync(file, 'x');
  }
  s.engine.calls.length = 0;
  return { s, id: a.id, hash, file };
}

/** Outra linha ativa com o mesmo info hash (o torrent foi adicionado de novo depois de falhar). */
const addActiveTwin = (s: Awaited<ReturnType<typeof setup>>, hash: string) => {
  const t = new Date();
  return s.db.torrent.create({ data: { infoHash: hash, name: 'Filme', origin: 'file', state: 'downloading', addedBy: ME, createdAt: t, updatedAt: t } });
};

describe('dismiss limpa o que sobrou', () => {
  it('failed: apaga a pasta e o .torrent e tira o torrent do motor com os dados', async () => {
    const { s, id, hash, file } = await leftover('failed');
    const r = await s.svc.control(id, 'dismiss', EU);
    expect(r.state).toBe('failed');
    expect(existsSync(s.dirOf(id))).toBe(false);
    expect(existsSync(file)).toBe(false);
    expect(s.calls('remove')).toEqual([{ method: 'remove', args: [hash, true] }]);
    expect(await s.svc.list()).toEqual([]);
  });

  it('failed: motor que falha no remove não impede o dismiss nem a limpeza das pastas', async () => {
    const { s, id, file } = await leftover('failed');
    s.engine.failNext('remove');
    expect((await s.svc.control(id, 'dismiss', EU)).state).toBe('failed');
    expect(existsSync(s.dirOf(id))).toBe(false);
    expect(existsSync(file)).toBe(false);
  });

  it('canceled: apaga o que sobrou sem chamar o motor (o cancel já o limpou)', async () => {
    const { s, id, file } = await leftover('canceled');
    expect((await s.svc.control(id, 'dismiss', EU)).state).toBe('canceled');
    expect(s.calls('remove')).toEqual([]);
    expect(existsSync(s.dirOf(id))).toBe(false);
    expect(existsSync(file)).toBe(false);
  });

  it('done: os arquivos entregues ficam e o motor não é chamado', async () => {
    const { s, id } = await leftover('done');
    expect((await s.svc.control(id, 'dismiss', EU)).state).toBe('done');
    expect(s.calls('remove')).toEqual([]);
    expect(existsSync(path.join(s.dirOf(id), 'Filme', 'Filme.mkv.part'))).toBe(true);
  });

  it('failed cujo hash foi readicionado: o torrent novo fica no motor, a pasta dele fica e só as pastas do dispensado saem', async () => {
    const { s, id, hash, file } = await leftover('failed');
    const novo = await readd(s);
    expect((await s.svc.control(id, 'dismiss', EU)).state).toBe('failed');
    expect(s.calls('remove')).toEqual([]);
    expect(s.engine.downloadDir(hash)).toBe(s.dirOf(novo));
    expect(existsSync(s.dirOf(id))).toBe(false);
    expect(existsSync(file)).toBe(false);
    expect(existsSync(path.join(s.dirOf(novo), 'Filme', 'Filme.mkv.part'))).toBe(true);
  });

  it('failed com uma linha ativa gravada antes do conserto, que o motor ainda baixa na pasta do dispensado: a pasta fica', async () => {
    const { s, id, hash, file } = await leftover('failed');
    await addActiveTwin(s, hash); // linha antiga: o motor seguiu com a pasta do card velho
    expect((await s.svc.control(id, 'dismiss', EU)).state).toBe('failed');
    expect(s.calls('remove')).toEqual([]);
    expect(existsSync(path.join(s.dirOf(id), 'Filme', 'Filme.mkv.part'))).toBe(true);
    expect(existsSync(file)).toBe(false);
  });

  it('failed com o hash readicionado e o motor sem responder: na dúvida a pasta do dispensado fica', async () => {
    const { s, id } = await leftover('failed');
    await readd(s);
    s.engine.failNext('status');
    expect((await s.svc.control(id, 'dismiss', EU)).state).toBe('failed');
    expect(existsSync(path.join(s.dirOf(id), 'Filme', 'Filme.mkv.part'))).toBe(true);
  });

  it('estado que não é dispensável continua dando 409 e não apaga nada', async () => {
    const { s, id, file } = await leftover('downloading');
    await expect(s.svc.control(id, 'dismiss', EU)).rejects.toMatchObject({ status: 409, code: 'CONFLICT' });
    expect(s.calls('remove')).toEqual([]);
    expect(existsSync(path.join(s.dirOf(id), 'Filme', 'Filme.mkv.part'))).toBe(true);
    expect(existsSync(file)).toBe(true);
  });

  it('failed já dispensado (a atualização não casou): 409 e nada é apagado', async () => {
    const { s, id, file } = await leftover('failed');
    await s.db.torrent.update({ where: { id }, data: { dismissedAt: new Date() } });
    await expect(s.svc.control(id, 'dismiss', EU)).rejects.toMatchObject({ status: 409, code: 'CONFLICT' });
    expect(s.calls('remove')).toEqual([]);
    expect(existsSync(path.join(s.dirOf(id), 'Filme', 'Filme.mkv.part'))).toBe(true);
    expect(existsSync(file)).toBe(true);
  });
});

describe('acompanhamento', () => {
  async function running() {
    const s = await setup();
    const a = await s.svc.addFile('a.torrent', b64(fileTorrent().buf), EU);
    await s.svc.start(a.id, videoAndSub(a), EU);
    s.events.length = 0;
    return { s, id: a.id, hash: fileTorrent().infoHash };
  }

  it('tick: progresso atualiza downloaded e emite torrents:progress', async () => {
    const { s, id, hash } = await running();
    s.engine.advance(hash, 400, 1500, 4);
    await s.svc.tick();
    expect((await s.svc.list())[0]).toMatchObject({ state: 'downloading', downloaded: 400, rate: 1500, peers: 4, etaSeconds: null });
    expect(s.events).toContainEqual({
      event: 'torrents:progress', payload: { torrentId: id, state: 'downloading', downloaded: 400, rate: 1500, peers: 4, etaSeconds: null },
    });
    expect(s.events).toContainEqual({ event: 'torrents:changed', payload: { torrentId: id } });
    s.events.length = 0;
    s.engine.advance(hash, 100);
    await s.svc.tick();
    expect(s.events.map((e) => e.event)).toEqual(['torrents:progress']); // o estado não mudou
    expect((await s.svc.list())[0]!.downloaded).toBe(500);
  });

  it('tick: motor perdeu o torrent → failed com a mensagem', async () => {
    const { s, id, hash } = await running();
    s.engine.drop(hash);
    await s.svc.tick();
    expect((await s.svc.list())[0]).toMatchObject({ id, state: 'failed', error: 'O Transmission perdeu este torrent; adicione de novo', rate: 0 });
    expect(s.events).toContainEqual({ event: 'torrents:changed', payload: { torrentId: id } });
  });

  it('tick: erro do motor → failed com a mensagem dele', async () => {
    const { s, hash } = await running();
    s.engine.fail(hash, 'Sem permissão para gravar');
    await s.svc.tick();
    expect((await s.svc.list())[0]).toMatchObject({ state: 'failed', error: 'Sem permissão para gravar' });
  });

  it('tick: complete → delivering e o motor não é chamado de novo na leitura seguinte', async () => {
    const { s, id, hash } = await running();
    s.engine.advance(hash, 1050);
    s.engine.complete(hash);
    await s.svc.tick();
    expect((await s.svc.list())[0]).toMatchObject({ state: 'delivering', downloaded: 1050 });
    expect(s.deliver).toHaveBeenCalledTimes(1);
    expect(s.deliver).toHaveBeenCalledWith(id);
    const reads = s.calls('status').length;
    await s.svc.tick();
    expect(s.calls('status')).toHaveLength(reads);
    expect(s.deliver).toHaveBeenCalledTimes(1);
  });

  it('tick: pausado no banco e concluído no motor → entrega (sem relógio)', async () => {
    const { s, id, hash } = await running();
    await s.svc.control(id, 'pause', EU);
    s.engine.advance(hash, 1050);
    s.engine.complete(hash);
    await s.svc.tick();
    expect((await s.svc.list())[0]).toMatchObject({ state: 'delivering', downloaded: 1050 });
    expect(s.deliver).toHaveBeenCalledWith(id);
  });

  it('tick: entrega que falha deixa o torrent em failed', async () => {
    const { s, hash } = await running();
    s.deliver.mockRejectedValueOnce(new Error('disco cheio em /srv/segredo'));
    s.engine.complete(hash);
    await s.svc.tick();
    await vi.waitFor(async () => expect((await s.svc.list())[0]).toMatchObject({ state: 'failed', error: 'Falha ao entregar os arquivos' }));
  });

  it('reconcile reata o que o motor ainda tem e falha o resto', async () => {
    const s = await setup();
    const a = await s.svc.addFile('a.torrent', b64(fileTorrent('A').buf), EU);
    const b = await s.svc.addFile('b.torrent', b64(fileTorrent('B').buf), EU);
    await s.svc.start(a.id, videoAndSub(a), EU);
    await s.svc.start(b.id, videoAndSub(b), EU);
    s.engine.advance(fileTorrent('A').infoHash, 100, 500, 2);
    s.engine.drop(fileTorrent('B').infoHash);
    s.events.length = 0;

    const restarted = s.mk(); // a API reiniciou: nada em memória
    await restarted.reconcile();
    const items = await restarted.list();
    expect(items.find((t) => t.id === a.id)).toMatchObject({ state: 'downloading', downloaded: 100, rate: 500, peers: 2 });
    expect(items.find((t) => t.id === b.id)).toMatchObject({ state: 'failed', error: 'O Transmission perdeu este torrent; adicione de novo' });
    expect(s.events).toEqual([]);
  });

  it('committed soma só queued, downloading e paused', async () => {
    const s = await setup();
    const t = new Date();
    const row = (state: string, chosen: number, downloaded: number) =>
      s.db.torrent.create({
        data: { infoHash: `${state}${chosen}`, name: state, origin: 'file', state, chosenSize: BigInt(chosen), downloaded: BigInt(downloaded), addedBy: ME, createdAt: t, updatedAt: t },
      });
    await row('queued', 1000, 0);
    await row('downloading', 1000, 300);
    await row('paused', 500, 100);
    await row('downloading', 100, 400); // passou do escolhido: não conta negativo
    for (const st of ['metadata', 'choosing', 'delivering', 'done', 'failed', 'canceled']) await row(st, 9999, 0);
    expect(await s.svc.committed()).toBe(1000 + 700 + 400);
  });
});

const spin = () => new Promise((r) => setTimeout(r, 20));

describe('concorrência com o motor', () => {
  it('start: o tick no meio da entrega ao motor não marca o torrent como perdido', async () => {
    const s = await setup();
    const a = await s.svc.addFile('a.torrent', b64(fileTorrent().buf), EU);
    const release = s.engine.holdNext('addAndStart');
    const starting = s.svc.start(a.id, videoAndSub(a), EU);
    await vi.waitFor(() => expect(s.calls('addAndStart')).toHaveLength(1));
    await s.svc.tick();
    expect((await s.svc.list())[0]).toMatchObject({ state: 'queued', error: null });
    release();
    expect(await starting).toMatchObject({ state: 'queued', error: null });
    await s.svc.tick();
    expect((await s.svc.list())[0]).toMatchObject({ state: 'queued', error: null });
  });

  it('addMagnet: o tick no meio da busca de metadados não marca o torrent como perdido', async () => {
    const s = await setup();
    const release = s.engine.holdNext('fetchMetadata');
    const adding = s.svc.addMagnet(magnetOf(), EU);
    await vi.waitFor(() => expect(s.calls('fetchMetadata')).toHaveLength(1));
    await s.svc.tick();
    expect((await s.svc.list())[0]).toMatchObject({ state: 'metadata', error: null });
    release();
    await adding;
    await s.svc.tick();
    expect((await s.svc.list())[0]).toMatchObject({ state: 'metadata', error: null });
  });

  it('start × cancel: o cancel espera o start e o motor não fica com download órfão', async () => {
    const s = await setup();
    const a = await s.svc.addFile('a.torrent', b64(fileTorrent().buf), EU);
    const release = s.engine.holdNext('addAndStart');
    const starting = s.svc.start(a.id, videoAndSub(a), EU);
    await vi.waitFor(() => expect(s.calls('addAndStart')).toHaveLength(1));
    const canceling = s.svc.control(a.id, 'cancel', EU);
    await spin();
    expect(s.calls('remove')).toEqual([]); // ainda esperando a vez
    release();
    await starting;
    expect((await canceling).state).toBe('canceled');
    expect(s.calls('remove')).toEqual([{ method: 'remove', args: [fileTorrent().infoHash, true] }]);
    expect(await s.engine.status([fileTorrent().infoHash])).toEqual([]);
    expect((await s.db.torrent.findUnique({ where: { id: a.id } }))!.state).toBe('canceled');
  });

  it('start de magnet que falha não sobrescreve um torrent cancelado', async () => {
    const s = await setup();
    const m = await s.svc.addMagnet(magnetOf(), EU);
    s.engine.setMetadata(HASH, 'Filme', FILM);
    await s.svc.tick();
    const [c] = (await s.svc.list()).filter((x) => x.id === m.id);
    const release = s.engine.holdNext('startWanted');
    s.engine.failNext('startWanted');
    const starting = s.svc.start(m.id, c!.files.filter((f) => f.chosen).map((f) => f.id), EU);
    await vi.waitFor(() => expect(s.calls('startWanted')).toHaveLength(1));
    const canceling = s.svc.control(m.id, 'cancel', EU);
    release();
    await expect(starting).rejects.toMatchObject({ status: 503 });
    await canceling;
    expect((await s.db.torrent.findUnique({ where: { id: m.id } }))!.state).toBe('canceled');
  });

  it('dois start simultâneos de torrents diferentes não passam juntos pelo disco', async () => {
    const s = await setup({ diskStatfs: async () => ({ bsize: 1, blocks: 1500, bavail: 1500 }) });
    const a = await s.svc.addFile('a.torrent', b64(fileTorrent('A').buf), EU);
    const b = await s.svc.addFile('b.torrent', b64(fileTorrent('B').buf), EU);
    const r = await Promise.allSettled([s.svc.start(a.id, videoAndSub(a), EU), s.svc.start(b.id, videoAndSub(b), EU)]);
    expect(r.map((x) => x.status)).toEqual(['fulfilled', 'rejected']);
    expect((r[1] as PromiseRejectedResult).reason).toMatchObject({ status: 507, code: 'INSUFFICIENT_STORAGE' });
    expect(await s.svc.committed()).toBe(1050);
  });

  it('tick × cancel: o cancel feito durante a leitura do motor não é desfeito', async () => {
    const s = await setup();
    const a = await s.svc.addFile('a.torrent', b64(fileTorrent().buf), EU);
    await s.svc.start(a.id, videoAndSub(a), EU);
    const hash = fileTorrent().infoHash;
    s.engine.advance(hash, 1050);
    s.engine.complete(hash);
    s.events.length = 0;
    const release = s.engine.holdNext('status');
    const ticking = s.svc.tick();
    await vi.waitFor(() => expect(s.calls('status')).toHaveLength(1));
    expect((await s.svc.control(a.id, 'cancel', EU)).state).toBe('canceled');
    release();
    await ticking;
    expect((await s.db.torrent.findUnique({ where: { id: a.id } }))!.state).toBe('canceled');
    expect(s.deliver).not.toHaveBeenCalled();
    expect(s.events.filter((e) => e.event === 'torrents:progress')).toEqual([]);
    expect((await s.svc.list())[0]).toMatchObject({ rate: 0, peers: 0 });
  });

  it('pause × tick: a pausa já feita pelo tick não vira 409', async () => {
    const s = await setup();
    const a = await s.svc.addFile('a.torrent', b64(fileTorrent().buf), EU);
    await s.svc.start(a.id, videoAndSub(a), EU);
    // o motor já está em downloading quando o pedido chega com o banco ainda em queued: o tick muda o banco no meio
    s.engine.advance(fileTorrent().infoHash, 10);
    const release = s.engine.holdNext('pause');
    const pausing = s.svc.control(a.id, 'pause', EU);
    await vi.waitFor(() => expect(s.calls('pause')).toHaveLength(1));
    await s.svc.tick(); // queued -> downloading no banco
    release();
    expect((await pausing).state).toBe('paused');
  });

  it('resume × tick: o torrent já levado a downloading pelo tick não vira 409', async () => {
    const s = await setup();
    const a = await s.svc.addFile('a.torrent', b64(fileTorrent().buf), EU);
    await s.svc.start(a.id, videoAndSub(a), EU);
    await s.svc.control(a.id, 'pause', EU); // banco e motor em paused
    const release = s.engine.holdNext('resume');
    const resuming = s.svc.control(a.id, 'resume', EU);
    await vi.waitFor(() => expect(s.calls('resume')).toHaveLength(1));
    // o motor já retomou e baixa: o tick leva paused -> downloading no banco antes de o resume gravar
    s.engine.advance(fileTorrent().infoHash, 10);
    await s.svc.tick();
    expect((await s.db.torrent.findUniqueOrThrow({ where: { id: a.id } })).state).toBe('downloading');
    release();
    expect((await resuming).state).toBe('downloading');
  });

  it('resume × tick: o torrent que o tick já levou a delivering não vira 409', async () => {
    const s = await setup();
    const a = await s.svc.addFile('a.torrent', b64(fileTorrent().buf), EU);
    await s.svc.start(a.id, videoAndSub(a), EU);
    await s.svc.control(a.id, 'pause', EU);
    const release = s.engine.holdNext('resume');
    const resuming = s.svc.control(a.id, 'resume', EU);
    await vi.waitFor(() => expect(s.calls('resume')).toHaveLength(1));
    // o motor retomou e já concluiu: o tick leva paused -> delivering no banco antes de o resume gravar
    s.engine.advance(fileTorrent().infoHash, 1050);
    s.engine.complete(fileTorrent().infoHash);
    await s.svc.tick();
    expect((await s.db.torrent.findUniqueOrThrow({ where: { id: a.id } })).state).toBe('delivering');
    release();
    expect((await resuming).state).toBe('delivering');
  });

  it('resume × tick: o torrent que o tick falhou no meio continua dando 409', async () => {
    const s = await setup();
    const a = await s.svc.addFile('a.torrent', b64(fileTorrent().buf), EU);
    await s.svc.start(a.id, videoAndSub(a), EU);
    await s.svc.control(a.id, 'pause', EU);
    const release = s.engine.holdNext('resume');
    const resuming = s.svc.control(a.id, 'resume', EU);
    const settled = resuming.catch((e: unknown) => e);
    await vi.waitFor(() => expect(s.calls('resume')).toHaveLength(1));
    s.engine.fail(fileTorrent().infoHash, 'Sem permissão para gravar');
    await s.svc.tick(); // erro do motor: paused -> failed
    expect((await s.db.torrent.findUniqueOrThrow({ where: { id: a.id } })).state).toBe('failed');
    release();
    expect(await settled).toMatchObject({ status: 409, code: 'CONFLICT' });
  });
});

describe('guardas de estado (nenhuma ação desfaz o que outra já decidiu)', () => {
  it('tick × cancel: o failed do tick não sobrescreve o cancelado (guarda de estado do fail)', async () => {
    const s = await setup();
    const a = await s.svc.addFile('a.torrent', b64(fileTorrent().buf), EU);
    await s.svc.start(a.id, videoAndSub(a), EU);
    s.engine.drop(fileTorrent().infoHash); // o tick vai dar o torrent como perdido
    const release = s.engine.holdNext('status');
    const ticking = s.svc.tick();
    await vi.waitFor(() => expect(s.calls('status')).toHaveLength(1));
    expect((await s.svc.control(a.id, 'cancel', EU)).state).toBe('canceled');
    release();
    await ticking;
    expect(await s.db.torrent.findUniqueOrThrow({ where: { id: a.id } })).toMatchObject({ state: 'canceled', error: null });
  });

  it('cancel que leu downloading enquanto a entrega fechou done: não sobrescreve done, nem apaga a pasta nem as linhas da Entrada', async () => {
    const s = await setup();
    const seeded = await seedTorrent(s.db, s.dataDir, { videos: ['A.mkv'], state: 'downloading' });
    const stale = staleReads(s.db);
    // o cancel já leu `downloading`; antes de gravar, o poll levou a delivering e a entrega fechou done
    stale.after('findUnique', async () => void (await s.db.torrent.update({ where: { id: seeded.id }, data: { state: 'done' } })));
    await expect(s.mk(stale.db).control(seeded.id, 'cancel', EU)).rejects.toMatchObject({ status: 409, code: 'CONFLICT' });
    expect((await s.db.torrent.findUniqueOrThrow({ where: { id: seeded.id } })).state).toBe('done');
    expect(existsSync(seeded.dir)).toBe(true);
    expect(await s.db.incomingFile.count()).toBe(1);
    expect(s.calls('remove')).toEqual([]);
    expect(await s.db.activity.count({ where: { action: 'cancel' } })).toBe(0);
  });

  it('tick × cancel durante a leitura dos metadados: o cancelado não ressuscita em choosing (guarda de metadata)', async () => {
    const s = await setup();
    const a = await s.svc.addMagnet(magnetOf(), EU);
    s.engine.setMetadata(HASH, 'Filme', FILM);
    const release = s.engine.holdNext('status');
    const ticking = s.svc.tick();
    await vi.waitFor(() => expect(s.calls('status')).toHaveLength(1));
    expect((await s.svc.control(a.id, 'cancel', EU)).state).toBe('canceled');
    release();
    await ticking;
    const row = await s.db.torrent.findUniqueOrThrow({ where: { id: a.id }, include: { files: true } });
    expect(row.state).toBe('canceled');
    expect(row.files).toEqual([]);
    expect(s.calls('pause')).toEqual([]); // nem o motor é pausado de novo
  });

  it('cancel de delivering ou de done → 409 e nada é apagado', async () => {
    for (const state of ['delivering', 'done'] as const) {
      const { s, id, file } = await leftover(state);
      await expect(s.svc.control(id, 'cancel', EU), state).rejects.toMatchObject({ status: 409, code: 'CONFLICT' });
      expect((await s.db.torrent.findUniqueOrThrow({ where: { id } })).state, state).toBe(state);
      expect(s.calls('remove'), state).toEqual([]);
      expect(existsSync(path.join(s.dirOf(id), 'Filme', 'Filme.mkv.part')), state).toBe(true);
      expect(existsSync(file), state).toBe(true);
      await closeApps();
    }
  });

  it('pause e resume de delivering ou de done → 409 e o motor não é chamado', async () => {
    for (const state of ['delivering', 'done'] as const) {
      const { s, id } = await leftover(state);
      for (const action of ['pause', 'resume'] as const)
        await expect(s.svc.control(id, action, EU), `${action} ${state}`).rejects.toMatchObject({ status: 409, code: 'CONFLICT' });
      expect(s.calls('pause')).toEqual([]);
      expect(s.calls('resume')).toEqual([]);
      expect((await s.db.torrent.findUniqueOrThrow({ where: { id } })).state).toBe(state);
      await closeApps();
    }
  });
});

describe('leitura do motor tirada antes de a entrega terminar', () => {
  it('start: o status lido antes do addAndStart terminar não derruba o torrent depois', async () => {
    const s = await setup();
    const a = await s.svc.addFile('a.torrent', b64(fileTorrent().buf), EU);
    const releaseAdd = s.engine.holdNext('addAndStart');
    const starting = s.svc.start(a.id, videoAndSub(a), EU);
    await vi.waitFor(() => expect(s.calls('addAndStart')).toHaveLength(1));
    const releaseStatus = s.engine.holdNext('status');
    const ticking = s.svc.tick();
    await vi.waitFor(() => expect(s.calls('status')).toHaveLength(1));
    releaseAdd();
    expect((await starting).state).toBe('queued');
    releaseStatus();
    await ticking;
    expect(await s.db.torrent.findUnique({ where: { id: a.id } })).toMatchObject({ state: 'queued', error: null });
    expect((await s.engine.status([fileTorrent().infoHash])).map((x) => x.state)).toEqual(['queued']);
  });

  it('start: outra linha do mesmo tick atrasa o laço e o torrent recém-entregue ao motor não é dado como perdido', async () => {
    const s = await setup();
    const other = await s.svc.addMagnet(magnetOf('c'.repeat(40), 'Outro'), EU);
    const a = await s.svc.addFile('a.torrent', b64(fileTorrent().buf), EU);
    s.engine.setMetadata('c'.repeat(40), 'Outro', FILM); // o tick passa o outro para choosing e pausa o motor (await)
    const releaseAdd = s.engine.holdNext('addAndStart');
    const starting = s.svc.start(a.id, videoAndSub(a), EU);
    await vi.waitFor(() => expect(s.calls('addAndStart')).toHaveLength(1));
    const releasePause = s.engine.holdNext('pause');
    const ticking = s.svc.tick();
    await vi.waitFor(() => expect(s.calls('pause')).toHaveLength(1));
    releaseAdd();
    await starting;
    releasePause();
    await ticking;
    const rows = (await s.db.torrent.findMany({ orderBy: { id: 'asc' } })).map((r) => [r.id, r.state, r.error]);
    expect(rows).toEqual([[other.id, 'choosing', null], [a.id, 'queued', null]]);
  });

  it('addMagnet: o status lido antes do fetchMetadata terminar não derruba o torrent depois', async () => {
    const s = await setup();
    const releaseFetch = s.engine.holdNext('fetchMetadata');
    const adding = s.svc.addMagnet(magnetOf(), EU);
    await vi.waitFor(() => expect(s.calls('fetchMetadata')).toHaveLength(1));
    const releaseStatus = s.engine.holdNext('status');
    const ticking = s.svc.tick();
    await vi.waitFor(() => expect(s.calls('status')).toHaveLength(1));
    releaseFetch();
    const m = await adding;
    releaseStatus();
    await ticking;
    expect(await s.db.torrent.findUnique({ where: { id: m.id } })).toMatchObject({ state: 'metadata', error: null });
    expect((await s.engine.status([HASH])).map((x) => x.state)).toEqual(['metadata']);
  });
});

describe('janela entre o INSERT e a resposta do create (MariaDB)', () => {
  it('addMagnet: o tick que vê a linha antes de o create resolver não a dá como perdida', async () => {
    const s = await setup();
    let release!: () => void;
    let inserted!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const insertedP = new Promise<void>((r) => (inserted = r));
    const real = s.db.torrent;
    // o create grava a linha e só resolve quando o teste solta, como uma resposta lenta do banco
    const torrent = new Proxy(real, {
      get(t, q) {
        if (q === 'create')
          return async (arg: Parameters<typeof t.create>[0]) => {
            const row = await t.create(arg);
            inserted();
            await gate;
            return row;
          };
        const v = Reflect.get(t, q, t);
        return typeof v === 'function' ? v.bind(t) : v;
      },
    });
    const db = new Proxy(s.db, {
      get(t, q) {
        if (q === 'torrent') return torrent;
        const v = Reflect.get(t, q, t);
        return typeof v === 'function' ? v.bind(t) : v;
      },
    });
    const svc = createTorrentService({ db, dataDir: s.dataDir, engine: s.engine, disk: s.app.disk, log: s.app.log, emit: () => {} });
    const adding = svc.addMagnet(magnetOf(), EU);
    await insertedP;
    expect(await s.db.torrent.count()).toBe(1); // a linha já está no banco, o motor ainda não foi chamado
    expect(s.calls('fetchMetadata')).toEqual([]);
    await svc.tick();
    release();
    const m = await adding;
    expect(m.state).toBe('metadata');
    expect(await s.db.torrent.findUnique({ where: { id: m.id } })).toMatchObject({ state: 'metadata', error: null });
    expect((await s.engine.status([HASH])).map((x) => x.state)).toEqual(['metadata']);
  });
});

describe('conserto da rodada 1', () => {
  it('tick: metadata com erro do motor → failed', async () => {
    const s = await setup();
    await s.svc.addMagnet(magnetOf(), EU);
    s.engine.fail(HASH, 'Sem rastreador');
    await s.svc.tick();
    expect((await s.svc.list())[0]).toMatchObject({ state: 'failed', error: 'Sem rastreador' });
  });

  it('cancel: erro qualquer do motor não deixa pasta nem .torrent no disco', async () => {
    const s = await setup();
    const a = await s.svc.addFile('a.torrent', b64(fileTorrent().buf), EU);
    mkdirSync(s.dirOf(a.id), { recursive: true });
    vi.spyOn(s.engine, 'remove').mockRejectedValueOnce(new TypeError('falha qualquer'));
    expect((await s.svc.control(a.id, 'cancel', EU)).state).toBe('canceled');
    expect(existsSync(s.dirOf(a.id))).toBe(false);
    expect(existsSync(`${s.dirOf(a.id)}.torrent`)).toBe(false);
  });

  it('start: .torrent que sumiu do disco → failed com mensagem própria', async () => {
    const s = await setup();
    const a = await s.svc.addFile('a.torrent', b64(fileTorrent().buf), EU);
    rmSync(`${s.dirOf(a.id)}.torrent`);
    await expect(s.svc.start(a.id, videoAndSub(a), EU)).rejects.toMatchObject({
      status: 409, message: 'O arquivo .torrent deste torrent sumiu; adicione de novo',
    });
    expect((await s.svc.list())[0]).toMatchObject({ state: 'failed', error: 'O arquivo .torrent deste torrent sumiu; adicione de novo' });
    expect(s.engine.calls).toEqual([]);
  });

  it('addFile: 20000 arquivos entram em lotes e em tempo razoável', async () => {
    const s = await setup();
    const files = Array.from({ length: MAX_FILES }, (_, i) => ({ path: [`d${i % 50}`, `f${i}.mkv`], length: 1 }));
    const { buf } = makeTorrent({ name: 'Grande', files });
    const t0 = Date.now();
    const t = await s.svc.addFile('g.torrent', b64(buf), EU);
    console.info(`addFile 20000 arquivos: ${Date.now() - t0} ms`);
    expect(t.files).toHaveLength(MAX_FILES);
    expect(await s.db.torrentFile.count({ where: { torrentId: t.id } })).toBe(MAX_FILES);
  }, 60_000);

  it('tick: lista do motor com arquivos demais → failed, sem linhas e com remove', async () => {
    const s = await setup();
    const m = await s.svc.addMagnet(magnetOf(), EU);
    s.engine.setMetadata(HASH, 'Enorme', Array.from({ length: MAX_FILES + 1 }, (_, i) => ({ index: i, path: `E/f${i}.mkv`, size: 1 })));
    await s.svc.tick();
    expect((await s.svc.list())[0]).toMatchObject({ id: m.id, state: 'failed', error: 'Torrent com arquivos demais', files: [] });
    expect(await s.db.torrentFile.count()).toBe(0);
    expect(s.calls('remove')).toEqual([{ method: 'remove', args: [HASH, true] }]);
  });

  it('o motor recebe o magnet sem ws, xs e as', async () => {
    const s = await setup();
    const uri = `magnet:?xt=urn:btih:${HASH}&dn=Filme&ws=http%3A%2F%2Finterno%2Fa&xs=http%3A%2F%2Finterno%2Fb&as=http%3A%2F%2Finterno%2Fc&tr=${encodeURIComponent('udp://t.example:80')}`;
    await s.svc.addMagnet(uri, EU);
    expect(s.calls('fetchMetadata')[0]!.args[0]).toBe(`magnet:?xt=urn:btih:${HASH}&dn=Filme&tr=udp%3A%2F%2Ft.example%3A80`);
  });
});
