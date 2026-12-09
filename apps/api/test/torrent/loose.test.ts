import { existsSync, mkdirSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { SUBTITLE_MAX_BYTES } from '@friend-cine/shared';
import { afterEach, describe, expect, it } from 'vitest';
import { createMedia, type MediaService } from '../../src/media/service.js';
import { settleLeftovers } from '../../src/torrent/leftovers.js';
import { torrentPlugin } from '../../src/torrent/plugin.js';
import { closeApps, makeApp, seedMovie } from '../catalog/helpers.js';
import { FakeEngine } from './fake-engine.js';
import { seedTorrent, SRT } from './seed.js';

afterEach(closeApps);

const LOOSE = '/api/v1/loose-subtitles';

async function setup() {
  const ref = {} as { media: MediaService };
  const t = await makeApp({ scanIntervalMs: 0 });
  await t.app.register(torrentPlugin, {
    engine: new FakeEngine(), pollMs: 0, addSubtitleText: (id, input, actor) => ref.media.addSubtitleText(id, input, actor),
  });
  await t.app.ready();
  ref.media = createMedia({ db: t.db, config: t.app.config, encoder: 'cpu' });
  /** Torrent só de legendas, já concluído: a limpeza as transforma em soltas. */
  const withLoose = async (subs: { path: string; content?: string | null }[]) => {
    const s = await seedTorrent(t.db, t.dataDir, { videos: [], subs });
    await settleLeftovers(t.db, t.dataDir, s.id);
    return s;
  };
  const del = (id: number, headers = t.actorHeaders) => t.app.inject({ method: 'DELETE', url: `${LOOSE}/${id}`, headers });
  const attach = (sourceId: number, body: object) =>
    t.app.inject({ method: 'POST', url: `/api/v1/sources/${sourceId}/loose-subtitle`, headers: t.actorHeaders, payload: body });
  return { ...t, withLoose, del, attach };
}

describe('legendas soltas', () => {
  it('lista com o nome do torrent de origem; sem a linha do torrent, torrentName nulo', async () => {
    const t = await setup();
    const s = await t.withLoose([{ path: 'Filme.pt-BR.srt' }, { path: 'Extra.srt' }]);
    const items = (await t.app.inject({ url: LOOSE, headers: t.actorHeaders })).json().items;
    expect(items).toMatchObject([
      { name: 'Filme.pt-BR.srt', language: 'pt-BR', size: SRT.length, torrentName: 'Pacote' },
      { name: 'Extra.srt', language: 'und', torrentName: 'Pacote' },
    ]);
    expect(Object.keys(items[0]).sort()).toEqual(['createdAt', 'id', 'language', 'name', 'size', 'torrentName']);
    await t.db.torrent.delete({ where: { id: s.id } });
    expect((await t.app.inject({ url: LOOSE, headers: t.actorHeaders })).json().items.map((x: { torrentName: string | null }) => x.torrentName)).toEqual([null, null]);
  });

  it('apagar: some a linha e o arquivo; a pasta sai quando fica vazia e fica enquanto há outra solta', async () => {
    const t = await setup();
    const s = await t.withLoose([{ path: 'A.srt' }, { path: 'B.srt' }]);
    const [a, b] = await t.db.looseSubtitle.findMany({ orderBy: { id: 'asc' } });
    expect((await t.del(a!.id)).json()).toEqual({ ok: true });
    expect(existsSync(s.subs[0]!.abs)).toBe(false);
    expect(existsSync(s.subs[1]!.abs)).toBe(true);
    expect(existsSync(s.dir)).toBe(true);
    expect((await t.del(b!.id)).statusCode).toBe(200);
    expect(existsSync(s.dir)).toBe(false);
    expect(await t.db.looseSubtitle.count()).toBe(0);
  });

  it('apagar: 404 se não existe, 401 sem sessão', async () => {
    const t = await setup();
    const s = await t.withLoose([{ path: 'A.srt' }]);
    const id = (await t.db.looseSubtitle.findFirstOrThrow()).id;
    expect((await t.del(999999)).statusCode).toBe(404);
    expect((await t.del(id, {})).statusCode).toBe(401);
    expect(existsSync(s.subs[0]!.abs)).toBe(true);
  });

  it('apagar linha com caminho que escapa de torrents/: a linha some, o arquivo de fora não', async () => {
    const t = await setup();
    const fora = path.join(t.dataDir, 'fora.srt');
    writeFileSync(fora, SRT);
    const row = await t.db.looseSubtitle.create({ data: { torrentId: null, path: 'torrents/../fora.srt', originalName: 'fora.srt', language: 'und', size: 1, createdAt: new Date() } });
    expect((await t.del(row.id)).statusCode).toBe(200);
    expect(await t.db.looseSubtitle.count()).toBe(0);
    expect(existsSync(fora)).toBe(true);
  });

  it('ligar a uma fonte: a faixa nasce e a solta continua na lista e no disco', async () => {
    const t = await setup();
    const { sourceId } = await seedMovie(t.db);
    const s = await t.withLoose([{ path: 'Filme.pt-BR.srt' }]);
    const loose = await t.db.looseSubtitle.findFirstOrThrow();
    const res = await t.attach(sourceId, { looseId: loose.id, language: 'por', label: 'Português' });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ sourceId, streamIndex: null, language: 'por', label: 'Português', state: 'ready' });
    expect(await t.db.subtitleTrack.count({ where: { sourceId } })).toBe(1);
    expect((await t.app.inject({ url: LOOSE, headers: t.actorHeaders })).json().items).toHaveLength(1);
    expect(existsSync(s.subs[0]!.abs)).toBe(true);
    expect((await t.attach(sourceId, { looseId: loose.id, language: 'por', label: null })).statusCode).toBe(200); // pode ligar de novo
  });

  it('ligar: fonte inexistente e solta inexistente dão 404', async () => {
    const t = await setup();
    const { sourceId } = await seedMovie(t.db);
    await t.withLoose([{ path: 'Filme.srt' }]);
    const loose = await t.db.looseSubtitle.findFirstOrThrow();
    expect((await t.attach(999999, { looseId: loose.id, language: 'por', label: null })).statusCode).toBe(404);
    expect((await t.attach(sourceId, { looseId: 999999, language: 'por', label: null })).statusCode).toBe(404);
    expect(await t.db.subtitleTrack.count()).toBe(0);
  });

  it('ligar: arquivo sumido dá 409 e sem falas dá 400, sem faixa', async () => {
    const t = await setup();
    const { sourceId } = await seedMovie(t.db);
    const s = await t.withLoose([{ path: 'Sumida.srt' }, { path: 'Vazia.srt', content: 'nada aqui' }]);
    const [sumida, vazia] = await t.db.looseSubtitle.findMany({ orderBy: { id: 'asc' } });
    rmSync(s.subs[0]!.abs);
    expect((await t.attach(sourceId, { looseId: sumida!.id, language: 'por', label: null })).statusCode).toBe(409);
    expect((await t.attach(sourceId, { looseId: vazia!.id, language: 'por', label: null })).statusCode).toBe(400);
    expect(await t.db.subtitleTrack.count()).toBe(0);
  });

  it('ligar: caminho da linha fora de torrents/ é recusado e o arquivo de fora não é lido', async () => {
    const t = await setup();
    const { sourceId } = await seedMovie(t.db);
    mkdirSync(path.join(t.dataDir, 'torrents'), { recursive: true });
    writeFileSync(path.join(t.dataDir, 'fora.srt'), SRT);
    for (const p of ['torrents/../fora.srt', 'fora.srt', 'torrents/a\\..\\..\\fora.srt']) {
      const row = await t.db.looseSubtitle.create({ data: { torrentId: null, path: p, originalName: 'fora.srt', language: 'und', size: 1, createdAt: new Date() } });
      const res = await t.attach(sourceId, { looseId: row.id, language: 'por', label: null });
      expect(res.statusCode, p).toBeGreaterThanOrEqual(400);
      expect(res.statusCode, p).toBeLessThan(500);
    }
    expect(await t.db.subtitleTrack.count()).toBe(0);
  });

  describe('travas da leitura', () => {
    const SUMIDA = 'O arquivo da legenda não está mais no servidor';
    /** Uma solta cujo caminho (dentro de torrents/<id>/Pacote) o teste monta como quiser. */
    async function prepare() {
      const t = await setup();
      const { sourceId } = await seedMovie(t.db);
      const s = await seedTorrent(t.db, t.dataDir, { videos: [], subs: [{ path: 'base.srt' }] });
      const pasta = path.join(s.dir, 'Pacote');
      const row = (rel: string) =>
        t.db.looseSubtitle.create({ data: { torrentId: s.id, path: `torrents/${s.id}/Pacote/${rel}`, originalName: path.basename(rel), language: 'und', size: 1, createdAt: new Date() } });
      const vtts = () => (existsSync(path.join(t.dataDir, 'media')) ? readdirSync(path.join(t.dataDir, 'media'), { recursive: true }).filter((f) => String(f).endsWith('.vtt')) : []);
      const tryAttach = async (rel: string) => {
        const r = await row(rel);
        const res = await t.attach(sourceId, { looseId: r.id, language: 'por', label: null });
        return { res, row: r };
      };
      return { ...t, sourceId, pasta, row, vtts, tryAttach };
    }

    it('junção num componente do meio que sai da pasta do torrent: ligar dá 409 e apagar não toca o arquivo de fora', async () => {
      const t = await prepare();
      const fora = path.join(t.dataDir, 'fora');
      mkdirSync(fora);
      writeFileSync(path.join(fora, 'Filme.srt'), SRT);
      symlinkSync(fora, path.join(t.pasta, 'link'), 'junction');
      const { res, row } = await t.tryAttach('link/Filme.srt');
      expect([res.statusCode, res.json().error.message]).toEqual([409, SUMIDA]);
      expect(t.vtts()).toEqual([]);
      expect(await t.db.subtitleTrack.count()).toBe(0);
      expect((await t.del(row.id)).statusCode).toBe(200);
      expect(existsSync(path.join(fora, 'Filme.srt'))).toBe(true);
      expect(await t.db.looseSubtitle.findUnique({ where: { id: row.id } })).toBeNull();
    });

    it('junção para a pasta irmã de nome parecido (torrents/1 e torrents/10): ligar dá 409 e apagar não toca o arquivo da irmã', async () => {
      const t = await prepare();
      const irma = path.join(`${path.dirname(t.pasta)}0`, 'Pacote'); // torrents/<id>0: o nome da pasta do torrent com um dígito a mais
      mkdirSync(irma, { recursive: true });
      writeFileSync(path.join(irma, 'Filme.srt'), SRT);
      symlinkSync(irma, path.join(t.pasta, 'link'), 'junction');
      const { res, row } = await t.tryAttach('link/Filme.srt');
      expect([res.statusCode, res.json().error.message]).toEqual([409, SUMIDA]);
      expect(t.vtts()).toEqual([]);
      expect((await t.del(row.id)).statusCode).toBe(200);
      expect(existsSync(path.join(irma, 'Filme.srt'))).toBe(true);
    });

    it('link simbólico na folha é recusado', async (ctx) => {
      const t = await prepare();
      // o alvo fica DENTRO da pasta do torrent: só a recusa da folha (lstat) o barra, o realpath o deixaria passar
      writeFileSync(path.join(t.pasta, 'real.srt'), SRT);
      try {
        symlinkSync(path.join(t.pasta, 'real.srt'), path.join(t.pasta, 'atalho.srt'), 'file');
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code === 'EPERM') return ctx.skip('sem privilégio para criar link simbólico de arquivo neste sistema');
        throw e;
      }
      const { res } = await t.tryAttach('atalho.srt');
      expect([res.statusCode, res.json().error.message]).toEqual([409, SUMIDA]);
      expect(t.vtts()).toEqual([]);
    });

    it('pasta no lugar do arquivo é recusada', async () => {
      const t = await prepare();
      mkdirSync(path.join(t.pasta, 'pasta.srt'));
      const { res } = await t.tryAttach('pasta.srt');
      expect([res.statusCode, res.json().error.message]).toEqual([409, SUMIDA]);
      expect(t.vtts()).toEqual([]);
    });

    it('arquivo de 2 MB + 1 é recusado antes de ler', async () => {
      const t = await prepare();
      writeFileSync(path.join(t.pasta, 'Grande.srt'), 'x'.repeat(SUBTITLE_MAX_BYTES + 1));
      const { res } = await t.tryAttach('Grande.srt');
      expect([res.statusCode, res.json().error.message]).toEqual([400, 'A legenda passa de 2 MB']);
      expect(t.vtts()).toEqual([]);
    });
  });

  it('as respostas de torrents e de legendas soltas não trazem o caminho do servidor', async () => {
    const t = await setup();
    await t.withLoose([{ path: 'Filme.pt-BR.srt' }]);
    for (const url of ['/api/v1/torrents', LOOSE]) {
      const { payload } = await t.app.inject({ url });
      expect(payload, url).not.toContain('torrents/');
      expect(payload, url).not.toContain(t.dataDir);
    }
  });
});
