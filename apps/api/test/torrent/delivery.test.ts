import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { Db } from '../../src/db/index.js';
import { settleLeftovers } from '../../src/torrent/leftovers.js';
import type { ImdbMatch } from '../../src/tmdb/client.js';
import { createTorrentService } from '../../src/torrent/service.js';
import { closeApps, makeApp } from '../catalog/helpers.js';
import { FakeEngine } from './fake-engine.js';
import { makeTorrent, waitFor } from './helpers.js';
import { staleReads } from './stale-db.js';

afterEach(closeApps);

const ME = 'Ana';

type Spec = { name: string; files: { path: string[]; length: number }[] };

/** Serviço de verdade (entrega incluída) sobre o motor falso, com os arquivos em DATA_DIR/torrents/<id>/. */
async function setup(find?: (imdbId: string) => Promise<ImdbMatch>) {
  const t = await makeApp({ scanIntervalMs: 0 });
  const engine = new FakeEngine();
  const tmdb = find && { find };
  const mk = (db: Db = t.db) =>
    createTorrentService({ db, dataDir: t.dataDir, engine, disk: t.app.disk, log: t.app.log, emit: () => {}, tmdb });
  const svc = mk();
  const dirOf = (id: number) => path.join(t.dataDir, 'torrents', String(id));

  /** Adiciona, escolhe o que vem liberado, grava os arquivos (menos os de `skip`) e diz ao motor que acabou. Não espera a entrega. */
  async function finish(spec: Spec, o: { skip?: string[]; beforeTick?: (id: number) => Promise<void>; imdbId?: string } = {}) {
    const tor = makeTorrent(spec);
    const added = await svc.addFile('x.torrent', tor.buf.toString('base64'), ME);
    const chosen = added.files.filter((f) => f.chosen && !f.lockedReason).map((f) => f.id);
    await svc.start(added.id, chosen, ME, o.imdbId);
    for (const f of spec.files) {
      if (o.skip?.includes(f.path.join('/'))) continue;
      const abs = path.join(dirOf(added.id), spec.name, ...f.path);
      mkdirSync(path.dirname(abs), { recursive: true });
      writeFileSync(abs, 'x'.repeat(f.length));
    }
    await o.beforeTick?.(added.id);
    engine.complete(tor.infoHash);
    await svc.tick();
    return { id: added.id, hash: tor.infoHash };
  }
  const settled = (id: number) =>
    waitFor(async () => {
      const r = await t.db.torrent.findUnique({ where: { id } });
      return r && (r.state === 'done' || r.state === 'failed') ? r : false;
    });
  const incoming = () => t.db.incomingFile.findMany({ orderBy: { id: 'asc' } });
  return { ...t, engine, svc, mk, dirOf, finish, settled, incoming };
}

const film = (name = 'Filme.2021.1080p.mkv'): Spec => ({ name: 'Filme', files: [{ path: [name], length: 1000 }, { path: ['leia.nfo'], length: 5 }] });

describe('entrega do torrent à Entrada', () => {
  it('entrega um vídeo à Entrada com o caminho dentro de torrents/<id>', async () => {
    const t = await setup();
    const { id } = await t.finish(film());
    expect(await t.settled(id)).toMatchObject({ state: 'done', error: null });
    const rows = await t.incoming();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ path: `torrents/${id}/Filme/Filme.2021.1080p.mkv`, originalName: 'Filme.2021.1080p.mkv', size: 1000n, suggestedKind: 'movie' });
    expect(rows[0]!.suggestion).toMatchObject({ title: 'Filme', year: 2021, season: null, episode: null });
    const files = await t.db.torrentFile.findMany({ where: { torrentId: id, kind: 'video' } });
    expect(files.map((f) => f.incomingId)).toEqual([rows[0]!.id]);
    const acts = await t.db.activity.findMany({ where: { action: { in: ['upload', 'download'] } }, orderBy: { id: 'asc' } });
    expect(acts.map((a) => [a.entity, a.action, a.actor, a.summary])).toEqual([
      ['incoming', 'upload', ME, 'Arquivo "Filme.2021.1080p.mkv" baixado do torrent para a entrada'],
      ['torrent', 'download', ME, 'Torrent baixado: Filme (1000 B)'],
    ]);
    expect(existsSync(path.join(t.dirOf(id), 'Filme', 'Filme.2021.1080p.mkv'))).toBe(true); // o vídeo espera na Entrada, a pasta fica
  });

  it('uma temporada vira um item por episódio', async () => {
    const t = await setup();
    const { id } = await t.finish({
      name: 'Serie',
      files: [1, 2, 3].map((n) => ({ path: ['Serie.S01', `Serie.S01E0${n}.mkv`], length: 100 })),
    });
    await t.settled(id);
    const rows = await t.incoming();
    expect(rows).toHaveLength(3);
    expect(rows.map((r) => r.suggestion)).toMatchObject([1, 2, 3].map((n) => ({ title: 'Serie', season: 1, episode: n })));
    expect(rows.every((r) => r.suggestedKind === 'series' && r.path.startsWith(`torrents/${id}/Serie/Serie.S01/`))).toBe(true);
  });

  // o caso real (produção, 2026-12-08): 13 episódios "01 - Pilot.mp4" num torrent "1ª Temporada"
  const SOA = 'Sons of Anarchy  1ª Temporada (2008) BDRip 720p';
  const CASO = ['01 - Pilot', '02 - Seeds', '03 - Fun Town', '04 - Patch Over', '05 - Giving Back', '06 - AK-51', '07 - Old Bones', '08 - The Pull',
    '09 - Hell Followed', '10 - Better Half', '11 - Capybara', '12 - The Sleep of Babies', '13 - The Revelator'].map((n) => `${n}.mp4`);
  const SERIE = { tmdbId: 1409, tmdbKind: 'tv' as const, name: 'Filhos da Anarquia', originalName: null, year: 2008, overview: null, posterPath: null };

  it('com id de série no início, os episódios chegam como a série, temporada do nome do torrent e episódio do arquivo', async () => {
    const t = await setup(async (imdbId) => ({ imdbId, tmdb: SERIE, season: null, episode: null, episodeName: null }));
    const { id } = await t.finish({ name: SOA, files: CASO.map((n) => ({ path: [n], length: 10 })) }, { imdbId: 'tt1124373' });
    expect(await t.settled(id)).toMatchObject({ state: 'done' });
    const rows = await t.incoming();
    expect(rows).toHaveLength(13);
    expect(rows.every((r) => r.suggestedKind === 'series')).toBe(true);
    expect(rows.map((r) => r.suggestion)).toMatchObject(CASO.map((_, i) => ({ title: 'Filhos da Anarquia', year: 2008, season: 1, episode: i + 1, tmdb: { tmdbId: 1409 } })));
  });

  it('com id de filme no início, todos os vídeos chegam como o filme', async () => {
    const tmdb = { ...SERIE, tmdbId: 7, tmdbKind: 'movie' as const, name: 'Filme' };
    const t = await setup(async (imdbId) => ({ imdbId, tmdb, season: null, episode: null, episodeName: null }));
    const { id } = await t.finish({ name: 'Pacote', files: [{ path: ['01 - Parte.mkv'], length: 10 }, { path: ['Extra.mkv'], length: 10 }] }, { imdbId: 'tt0000007' });
    await t.settled(id);
    const rows = await t.incoming();
    expect(rows.map((r) => [r.suggestedKind, r.suggestion])).toMatchObject([
      ['movie', { title: 'Filme', season: null, episode: null, tmdb: { tmdbId: 7 } }],
      ['movie', { title: 'Filme', season: null, episode: null, tmdb: { tmdbId: 7 } }],
    ]);
  });

  it('o motor foi chamado com remove(hash, false) antes da entrega', async () => {
    const t = await setup();
    let release!: () => void;
    const { id, hash } = await t.finish(film(), { beforeTick: async () => void (release = t.engine.holdNext('remove')) });
    await waitFor(async () => t.engine.calls.some((c) => c.method === 'remove'));
    expect(await t.incoming()).toHaveLength(0); // a entrega espera o motor soltar o torrent
    release();
    expect((await t.settled(id)).state).toBe('done');
    expect(t.engine.calls.filter((c) => c.method === 'remove').map((c) => c.args)).toEqual([[hash, false]]);
    expect(await t.incoming()).toHaveLength(1);
  });

  it('arquivo ausente: o torrent falha e nada entra na Entrada', async () => {
    const t = await setup();
    const { id } = await t.finish(
      { name: 'Dois', files: [{ path: ['A.2020.mkv'], length: 10 }, { path: ['B.2021.mkv'], length: 10 }] },
      { skip: ['B.2021.mkv'] },
    );
    const r = await t.settled(id);
    expect(r).toMatchObject({ state: 'failed', error: 'Arquivo ausente: B.2021.mkv' });
    expect(await t.incoming()).toHaveLength(0);
    expect(await t.db.torrentFile.count({ where: { torrentId: id, incomingId: { not: null } } })).toBe(0);
    expect(await t.db.activity.count({ where: { action: { in: ['upload', 'download'] } } })).toBe(0);
  });

  it('caminho de arquivo que escapa (../fora.mkv gravado no banco) falha sem criar linha', async () => {
    const t = await setup();
    const fora = path.join(t.dataDir, 'torrents', 'fora.mkv');
    const { id } = await t.finish(film(), {
      beforeTick: async (id) => {
        mkdirSync(path.dirname(fora), { recursive: true });
        writeFileSync(fora, 'nao toque');
        await t.db.torrentFile.create({
          data: { torrentId: id, fileIndex: 99, path: '../fora.mkv', size: 9n, kind: 'video', chosen: 1, createdAt: new Date() },
        });
      },
    });
    expect(await t.settled(id)).toMatchObject({ state: 'failed', error: 'Arquivo ausente: fora.mkv' });
    expect(await t.incoming()).toHaveLength(0);
    expect(existsSync(fora)).toBe(true);
    expect(existsSync(path.join(t.dirOf(id), 'Filme', 'Filme.2021.1080p.mkv'))).toBe(true);
  });

  it('só legendas: nenhuma linha na Entrada e as legendas ficam soltas', async () => {
    const t = await setup();
    const { id } = await t.finish({ name: 'Leg', files: [{ path: ['Filme.srt'], length: 50 }] });
    expect((await t.settled(id)).state).toBe('done');
    await waitFor(async () => (await t.db.looseSubtitle.count()) > 0);
    expect(await t.incoming()).toHaveLength(0);
    const subs = await t.db.looseSubtitle.findMany();
    expect(subs).toMatchObject([{ torrentId: id, path: `torrents/${id}/Leg/Filme.srt`, originalName: 'Filme.srt', language: 'und', size: 50 }]);
    expect(existsSync(path.join(t.dirOf(id), 'Leg', 'Filme.srt'))).toBe(true); // a solta ainda precisa do arquivo
  });

  it('o torrent dispensado ainda entrega', async () => {
    const t = await setup();
    const { id } = await t.finish(film(), { beforeTick: async (id) => void (await t.db.torrent.update({ where: { id }, data: { dismissedAt: new Date() } })) });
    expect((await t.settled(id)).state).toBe('done');
    expect(await t.incoming()).toHaveLength(1);
  });

  it('a listagem de torrents conta videosInIncoming', async () => {
    const t = await setup();
    const { id } = await t.finish({ name: 'Dois', files: [{ path: ['A.2020.mkv'], length: 10 }, { path: ['B.2021.mkv'], length: 10 }] });
    await t.settled(id);
    expect((await t.svc.list()).find((x) => x.id === id)?.videosInIncoming).toBe(2);
  });

  it('reiniciar no meio da entrega: o torrent em delivering é entregue uma vez só', async () => {
    const t = await setup();
    const { id } = await t.finish({ name: 'Dois', files: [{ path: ['A.2020.mkv'], length: 10 }, { path: ['B.2021.mkv'], length: 10 }] }, {});
    await t.settled(id);
    await t.db.torrent.update({ where: { id }, data: { state: 'delivering' } }); // queda depois da entrega, antes do estado ser lido
    await t.mk().reconcile();
    await t.mk().reconcile();
    expect(await t.incoming()).toHaveLength(2);
    expect((await t.db.torrent.findUniqueOrThrow({ where: { id } })).state).toBe('done');
    expect(await t.db.activity.count({ where: { action: 'upload' } })).toBe(2);
  });

  it('reiniciar antes de entregar: o reconcile entrega o torrent que ficou em delivering', async () => {
    const t = await setup();
    const { id } = await t.finish(film());
    await t.settled(id);
    await t.db.$transaction([
      t.db.incomingFile.deleteMany(), // volta ao ponto anterior à entrega
      t.db.torrent.update({ where: { id }, data: { state: 'delivering' } }),
    ]);
    await t.mk().reconcile();
    expect(await t.incoming()).toHaveLength(1);
    expect((await t.db.torrent.findUniqueOrThrow({ where: { id } })).state).toBe('done');
  });
});

describe('limpeza do que sobra do torrent', () => {
  it('a limpeza apaga a pasta quando o último vídeo sai e não há solta', async () => {
    const t = await setup();
    const { id } = await t.finish(film());
    await t.settled(id);
    const torrentFile = path.join(t.dataDir, 'torrents', `${id}.torrent`);
    expect(existsSync(torrentFile)).toBe(true);
    await t.db.incomingFile.deleteMany(); // a classificação leva a linha; o incoming_id vira nulo
    await settleLeftovers(t.db, t.dataDir, id);
    expect(existsSync(t.dirOf(id))).toBe(false);
    expect(existsSync(torrentFile)).toBe(false);
    expect(existsSync(path.join(t.dataDir, 'torrents'))).toBe(true); // só a pasta do torrent sai
  });

  it('o classify do último vídeo apaga a pasta do torrent e o .torrent; com dois vídeos a pasta só some no segundo', async () => {
    const t = await setup();
    const classify = async (incomingId: number, name: string) =>
      (await t.app.inject({ method: 'POST', url: `/api/v1/incoming/${incomingId}/classify`, headers: t.actorHeaders, payload: { newTitle: { kind: 'movie', name } } })).statusCode;
    const torrentFile = (id: number) => path.join(t.dataDir, 'torrents', `${id}.torrent`);

    const one = await t.finish(film());
    await t.settled(one.id);
    expect(existsSync(t.dirOf(one.id))).toBe(true);
    expect(await classify((await t.incoming())[0]!.id, 'Filme')).toBe(200);
    expect(existsSync(t.dirOf(one.id))).toBe(false);
    expect(existsSync(torrentFile(one.id))).toBe(false);

    const two = await t.finish({ name: 'Dois', files: [{ path: ['A.2020.mkv'], length: 10 }, { path: ['B.2021.mkv'], length: 10 }] });
    await t.settled(two.id);
    const [a, b] = await t.incoming();
    expect(await classify(a!.id, 'A')).toBe(200);
    expect(existsSync(t.dirOf(two.id))).toBe(true);
    expect(existsSync(torrentFile(two.id))).toBe(true);
    expect(await classify(b!.id, 'B')).toBe(200);
    expect(existsSync(t.dirOf(two.id))).toBe(false);
    expect(existsSync(torrentFile(two.id))).toBe(false);
  });

  it('a limpeza mantém a pasta enquanto há vídeo esperando ou legenda solta', async () => {
    const t = await setup();
    const a = await t.finish(film());
    await t.settled(a.id);
    await settleLeftovers(t.db, t.dataDir, a.id);
    expect(existsSync(t.dirOf(a.id))).toBe(true); // vídeo esperando

    const b = await t.finish({ name: 'Mix', files: [{ path: ['Mix.2019.mkv'], length: 10 }, { path: ['Mix.srt'], length: 5 }] });
    await t.settled(b.id);
    await t.db.incomingFile.deleteMany({ where: { path: { startsWith: `torrents/${b.id}/` } } });
    await settleLeftovers(t.db, t.dataDir, b.id);
    expect(await t.db.looseSubtitle.count({ where: { torrentId: b.id } })).toBe(1);
    expect(existsSync(t.dirOf(b.id))).toBe(true); // legenda solta
    expect(existsSync(path.join(t.dirOf(b.id), 'Mix', 'Mix.srt'))).toBe(true);
  });

  it('a limpeza não apaga torrent que não está concluído', async () => {
    const t = await setup();
    const { id } = await t.finish(film(), {});
    await t.settled(id);
    // estado antes de esvaziar a Entrada: a limpeza que a entrega dispara em segundo plano pode ler entre os dois
    await t.db.torrent.update({ where: { id }, data: { state: 'failed' } });
    await t.db.incomingFile.deleteMany();
    await settleLeftovers(t.db, t.dataDir, id);
    expect(existsSync(t.dirOf(id))).toBe(true);
  });

  it('settleLeftovers é idempotente', async () => {
    const t = await setup();
    const { id } = await t.finish({ name: 'Mix', files: [{ path: ['Mix.srt'], length: 5 }] });
    await t.settled(id);
    await settleLeftovers(t.db, t.dataDir, id);
    await settleLeftovers(t.db, t.dataDir, id);
    expect(await t.db.looseSubtitle.count({ where: { torrentId: id } })).toBe(1);
    await settleLeftovers(t.db, t.dataDir, 999999); // torrent inexistente: nada acontece
  });

  it('a limpeza não transforma em solta a legenda com used_in e usa o idioma do nome', async () => {
    const t = await setup();
    const { id } = await t.finish({
      name: 'Mix',
      files: [{ path: ['Mix.2019.mkv'], length: 10 }, { path: ['Usada.pt-BR.srt'], length: 5 }, { path: ['Livre.eng.srt'], length: 5 }],
    });
    await t.settled(id);
    await t.db.torrentFile.updateMany({ where: { torrentId: id, path: { endsWith: 'Usada.pt-BR.srt' } }, data: { usedIn: 'T1:E1' } });
    await t.db.incomingFile.deleteMany();
    await settleLeftovers(t.db, t.dataDir, id);
    const loose = await t.db.looseSubtitle.findMany({ where: { torrentId: id } });
    expect(loose.map((s) => [s.originalName, s.language])).toEqual([['Livre.eng.srt', 'eng']]);
  });
});

describe('guardas da entrega', () => {
  /** Torrent em `delivering` montado à mão, com o vídeo no disco e sem linha na Entrada. */
  async function delivering() {
    const t = await setup();
    const now = new Date();
    const { id } = await t.db.torrent.create({
      data: { infoHash: 'd'.repeat(40), name: 'Filme', origin: 'file', state: 'delivering', chosenSize: 1000n, addedBy: ME, createdAt: now, updatedAt: now },
    });
    await t.db.torrentFile.create({ data: { torrentId: id, fileIndex: 0, path: 'Filme/Filme.2021.mkv', size: 1000n, kind: 'video', chosen: 1, createdAt: now } });
    const abs = path.join(t.dirOf(id), 'Filme', 'Filme.2021.mkv');
    mkdirSync(path.dirname(abs), { recursive: true });
    writeFileSync(abs, 'x'.repeat(1000));
    return { t, id };
  }
  const untouched = async (t: Awaited<ReturnType<typeof setup>>, id: number, state: string) => {
    expect(await t.db.incomingFile.count()).toBe(0);
    expect((await t.db.torrentFile.findFirstOrThrow({ where: { torrentId: id } })).incomingId).toBeNull();
    expect(await t.db.activity.count({ where: { action: { in: ['upload', 'download'] } } })).toBe(0);
    expect(await t.db.torrent.findUniqueOrThrow({ where: { id } })).toMatchObject({ state, error: 'x' });
  };

  it('o torrent que já saiu de delivering quando a entrega começa não é tocado: o motor nem é chamado', async () => {
    const { t, id } = await delivering();
    await t.db.torrent.update({ where: { id }, data: { error: 'x' } });
    const stale = staleReads(t.db);
    // o reconcile leu a lista de `delivering`; antes de a entrega ler a linha, outro caminho a levou a failed
    stale.after('findMany', async () => void (await t.db.torrent.update({ where: { id }, data: { state: 'failed' } })), 2);
    await t.mk(stale.db).reconcile();
    expect(t.engine.calls.filter((c) => c.method === 'remove')).toEqual([]);
    await untouched(t, id, 'failed');
  });

  it('o torrent que saiu de delivering depois de a entrega ler a linha: a transação desfaz tudo (trava Gone)', async () => {
    const { t, id } = await delivering();
    await t.db.torrent.update({ where: { id }, data: { error: 'x' } });
    const stale = staleReads(t.db);
    stale.after('findUnique', async () => void (await t.db.torrent.update({ where: { id }, data: { state: 'failed' } })));
    await t.mk(stale.db).reconcile();
    await untouched(t, id, 'failed');
  });
});
