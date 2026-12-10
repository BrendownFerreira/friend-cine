import { existsSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createTorrentService } from '../../src/torrent/service.js';
import { closeApps, makeApp } from '../catalog/helpers.js';
import { FakeEngine } from './fake-engine.js';
import { makeTorrent } from './helpers.js';

afterEach(closeApps);

const HASH = 'c'.repeat(40);
const EU = { name: 'Ana', accountId: null };
const magnetOf = (hash = HASH) => `magnet:?xt=urn:btih:${hash}&dn=Serie&tr=${encodeURIComponent('http://t.example/a?k=segredo')}&ws=${encodeURIComponent('http://web.example/')}`;
const FILES = [
  { index: 0, path: 'Serie/E01.mkv', size: 1000 },
  { index: 1, path: 'Serie/E01.mkv', size: 900 },
  { index: 2, path: 'Serie/leia.nfo', size: 5 },
  { index: 3, path: 'Serie/E01.srt', size: 50 },
];

async function setup(lookupTimeoutMs = 2000) {
  const t = await makeApp({ scanIntervalMs: 0 }, {});
  const engine = new FakeEngine();
  const events: unknown[] = [];
  const svc = createTorrentService({
    db: t.db, dataDir: t.dataDir, engine, disk: t.app.disk, log: t.app.log, deliver: async () => {}, lookupTimeoutMs,
    emit: (event, payload) => events.push({ event, payload }),
  });
  const calls = (m: string) => engine.calls.filter((c) => c.method === m);
  const probeDir = (hash = HASH) => path.join(t.dataDir, 'torrents', `consulta-${hash}`);
  /** Os metadados chegam assim que o motor recebe o torrent da consulta. */
  const arrive = (files = FILES, hash = HASH) => vi.waitFor(() => engine.setMetadata(hash, 'Serie.S01', files));
  return { ...t, engine, events, svc, calls, probeDir, arrive };
}

describe('lookup pelo banco', () => {
  it('código já baixado responde pelos torrent_files, sem tocar o motor; código desconhecido no lookupCached é nulo', async () => {
    const s = await setup();
    const { buf, infoHash } = makeTorrent({ name: 'Filme', files: [{ path: ['Filme.mkv'], length: 1000 }, { path: ['leia.nfo'], length: 5 }] });
    await s.svc.addFile('f.torrent', buf.toString('base64'), EU);
    s.engine.available = false; // nem precisa do motor
    const expected = {
      infoHash, name: 'Filme',
      files: [{ index: 0, path: 'Filme/Filme.mkv', size: 1000, kind: 'video' }, { index: 1, path: 'Filme/leia.nfo', size: 5, kind: 'other' }],
    };
    expect(await s.svc.lookup(`magnet:?xt=urn:btih:${infoHash.toUpperCase()}`)).toEqual(expected);
    expect(await s.svc.lookupCached(infoHash)).toEqual(expected);
    expect(await s.svc.lookupCached(HASH)).toBeNull();
    expect(s.engine.calls).toEqual([]);
  });

  it('link inválido → 400; motor indisponível sem o código no banco → 503', async () => {
    const s = await setup();
    await expect(s.svc.lookup('http://x')).rejects.toMatchObject({ status: 400 });
    s.engine.available = false;
    await expect(s.svc.lookup(magnetOf())).rejects.toMatchObject({ status: 503, message: 'O torrent não está disponível neste servidor' });
    expect(s.engine.calls).toEqual([]);
  });
});

describe('lookup pelo motor', () => {
  it('entra na pasta da consulta com o link limpo, pausa ao chegar, sai com os dados e apaga a pasta; o resultado fica guardado', async () => {
    const s = await setup();
    const looking = s.svc.lookup(magnetOf());
    await s.arrive();
    const r = await looking;
    expect(r).toEqual({
      infoHash: HASH, name: 'Serie.S01',
      files: [
        { index: 0, path: 'Serie/E01.mkv', size: 1000, kind: 'video' },
        { index: 1, path: 'Serie/E01.mkv\\(repetido 1)', size: 900, kind: 'other' }, // o mesmo uniquePath da Entrada
        { index: 2, path: 'Serie/leia.nfo', size: 5, kind: 'other' },
        { index: 3, path: 'Serie/E01.srt', size: 50, kind: 'subtitle' },
      ],
    });
    expect(s.calls('fetchMetadata')).toEqual([
      { method: 'fetchMetadata', args: [`magnet:?xt=urn:btih:${HASH}&dn=Serie&tr=${encodeURIComponent('http://t.example/a?k=segredo')}`, s.probeDir()] },
    ]);
    expect(s.calls('pause')).toEqual([{ method: 'pause', args: [HASH] }]);
    expect(s.calls('remove')).toEqual([{ method: 'remove', args: [HASH, true] }]);
    expect(existsSync(s.probeDir())).toBe(false);
    expect(await s.db.torrent.count()).toBe(0);
    expect(s.events).toEqual([]);

    s.engine.calls.length = 0;
    expect(await s.svc.lookupCached(HASH)).toEqual(r);
    expect(await s.svc.lookup(magnetOf())).toEqual(r);
    expect(s.engine.calls).toEqual([]);
  });

  it('prazo estourado → 504, o torrent sai do motor com os dados e a pasta some', async () => {
    const s = await setup(100);
    await expect(s.svc.lookup(magnetOf())).rejects.toMatchObject({ status: 504, message: 'O torrent não respondeu a tempo; tente de novo' });
    expect(s.calls('remove')).toEqual([{ method: 'remove', args: [HASH, true] }]);
    expect(existsSync(s.probeDir())).toBe(false);
    expect(await s.svc.lookupCached(HASH)).toBeNull();
    await expect(s.svc.addMagnet(magnetOf(), EU)).resolves.toMatchObject({ state: 'metadata' }); // o código foi liberado
  });

  it('arquivos demais → 400 e o torrent sai do motor', async () => {
    const s = await setup();
    const looking = s.svc.lookup(magnetOf());
    await s.arrive(Array.from({ length: 20001 }, (_, index) => ({ index, path: `S/${index}.mkv`, size: 1 })));
    await expect(looking).rejects.toMatchObject({ status: 400, message: 'Torrent com arquivos demais' });
    expect(s.calls('remove')).toEqual([{ method: 'remove', args: [HASH, true] }]);
  });

  it('código que o motor já tinha (duplicate), sem card ativo dele → 409 que manda reiniciar ou adicionar, e nada é removido', async () => {
    const s = await setup();
    const other = path.join(s.dataDir, 'torrents', '99');
    await s.engine.fetchMetadata(`magnet:?xt=urn:btih:${HASH}`, other);
    s.engine.calls.length = 0;
    await expect(s.svc.lookup(magnetOf())).rejects.toMatchObject({
      status: 409, message: 'O Transmission ainda guarda um torrent antigo deste código e não o soltou; reinicie a API ou adicione-o pela Entrada',
    });
    expect(s.calls('remove')).toEqual([]);
    expect(s.engine.downloadDir(HASH)).toBe(other);
    expect(existsSync(s.probeDir())).toBe(false);
  });

  it('card ativo do mesmo código ainda sem arquivos → 409 sem chamar o motor', async () => {
    const s = await setup();
    await s.svc.addMagnet(magnetOf(), EU);
    s.engine.calls.length = 0;
    await expect(s.svc.lookup(magnetOf())).rejects.toMatchObject({ status: 409 });
    expect(s.engine.calls).toEqual([]);
  });

  it('download do mesmo código pedido durante a consulta é recusado e, depois dela, o novo download não é apagado', async () => {
    const s = await setup();
    const looking = s.svc.lookup(magnetOf());
    await vi.waitFor(() => expect(s.calls('fetchMetadata')).toHaveLength(1));
    const conflict = { status: 409, message: 'Este torrent está sendo consultado agora; tente de novo em um minuto' };
    await expect(s.svc.addMagnet(magnetOf(), EU)).rejects.toMatchObject(conflict);
    await s.arrive();
    await looking;
    const t = await s.svc.addMagnet(magnetOf(), EU);
    expect(s.engine.downloadDir(HASH)).toBe(path.join(s.dataDir, 'torrents', String(t.id)));
    expect((await s.db.torrent.findUniqueOrThrow({ where: { id: t.id } })).state).toBe('metadata');
  });

  it('duas consultas do mesmo link ao mesmo tempo: uma vai ao motor, a outra acha o resultado guardado', async () => {
    const s = await setup();
    const a = s.svc.lookup(magnetOf());
    const b = s.svc.lookup(magnetOf());
    await s.arrive();
    expect(await b).toEqual(await a);
    expect(s.calls('fetchMetadata')).toHaveLength(1);
  });

  it('consulta de outro código com uma em andamento → 409 sem ir ao motor; terminada a primeira, ela vai', async () => {
    const s = await setup();
    const OTHER = 'd'.repeat(40);
    const looking = s.svc.lookup(magnetOf());
    await vi.waitFor(() => expect(s.calls('fetchMetadata')).toHaveLength(1));
    await expect(s.svc.lookup(magnetOf(OTHER))).rejects.toMatchObject({ status: 409, message: 'Já há uma consulta em andamento; tente de novo em um minuto' });
    await s.arrive();
    await looking;
    expect(s.calls('fetchMetadata')).toHaveLength(1);
    const next = s.svc.lookup(magnetOf(OTHER));
    await s.arrive(FILES, OTHER);
    await expect(next).resolves.toMatchObject({ infoHash: OTHER });
  });

  it('.torrent e início de download do mesmo código durante a consulta → 409 e nada é removido', async () => {
    const s = await setup();
    const { buf, infoHash } = makeTorrent({ name: 'Serie', files: [{ path: ['E01.mkv'], length: 1000 }] });
    const looking = s.svc.lookup(magnetOf(infoHash));
    await vi.waitFor(() => expect(s.calls('fetchMetadata')).toHaveLength(1));
    const conflict = { status: 409, message: 'Este torrent está sendo consultado agora; tente de novo em um minuto' };
    await expect(s.svc.addFile('f.torrent', buf.toString('base64'), EU)).rejects.toMatchObject(conflict);
    // card em escolha do mesmo código gravado por fora: com ele antes, a consulta responderia pelo banco
    const now = new Date();
    const row = await s.db.torrent.create({
      data: {
        infoHash, name: 'Serie', origin: 'magnet', state: 'choosing', addedBy: 'Ana', createdAt: now, updatedAt: now,
        files: { create: [{ fileIndex: 0, path: 'Serie/E01.mkv', size: 1000n, kind: 'video', chosen: 1, createdAt: now }] },
      },
      include: { files: true },
    });
    await expect(s.svc.start(row.id, [row.files[0]!.id], EU)).rejects.toMatchObject(conflict);
    expect(s.calls('remove')).toEqual([]);
    expect(s.calls('startWanted')).toEqual([]);
    expect(s.calls('addAndStart')).toEqual([]);
    expect((await s.db.torrent.findUniqueOrThrow({ where: { id: row.id } })).state).toBe('choosing');
    expect(await s.db.torrent.count()).toBe(1);
    await s.arrive(FILES, infoHash);
    await looking;
    expect(s.calls('remove')).toEqual([{ method: 'remove', args: [infoHash, true] }]);
  });

  it('dispensar ou cancelar card com erro do mesmo código durante a consulta não tira do motor o torrent dela; a pasta do card sai', async () => {
    const s = await setup();
    const failed = async () => {
      const t = await s.svc.addMagnet(magnetOf(), EU);
      s.engine.drop(HASH); // o motor perde o torrent: o card fica com erro, sem metadados
      await s.svc.tick();
      mkdirSync(path.join(s.dataDir, 'torrents', String(t.id)), { recursive: true });
      return t.id;
    };
    const a = await failed();
    const b = await failed();
    expect((await s.db.torrent.findMany({ orderBy: { id: 'asc' } })).map((r) => r.state)).toEqual(['failed', 'failed']);
    s.engine.calls.length = 0;
    const looking = s.svc.lookup(magnetOf());
    await vi.waitFor(() => expect(s.calls('fetchMetadata')).toHaveLength(1));
    await s.svc.control(a, 'dismiss', EU);
    await s.svc.control(b, 'cancel', EU);
    expect(s.calls('remove')).toEqual([]);
    for (const id of [a, b]) expect(existsSync(path.join(s.dataDir, 'torrents', String(id)))).toBe(false);
    await s.arrive();
    await expect(looking).resolves.toMatchObject({ infoHash: HASH });
    expect(s.calls('remove')).toEqual([{ method: 'remove', args: [HASH, true] }]);
  });
});

describe('consulta interrompida pela queda da API', () => {
  it('a subida tira do motor o torrent que grava na pasta da consulta e apaga a pasta; o de outra pasta fica; com o motor fora, a pasta fica', async () => {
    const s = await setup();
    const OTHER = 'd'.repeat(40);
    await s.engine.fetchMetadata(`magnet:?xt=urn:btih:${HASH}`, s.probeDir());
    mkdirSync(s.probeDir(), { recursive: true });
    await s.engine.fetchMetadata(`magnet:?xt=urn:btih:${OTHER}`, path.join(s.dataDir, 'torrents', '7')); // um download de verdade
    mkdirSync(s.probeDir(OTHER), { recursive: true }); // a queda veio depois do duplicate
    s.engine.calls.length = 0;
    await s.svc.reconcile();
    expect(s.calls('remove')).toEqual([{ method: 'remove', args: [HASH, true] }]);
    expect(existsSync(s.probeDir())).toBe(false);
    expect(existsSync(s.probeDir(OTHER))).toBe(false);
    expect(s.engine.downloadDir(OTHER)).toBe(path.join(s.dataDir, 'torrents', '7'));

    mkdirSync(s.probeDir(), { recursive: true });
    s.engine.failNext('status');
    await s.svc.reconcile();
    expect(existsSync(s.probeDir())).toBe(true);
  });
});
