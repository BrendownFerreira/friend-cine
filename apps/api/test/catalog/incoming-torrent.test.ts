import { existsSync } from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createMedia, type MediaService } from '../../src/media/service.js';
import { seedTorrent, SRT } from '../torrent/seed.js';
import { closeApps, makeApp } from './helpers.js';

afterEach(closeApps);

const IN = '/api/v1/incoming';

/** Catálogo com a mídia de verdade ligada ao gancho de legendas (a faixa nasce no banco, o texto vai para media/). */
async function setup() {
  const ref = {} as { media: MediaService };
  const t = await makeApp({ scanIntervalMs: 0, hooks: { addSubtitleText: (id, input, actor) => ref.media.addSubtitleText(id, input, actor) } });
  await t.app.ready();
  ref.media = createMedia({ db: t.db, config: t.app.config, encoder: 'cpu' });
  const classify = (incomingId: number, body: object) =>
    t.app.inject({ method: 'POST', url: `${IN}/${incomingId}/classify`, headers: t.actorHeaders, payload: body });
  const movie = (name: string, extra: object = {}) => ({ newTitle: { kind: 'movie', name }, ...extra });
  const tracks = () => t.db.subtitleTrack.findMany({ orderBy: { id: 'asc' } });
  return { ...t, classify, movie, tracks };
}

const TWO = { videos: ['A.2020.mkv', 'B.2021.mkv'] };

describe('listIncoming: torrent e legendas', () => {
  it('arquivo comum: torrent nulo; vídeo de torrent: legendas escolhidas com paired, idioma, tamanho e usedIn', async () => {
    const t = await setup();
    const { insertIncoming, suggestFromFilename } = await import('../../src/catalog/incoming-store.js');
    await insertIncoming(t.db, { path: 'importar/Solto.mkv', originalName: 'Solto.mkv', size: 1, ...suggestFromFilename('Solto.mkv') });
    const s = await seedTorrent(t.db, t.dataDir, {
      videos: ['Serie.S01E01.mkv', 'Serie.S01E02.mkv'],
      subs: [
        { path: 'Serie.S01E01.pt-BR.srt', content: SRT },
        { path: 'Serie.S01E02.por.srt', content: SRT, usedIn: 'T1:E2' },
        { path: 'Serie.S01E01.eng.srt', content: SRT, chosen: false },
      ],
    });
    const items = (await t.app.inject({ url: IN, headers: t.actorHeaders })).json().items;
    expect(items).toHaveLength(3);
    expect(items[0].torrent).toBeNull();
    expect(items[1].torrent).toEqual({
      id: s.id, name: 'Pacote',
      subtitles: [
        { fileId: s.subs[0]!.fileId, name: 'Serie.S01E01.pt-BR.srt', language: 'pt-BR', size: SRT.length, paired: true, usedIn: null },
        { fileId: s.subs[1]!.fileId, name: 'Serie.S01E02.por.srt', language: 'por', size: SRT.length, paired: false, usedIn: 'T1:E2' },
      ],
    });
    expect(items[2].torrent.subtitles.map((x: { paired: boolean }) => x.paired)).toEqual([false, true]);
  });

  it('a resposta não traz o caminho do servidor', async () => {
    const t = await setup();
    await seedTorrent(t.db, t.dataDir, { videos: ['Filme.mkv'], subs: [{ path: 'Filme.srt' }] });
    const text = (await t.app.inject({ url: IN, headers: t.actorHeaders })).payload;
    expect(text).not.toContain('torrents/');
    expect(text).not.toContain(t.dataDir);
  });
});

describe('classifyIncoming com legendas do torrent', () => {
  it('sem subtitleFileIds liga as do par (faixa pronta, sem streamIndex, pt-BR)', async () => {
    const t = await setup();
    const s = await seedTorrent(t.db, t.dataDir, { ...TWO, subs: [{ path: 'A.2020.pt-BR.srt' }, { path: 'B.2021.srt' }] });
    expect((await t.classify(s.videos[0]!.incomingId, t.movie('A'))).statusCode).toBe(200);
    const [only, ...rest] = await t.tracks();
    expect(rest).toHaveLength(0);
    expect(only).toMatchObject({ streamIndex: null, language: 'pt-BR', state: 'ready', format: 'webvtt' });
    expect((await t.db.torrentFile.findUniqueOrThrow({ where: { id: s.subs[0]!.fileId } })).usedIn).toBe('A');
    expect((await t.db.torrentFile.findUniqueOrThrow({ where: { id: s.subs[1]!.fileId } })).usedIn).toBeNull();
  });

  it('com subtitleFileIds liga exatamente essas', async () => {
    const t = await setup();
    const s = await seedTorrent(t.db, t.dataDir, { ...TWO, subs: [{ path: 'A.2020.pt-BR.srt' }, { path: 'B.2021.eng.srt' }] });
    expect((await t.classify(s.videos[0]!.incomingId, t.movie('A', { subtitleFileIds: [s.subs[1]!.fileId] }))).statusCode).toBe(200);
    expect((await t.tracks()).map((x) => x.language)).toEqual(['eng']);
  });

  it('subtitleFileIds vazio não liga nenhuma', async () => {
    const t = await setup();
    const s = await seedTorrent(t.db, t.dataDir, { ...TWO, subs: [{ path: 'A.2020.pt-BR.srt' }] });
    expect((await t.classify(s.videos[0]!.incomingId, t.movie('A', { subtitleFileIds: [] }))).statusCode).toBe(200);
    expect(await t.tracks()).toHaveLength(0);
  });

  it('id repetido liga a legenda uma vez só', async () => {
    const t = await setup();
    const s = await seedTorrent(t.db, t.dataDir, { ...TWO, subs: [{ path: 'A.2020.pt-BR.srt' }] });
    const id = s.subs[0]!.fileId;
    expect((await t.classify(s.videos[0]!.incomingId, t.movie('A', { subtitleFileIds: [id, id] }))).statusCode).toBe(200);
    expect(await t.tracks()).toHaveLength(1);
  });

  it('a mesma legenda serve a dois vídeos do mesmo torrent', async () => {
    const t = await setup();
    const s = await seedTorrent(t.db, t.dataDir, { ...TWO, subs: [{ path: 'A.2020.pt-BR.srt' }] });
    const id = s.subs[0]!.fileId;
    expect((await t.classify(s.videos[0]!.incomingId, t.movie('A'))).statusCode).toBe(200);
    expect((await t.classify(s.videos[1]!.incomingId, t.movie('B', { subtitleFileIds: [id] }))).statusCode).toBe(200);
    const tracks = await t.tracks();
    expect(tracks).toHaveLength(2);
    expect(new Set(tracks.map((x) => x.sourceId)).size).toBe(2);
    expect(await t.db.looseSubtitle.count()).toBe(0); // usada: não vira solta
  });

  it('legenda com arquivo ausente não impede o classify e a faixa não nasce', async () => {
    const t = await setup();
    const s = await seedTorrent(t.db, t.dataDir, { ...TWO, subs: [{ path: 'A.2020.pt-BR.srt', content: null }] });
    expect((await t.classify(s.videos[0]!.incomingId, t.movie('A'))).statusCode).toBe(200);
    expect(await t.tracks()).toHaveLength(0);
    expect(await t.db.source.count()).toBe(1);
    expect((await t.db.torrentFile.findUniqueOrThrow({ where: { id: s.subs[0]!.fileId } })).usedIn).toBeNull();
  });

  it('legenda sem falas não impede o classify', async () => {
    const t = await setup();
    const s = await seedTorrent(t.db, t.dataDir, { ...TWO, subs: [{ path: 'A.2020.pt-BR.srt', content: 'nada aqui' }] });
    expect((await t.classify(s.videos[0]!.incomingId, t.movie('A'))).statusCode).toBe(200);
    expect(await t.tracks()).toHaveLength(0);
  });

  it('used_in: T1:E1 para episódio, o nome do título para filme', async () => {
    const t = await setup();
    const s = await seedTorrent(t.db, t.dataDir, { videos: ['Dark.S01E01.mkv', 'Dark.S01E02.mkv'], subs: [{ path: 'Dark.S01E01.por.srt' }] });
    const res = await t.classify(s.videos[0]!.incomingId, { newTitle: { kind: 'series', name: 'Dark' }, seasonNumber: 1, episodeNumber: 1 });
    expect(res.statusCode).toBe(200);
    expect((await t.db.torrentFile.findUniqueOrThrow({ where: { id: s.subs[0]!.fileId } })).usedIn).toBe('T1:E1');
  });

  it('id que não é legenda deste torrent: 400 e nada muda', async () => {
    const t = await setup();
    const s = await seedTorrent(t.db, t.dataDir, { ...TWO, subs: [{ path: 'A.2020.pt-BR.srt' }, { path: 'Grande.srt', chosen: false }] });
    const other = await seedTorrent(t.db, t.dataDir, { name: 'Outro', videos: ['C.2022.mkv'], subs: [{ path: 'C.srt' }] });
    for (const bad of [other.subs[0]!.fileId, s.videos[1]!.fileId, s.subs[1]!.fileId, 999999]) {
      const res = await t.classify(s.videos[0]!.incomingId, t.movie('A', { subtitleFileIds: [bad] }));
      expect(res.statusCode).toBe(400);
      expect(res.json().error.message).toBe('Legenda que não é deste torrent');
    }
    expect(await t.db.incomingFile.count({ where: { id: s.videos[0]!.incomingId } })).toBe(1);
    expect(await t.db.source.count()).toBe(0);
  });

  it('arquivo comum com subtitleFileIds não vazio: 400; vazio: 200', async () => {
    const t = await setup();
    const { insertIncoming, suggestFromFilename } = await import('../../src/catalog/incoming-store.js');
    const mk = async (n: string) => {
      const { mkdirSync, writeFileSync } = await import('node:fs');
      mkdirSync(path.join(t.dataDir, 'importar'), { recursive: true });
      writeFileSync(path.join(t.dataDir, 'importar', n), 'v');
      return insertIncoming(t.db, { path: `importar/${n}`, originalName: n, size: 1, ...suggestFromFilename(n) });
    };
    expect((await t.classify(await mk('x.mkv'), t.movie('X', { subtitleFileIds: [1] }))).statusCode).toBe(400);
    expect((await t.classify(await mk('y.mkv'), t.movie('Y', { subtitleFileIds: [] }))).statusCode).toBe(200);
  });

  it('ao classificar o último vídeo, as legendas nunca usadas viram soltas e a pasta fica', async () => {
    const t = await setup();
    const s = await seedTorrent(t.db, t.dataDir, { ...TWO, subs: [{ path: 'A.2020.por.srt' }, { path: 'Extra.eng.srt' }] });
    await t.classify(s.videos[0]!.incomingId, t.movie('A'));
    expect(await t.db.looseSubtitle.count()).toBe(0); // ainda há vídeo esperando
    await t.classify(s.videos[1]!.incomingId, t.movie('B'));
    const loose = await t.db.looseSubtitle.findMany();
    expect(loose).toMatchObject([{ torrentId: s.id, originalName: 'Extra.eng.srt', language: 'eng', path: `torrents/${s.id}/Pacote/Extra.eng.srt` }]);
    expect(existsSync(s.subs[1]!.abs)).toBe(true);
  });
});

describe('classifyIncoming: referência do torrent', () => {
  it('pacote: uma referência e uma ligação por arquivo, conferidas pelo tamanho medido no destino', async () => {
    const t = await setup();
    const s = await seedTorrent(t.db, t.dataDir, TWO);
    expect((await t.classify(s.videos[0]!.incomingId, t.movie('A'))).statusCode).toBe(200);
    expect((await t.classify(s.videos[1]!.incomingId, t.movie('B'))).statusCode).toBe(200);
    const refs = await t.db.torrentRef.findMany({ include: { links: { orderBy: { fileIndex: 'asc' } } } });
    expect(refs).toHaveLength(1);
    // torrent antigo sem link guardado: só o código e o nome
    expect(refs[0]).toMatchObject({ infoHash: 'a'.repeat(40), name: 'Pacote', origin: 'file', createdBy: 'Ana', magnet: `magnet:?xt=urn:btih:${'a'.repeat(40)}&dn=Pacote` });
    const sources = await t.db.source.findMany({ orderBy: { id: 'asc' } });
    expect(refs[0]!.links.map((l) => [l.sourceId, l.fileIndex, l.filePath, l.fileSize, l.verified])).toEqual([
      [sources[0]!.id, 0, 'Pacote/A.2020.mkv', 5n, 1],
      [sources[1]!.id, 1, 'Pacote/B.2021.mkv', 5n, 1],
    ]);
  });

  it('arquivo no disco com outro tamanho fica não conferido; usa o link guardado no torrent', async () => {
    const t = await setup();
    const s = await seedTorrent(t.db, t.dataDir, { videos: ['A.2020.mkv'] });
    const magnet = `magnet:?xt=urn:btih:${'a'.repeat(40)}&dn=Pacote&tr=${encodeURIComponent('udp://t.example:1337')}`;
    await t.db.torrent.update({ where: { id: s.id }, data: { magnet, origin: 'magnet' } });
    await t.db.torrentFile.update({ where: { id: s.videos[0]!.fileId }, data: { size: 6n } }); // o disco tem 5 bytes
    expect((await t.classify(s.videos[0]!.incomingId, t.movie('A'))).statusCode).toBe(200);
    expect(await t.db.torrentRef.findFirst()).toMatchObject({ magnet, origin: 'magnet' });
    expect(await t.db.sourceTorrent.findFirst()).toMatchObject({ fileSize: 6n, verified: 0 });
    const acts = JSON.stringify(await t.db.activity.findMany());
    expect(acts).not.toContain('magnet:');
  });

  it('arquivo comum não cria referência', async () => {
    const t = await setup();
    const { insertIncoming, suggestFromFilename } = await import('../../src/catalog/incoming-store.js');
    const { mkdirSync, writeFileSync } = await import('node:fs');
    mkdirSync(path.join(t.dataDir, 'importar'), { recursive: true });
    writeFileSync(path.join(t.dataDir, 'importar', 'x.mkv'), 'v');
    const id = await insertIncoming(t.db, { path: 'importar/x.mkv', originalName: 'x.mkv', size: 1, ...suggestFromFilename('x.mkv') });
    expect((await t.classify(id, t.movie('X'))).statusCode).toBe(200);
    expect(await t.db.torrentRef.count()).toBe(0);
    expect(await t.db.sourceTorrent.count()).toBe(0);
  });
});
