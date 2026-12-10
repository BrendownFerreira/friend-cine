import { routes, type TorrentLookup } from '@friend-cine/shared';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { torrentRefRoutes } from '../../src/torrent/refs-routes.js';
import { accountSession } from '../auth.helpers.js';
import { closeApps, makeApp, seedEpisode, seedMovie } from '../catalog/helpers.js';

afterEach(closeApps);

const H = 'b'.repeat(40);
const SECRET = 'chave-secreta';
const MAGNET = `magnet:?xt=urn:btih:${H}&dn=Pacote&tr=${encodeURIComponent(`https://t.example/announce?passkey=${SECRET}`)}`;
const LOOKUP: TorrentLookup = {
  infoHash: H, name: 'Pacote.S01',
  files: [
    { index: 0, path: 'Pacote.S01/E01.mkv', size: 3, kind: 'video' },
    { index: 1, path: 'Pacote.S01/E02.mkv', size: 4, kind: 'video' },
    { index: 2, path: 'Pacote.S01/E03.mkv', size: 9, kind: 'video' },
    { index: 3, path: 'Pacote.S01/E01.srt', size: 3, kind: 'subtitle' },
  ],
};
const at = (p: string, ...ids: number[]) => ids.reduce((s, id) => s.replace(/:\w+/, String(id)), p);

/** Série com três episódios; o arquivo de cada origem no disco tem o tamanho dado (o `size` do banco fica 1, como o do seed). */
async function setup(o: { cached?: boolean } = {}) {
  const t = await makeApp({ scanIntervalMs: 0 });
  const cache = new Map<string, TorrentLookup>(o.cached === false ? [] : [[H, LOOKUP]]);
  const lookups: string[] = [];
  torrentRefRoutes(t.app, {
    available: true,
    lookup: async (m) => {
      lookups.push(m);
      return LOOKUP;
    },
    lookupCached: async (h) => cache.get(h) ?? null,
  });
  const e1 = await seedEpisode(t.db, { episode: 1 });
  const e2 = await seedEpisode(t.db, { titleId: e1.titleId, episode: 2 });
  const e3 = await seedEpisode(t.db, { titleId: e1.titleId, episode: 3 });
  const sources = [e1.sourceId!, e2.sourceId!, e3.sourceId!];
  const sizes = [3, 4, 1];
  for (const [i, id] of sources.entries()) {
    const { path: rel } = await t.db.source.findUniqueOrThrow({ where: { id } });
    mkdirSync(path.dirname(path.join(t.dataDir, rel)), { recursive: true });
    writeFileSync(path.join(t.dataDir, rel), 'x'.repeat(sizes[i]!));
  }
  const titleId = e1.titleId;
  const link = (links: { sourceId: number; fileIndex: number }[], id = titleId, headers = t.actorHeaders, magnet = MAGNET) =>
    t.app.inject({ method: 'POST', url: at(routes.linkTorrentRef.path, id), headers, payload: { magnet, links } });
  const view = async () => routes.getTitleTorrentRefs.response.parse((await t.app.inject({ url: at(routes.getTitleTorrentRefs.path, titleId), headers: t.actorHeaders })).json());
  return { ...t, titleId, sources, link, view, lookups };
}

describe('rotas da referência de torrent', () => {
  it('ligar sem consulta guardada → 409 e nada gravado', async () => {
    const t = await setup({ cached: false });
    const res = await t.link([{ sourceId: t.sources[0]!, fileIndex: 0 }]);
    expect(res.statusCode).toBe(409);
    expect(res.json().error.message).toBe('Consulte o link de novo');
    expect(res.payload).not.toContain(SECRET);
    expect(await t.db.torrentRef.count()).toBe(0);
  });

  it('pacote: uma referência com várias ligações; conferido pelo tamanho medido, tamanho diferente fica não conferido', async () => {
    const t = await setup();
    const res = await t.link([{ sourceId: t.sources[0]!, fileIndex: 0 }, { sourceId: t.sources[1]!, fileIndex: 1 }, { sourceId: t.sources[2]!, fileIndex: 2 }]);
    expect(res.statusCode).toBe(200);
    const v = routes.linkTorrentRef.response.parse(res.json());
    expect(v.available).toBe(true);
    expect(v.unlinked).toEqual([]);
    expect(v.refs).toHaveLength(1);
    expect(v.refs[0]).toMatchObject({ infoHash: H, name: 'Pacote.S01', origin: 'manual', hasTrackers: true, createdBy: 'Ana' });
    expect(v.refs[0]!.magnet).toContain(SECRET); // o link completo só sai nas rotas de torrent.manage
    expect(v.refs[0]!.links.map((l) => [l.episode, l.fileIndex, l.filePath, l.fileSize, l.sourceSize, l.verified])).toEqual([
      [1, 0, 'Pacote.S01/E01.mkv', 3, 1, true],
      [2, 1, 'Pacote.S01/E02.mkv', 4, 1, true],
      [3, 2, 'Pacote.S01/E03.mkv', 9, 1, false], // o disco tem 1 byte
    ]);
    expect(await t.db.torrentRef.count()).toBe(1);
    expect(await t.view()).toEqual(v);
  });

  it('origem já ligada é trocada (uma ligação por origem)', async () => {
    const t = await setup();
    await t.link([{ sourceId: t.sources[0]!, fileIndex: 0 }]);
    const v = routes.linkTorrentRef.response.parse((await t.link([{ sourceId: t.sources[0]!, fileIndex: 1 }])).json());
    expect(v.refs[0]!.links).toHaveLength(1);
    expect(v.refs[0]!.links[0]).toMatchObject({ fileIndex: 1, verified: false });
    expect(await t.db.sourceTorrent.count()).toBe(1);
  });

  it('origem de outro título → 404 e nada gravado; arquivo que não é do torrent → 400', async () => {
    const t = await setup();
    const other = await seedMovie(t.db, { name: 'Outro' });
    const res = await t.link([{ sourceId: t.sources[0]!, fileIndex: 0 }, { sourceId: other.sourceId, fileIndex: 1 }]);
    expect(res.statusCode).toBe(404);
    expect(res.json().error.message).toBe('Fonte não encontrada');
    expect(await t.db.torrentRef.count()).toBe(0);
    expect((await t.link([{ sourceId: t.sources[0]!, fileIndex: 7 }])).statusCode).toBe(400);
    expect((await t.link([{ sourceId: t.sources[0]!, fileIndex: 0 }], 9999)).statusCode).toBe(404);
  });

  it('arquivo do torrent que não é vídeo → 400 e nada gravado', async () => {
    const t = await setup();
    const res = await t.link([{ sourceId: t.sources[0]!, fileIndex: 3 }]);
    expect(res.statusCode).toBe(400);
    expect(res.json().error.message).toBe('Escolha um arquivo de vídeo do torrent');
    expect(await t.db.torrentRef.count()).toBe(0);
  });

  it('referência sem rastreadores ganha o link completo ao ligar de novo; ligar sem rastreadores não apaga os guardados', async () => {
    const t = await setup();
    const bare = `magnet:?xt=urn:btih:${H}&dn=Pacote`;
    const one = [{ sourceId: t.sources[0]!, fileIndex: 0 }];
    const first = routes.linkTorrentRef.response.parse((await t.link(one, t.titleId, t.actorHeaders, bare)).json());
    expect(first.refs[0]).toMatchObject({ magnet: bare, hasTrackers: false });
    await t.db.torrentRef.updateMany({ data: { updatedAt: new Date(0) } });
    const full = routes.linkTorrentRef.response.parse((await t.link(one)).json());
    expect(full.refs[0]).toMatchObject({ hasTrackers: true });
    expect(full.refs[0]!.magnet).toContain(SECRET);
    expect(Date.parse(full.refs[0]!.updatedAt)).toBeGreaterThan(0);
    const again = routes.linkTorrentRef.response.parse((await t.link(one, t.titleId, t.actorHeaders, bare)).json());
    expect(again.refs[0]).toMatchObject({ magnet: full.refs[0]!.magnet, hasTrackers: true });
    expect(await t.db.torrentRef.count()).toBe(1);
  });

  it('trocar link: outro código → 409; mesmo código troca rastreadores e nome', async () => {
    const t = await setup();
    const { refs: [ref] } = routes.linkTorrentRef.response.parse((await t.link([{ sourceId: t.sources[0]!, fileIndex: 0 }])).json());
    const patch = (magnet: string, titleId = t.titleId) =>
      t.app.inject({ method: 'PATCH', url: at(routes.updateTorrentRef.path, titleId, ref!.id), headers: t.actorHeaders, payload: { magnet } });
    const other = await patch(`magnet:?xt=urn:btih:${'c'.repeat(40)}&dn=X`);
    expect(other.statusCode).toBe(409);
    expect(other.json().error.message).toBe('É outro torrent; refaça a ligação');
    const ok = await patch(`magnet:?xt=urn:btih:${H}&dn=Novo%20nome`);
    expect(ok.statusCode).toBe(200);
    expect(routes.updateTorrentRef.response.parse(ok.json()).refs[0]).toMatchObject({ name: 'Novo nome', hasTrackers: false, magnet: `magnet:?xt=urn:btih:${H}&dn=Novo%20nome` });
    const outro = await seedMovie(t.db, { name: 'Outro' });
    expect((await patch(MAGNET, outro.titleId)).statusCode).toBe(404); // a referência não é desse título
  });

  it('desligar e apagar a origem tiram a ligação e mantêm a referência', async () => {
    const t = await setup();
    await t.link([{ sourceId: t.sources[0]!, fileIndex: 0 }, { sourceId: t.sources[1]!, fileIndex: 1 }]);
    const del = await t.app.inject({ method: 'DELETE', url: at(routes.unlinkTorrentRef.path, t.sources[0]!), headers: t.actorHeaders });
    expect(del.statusCode).toBe(200);
    expect((await t.app.inject({ method: 'DELETE', url: at(routes.unlinkTorrentRef.path, t.sources[0]!), headers: t.actorHeaders })).statusCode).toBe(404);
    await t.db.source.delete({ where: { id: t.sources[1]! } });
    expect(await t.db.sourceTorrent.count()).toBe(0);
    expect(await t.db.torrentRef.count()).toBe(1);
    const v = await t.view();
    expect(v.refs).toEqual([]);
    expect(v.unlinked.map((u) => u.sourceId)).toEqual([t.sources[0], t.sources[2]]);
  });

  it('a atividade leva código e nome, nunca o link; TitleDetail não traz o link', async () => {
    const t = await setup();
    const { refs: [ref] } = routes.linkTorrentRef.response.parse((await t.link([{ sourceId: t.sources[0]!, fileIndex: 0 }])).json());
    await t.app.inject({ method: 'PATCH', url: at(routes.updateTorrentRef.path, t.titleId, ref!.id), headers: t.actorHeaders, payload: { magnet: MAGNET } });
    await t.app.inject({ method: 'DELETE', url: at(routes.unlinkTorrentRef.path, t.sources[0]!), headers: t.actorHeaders });
    const acts = await t.db.activity.findMany({ where: { OR: [{ entity: 'source' }, { entity: 'title', action: 'update' }] }, orderBy: { id: 'asc' } });
    expect(acts.map((a) => [a.entity, a.action])).toEqual([['source', 'update'], ['title', 'update'], ['source', 'update']]);
    expect(acts[0]!.after).toEqual({ infoHash: H, name: 'Pacote.S01' });
    const text = JSON.stringify(acts);
    expect(text).not.toContain('magnet:');
    expect(text).not.toContain(SECRET);
    expect(text).not.toContain('t.example');
    await t.link([{ sourceId: t.sources[0]!, fileIndex: 0 }]);
    const detail = await t.app.inject({ url: at(routes.getTitle.path, t.titleId), headers: t.actorHeaders });
    expect(detail.statusCode).toBe(200);
    expect(detail.payload).not.toContain('magnet:');
    expect(detail.payload).not.toContain(SECRET);
  });

  it('consulta repassa ao serviço', async () => {
    const t = await setup();
    const res = await t.app.inject({ method: 'POST', url: routes.lookupTorrentRef.path, headers: t.actorHeaders, payload: { magnet: MAGNET } });
    expect(routes.lookupTorrentRef.response.parse(res.json())).toEqual(LOOKUP);
    expect(t.lookups).toEqual([MAGNET]);
  });

  it('sem torrent.manage → 403 em todas', async () => {
    const t = await setup();
    const outra = await accountSession(t.app, t.db, { permissions: ['catalog.write', 'incoming.manage'] });
    const calls = [
      { method: 'GET' as const, url: at(routes.getTitleTorrentRefs.path, t.titleId) },
      { method: 'POST' as const, url: routes.lookupTorrentRef.path, payload: { magnet: MAGNET } },
      { method: 'POST' as const, url: at(routes.linkTorrentRef.path, t.titleId), payload: { magnet: MAGNET, links: [{ sourceId: t.sources[0]!, fileIndex: 0 }] } },
      { method: 'PATCH' as const, url: at(routes.updateTorrentRef.path, t.titleId, 1), payload: { magnet: MAGNET } },
      { method: 'DELETE' as const, url: at(routes.unlinkTorrentRef.path, t.sources[0]!) },
    ];
    for (const c of calls) expect((await t.app.inject({ ...c, headers: outra.headers })).statusCode, c.url).toBe(403);
    expect(await t.db.torrentRef.count()).toBe(0);
    expect(t.lookups).toEqual([]);
  });
});
