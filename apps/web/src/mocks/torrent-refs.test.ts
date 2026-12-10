// @vitest-environment jsdom
import { routes, type TitleTorrentRefs, type TorrentLookup } from '@friend-cine/shared';
import { setupServer } from 'msw/node';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { handlers } from './handlers';

const server = setupServer(...handlers);
beforeAll(() => server.listen({ onUnhandledFrame: 'error' }));
afterAll(() => server.close());
afterEach(() => history.replaceState(null, '', '/'));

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
  // `never`: cada teste diz o que espera (a resposta ou o corpo do erro)
  return { status: res.status, data: (res.ok ? (route.response as unknown as { parse: (v: unknown) => unknown }).parse(json) : json) as never };
}
const refsOf = async (id: number) => (await call('getTitleTorrentRefs', { params: { id } })).data as TitleTorrentRefs;
const magnet = (hash: string, dn: string, tr = true) => `magnet:?xt=urn:btih:${hash}&dn=${encodeURIComponent(dn)}${tr ? '&tr=udp%3A%2F%2Ft.exemplo.org%3A1%2Fannounce' : ''}`;
const HASH = 'b'.repeat(40);

describe('referência de torrent simulada: o que a tela vê ao abrir', () => {
  it('série com um pacote ligado (um arquivo não conferido), um episódio recuperado sem rastreadores e episódios sem referência', async () => {
    const d = await refsOf(3);
    expect(d.available).toBe(true);
    const pack = d.refs.find((r) => r.name.includes('S01'))!;
    expect(pack).toMatchObject({ origin: 'magnet', hasTrackers: true });
    expect(pack.links.map((l) => [l.season, l.episode, l.verified])).toEqual([[1, 1, true], [1, 2, true], [1, 3, false]]);
    expect(d.refs.find((r) => r.origin === 'recovered')).toMatchObject({ hasTrackers: false });
    expect(d.unlinked.map((u) => [u.season, u.episode]).slice(0, 1)).toEqual([[1, 4]]);
  });
  it('filme sem referência traz as origens soltas; título inexistente é 404', async () => {
    const d = await refsOf(1);
    expect(d.refs).toEqual([]);
    expect(d.unlinked.map((u) => [u.role, u.season])).toEqual([['custom', null], ['original', null]]);
    expect((await call('getTitleTorrentRefs', { params: { id: 9999 } })).status).toBe(404);
  });
});

describe('referência de torrent simulada: consulta e ligação', () => {
  it('link inválido é 400; pacote traz vídeos de tamanho repetido, a legenda e o sample', async () => {
    expect((await call('lookupTorrentRef', { body: { magnet: 'http://nao.e/magnet' } })).status).toBe(400);
    const r = await call('lookupTorrentRef', { body: { magnet: magnet('a'.repeat(40), 'Serie.Temporada.1') } });
    const l = r.data as TorrentLookup;
    expect(l.files.filter((f) => f.kind === 'video')).toHaveLength(5);
    expect(l.files.filter((f) => f.kind === 'subtitle')).toHaveLength(1);
  });
  it('ligar sem consultar antes é 409', async () => {
    const m = magnet('d'.repeat(40), 'Nunca consultado');
    expect((await call('linkTorrentRef', { params: { id: 2 }, body: { magnet: m, links: [{ sourceId: 1, fileIndex: 0 }] } })).status).toBe(409);
  });
  it('liga pelo tamanho, troca a ligação, recusa origem de outro título e arquivo fora do torrent', async () => {
    const m = magnet(HASH, 'Nave Mae 2023');
    await call('lookupTorrentRef', { body: { magnet: m } });
    const before = await refsOf(2);
    const source = before.unlinked[0]!;
    const ok = (await call('linkTorrentRef', { params: { id: 2 }, body: { magnet: m, links: [{ sourceId: source.sourceId, fileIndex: 0 }] } })).data as TitleTorrentRefs;
    expect(ok.unlinked).toEqual([]);
    expect(ok.refs[0]).toMatchObject({ infoHash: HASH, origin: 'manual', links: [{ sourceId: source.sourceId, verified: true, fileIndex: 0 }] });
    // o sample (60 MB) tem tamanho diferente: a troca fica não conferida
    const swapped = (await call('linkTorrentRef', { params: { id: 2 }, body: { magnet: m, links: [{ sourceId: source.sourceId, fileIndex: 1 }] } })).data as TitleTorrentRefs;
    expect(swapped.refs[0]!.links[0]).toMatchObject({ fileIndex: 1, verified: false });
    expect((await call('linkTorrentRef', { params: { id: 2 }, body: { magnet: m, links: [{ sourceId: (await refsOf(1)).unlinked[0]!.sourceId, fileIndex: 0 }] } })).status).toBe(404);
    expect((await call('linkTorrentRef', { params: { id: 2 }, body: { magnet: m, links: [{ sourceId: source.sourceId, fileIndex: 99 }] } })).status).toBe(400);
  });
  it('editar o link: o mesmo código vale, outro código é 409 com a mensagem; desligar vale uma vez só', async () => {
    const d = await refsOf(3);
    const pack = d.refs.find((r) => r.name.includes('S01'))!;
    const same = magnet(pack.infoHash, pack.name, false);
    const edited = (await call('updateTorrentRef', { params: { id: 3, refId: pack.id }, body: { magnet: same } })).data as TitleTorrentRefs;
    expect(edited.refs.find((r) => r.id === pack.id)).toMatchObject({ hasTrackers: false });
    const other = await call('updateTorrentRef', { params: { id: 3, refId: pack.id }, body: { magnet: magnet('e'.repeat(40), 'Outro') } });
    expect(other.status).toBe(409);
    expect((other.data as { error: { message: string } }).error.message).toBe('É outro torrent; refaça a ligação');
    expect((await call('updateTorrentRef', { params: { id: 1, refId: pack.id }, body: { magnet: same } })).status).toBe(404);
    const first = pack.links[0]!.sourceId;
    expect((await call('unlinkTorrentRef', { params: { id: first } })).status).toBe(200);
    expect((await refsOf(3)).unlinked.map((u) => u.sourceId)).toContain(first);
    expect((await call('unlinkTorrentRef', { params: { id: first } })).status).toBe(404);
  });
});

describe('referência de torrent simulada: cenários', () => {
  it('?torrent=indisponivel: available falso e a consulta responde 503', async () => {
    history.replaceState(null, '', '/?torrent=indisponivel');
    expect((await refsOf(3)).available).toBe(false);
    expect((await call('lookupTorrentRef', { body: { magnet: magnet('f'.repeat(40), 'x') } })).status).toBe(503);
  });
  it('?torrent=semfontes: a consulta estoura o prazo com 504', async () => {
    history.replaceState(null, '', '/?torrent=semfontes');
    const r = await call('lookupTorrentRef', { body: { magnet: magnet('f'.repeat(40), 'x') } });
    expect(r.status).toBe(504);
  });
});
