// Referência de torrent simulada (rotas getTitleTorrentRefs, lookupTorrentRef, linkTorrentRef, updateTorrentRef, unlinkTorrentRef).
// Estado em memória sobre as origens das fixtures. `?torrent=indisponivel` desliga a consulta; `?torrent=semfontes` faz a consulta estourar o prazo.
import type { TitleTorrentRefs, TorrentLookup, TorrentRef } from '@friend-cine/shared';
import { fixtures } from './fixtures';
import { MockFail } from './torrents';

type Ref = Omit<TorrentRef, 'links' | 'hasTrackers'>;
type Link = { sourceId: number; refId: number; fileIndex: number; filePath: string; fileSize: number; verified: boolean };

const BTIH = /^urn:btih:([0-9a-f]{40}|[a-z2-7]{32})$/i;

const refs: Ref[] = [];
const links: Link[] = [];
const looked = new Map<string, TorrentLookup>(); // a consulta que o `link` exige, por código
const flag = () => new URLSearchParams(globalThis.location?.search ?? '').get('torrent');
const stamp = () => new Date().toISOString();

function parse(magnet: string) {
  const bad = (why: string) => new MockFail('VALIDATION', `Link magnético inválido: ${why}`, 400);
  if (!/^magnet:\?/i.test(magnet)) throw bad('ele precisa começar com magnet:?');
  const params = new URLSearchParams(magnet.slice(magnet.indexOf('?') + 1));
  const hash = params.getAll('xt').map((x) => BTIH.exec(x)?.[1]).find(Boolean);
  if (!hash) throw bad('falta o código do torrent (xt=urn:btih:…)');
  const infoHash = hash.toLowerCase();
  return { infoHash, name: params.get('dn')?.trim() || `Torrent ${infoHash.slice(0, 8)}`, hasTrackers: params.getAll('tr').length > 0 };
}

const sourcesOf = (titleId: number) =>
  fixtures.playables.filter((p) => p.playable.titleId === titleId).flatMap((p) => p.sources.map((s) => ({ s, p })));
type Own = ReturnType<typeof sourcesOf>[number];
const place = ({ s, p }: Own) => ({
  sourceId: s.id, playableId: p.playable.id, role: s.role, slot: s.slot, season: p.episode?.seasonNumber ?? null, episode: p.episode?.number ?? null,
});

export function refsOf(titleId: number): TitleTorrentRefs {
  const own = sourcesOf(titleId);
  const mine = own.flatMap((o) => links.filter((l) => l.sourceId === o.s.id).map((l) => ({ o, l })));
  return {
    available: flag() !== 'indisponivel',
    refs: refs
      .filter((r) => mine.some((m) => m.l.refId === r.id))
      .map((r) => ({
        ...r,
        hasTrackers: parse(r.magnet).hasTrackers,
        links: mine.filter((m) => m.l.refId === r.id).map(({ o, l }) => ({ ...place(o), fileIndex: l.fileIndex, filePath: l.filePath, fileSize: l.fileSize, sourceSize: o.s.size, verified: l.verified })),
      })),
    unlinked: own.filter((o) => !links.some((l) => l.sourceId === o.s.id)).map((o) => ({ ...place(o), size: o.s.size })),
  };
}

/** Os arquivos que o simulado "acha" no torrent: um pacote (nome com temporada) tem quatro episódios, de tamanhos repetidos e um diferente; o resto, um filme. */
export function lookupRef(magnet: string): TorrentLookup {
  const { infoHash, name } = parse(magnet);
  if (flag() === 'indisponivel') throw new MockFail('TORRENT_UNAVAILABLE', 'O torrent não está disponível neste servidor', 503);
  if (flag() === 'semfontes') throw new MockFail('TORRENT_UNAVAILABLE', 'O torrent não respondeu a tempo; tente de novo', 504);
  const pack = /temporada|season|\bS\d{2}\b/i.test(name);
  const videos = pack ? [2_400_000_000, 2_400_000_000, 2_388_000_000, 2_400_000_000] : [2_400_000_000];
  const files: TorrentLookup['files'] = [
    ...videos.map((size, i) => ({ index: i, path: `${name}/${pack ? `${name}.E0${i + 1}` : name}.mkv`, size, kind: 'video' as const })),
    { index: videos.length, path: `${name}/Sample/sample.mkv`, size: 60 * 1024 ** 2, kind: 'video' as const },
    { index: videos.length + 1, path: `${name}/Subs/${name}.pt-BR.srt`, size: 90 * 1024, kind: 'subtitle' as const },
  ];
  const result = { infoHash, name, files };
  looked.set(infoHash, result);
  return structuredClone(result);
}

export function linkRef(titleId: number, magnet: string, wanted: { sourceId: number; fileIndex: number }[], actor: string): TitleTorrentRefs {
  const { infoHash } = parse(magnet);
  const found = looked.get(infoHash);
  if (!found) throw new MockFail('CONFLICT', 'Consulte o link de novo antes de ligar os arquivos.', 409);
  const own = sourcesOf(titleId);
  const picks = wanted.map((w) => {
    const o = own.find((x) => x.s.id === w.sourceId);
    if (!o) throw new MockFail('NOT_FOUND', 'Origem não encontrada neste título', 404);
    const f = found.files.find((x) => x.index === w.fileIndex);
    if (!f) throw new MockFail('VALIDATION', 'Há arquivo que não é deste torrent', 400);
    return { o, f };
  });
  let ref = refs.find((r) => r.infoHash === infoHash);
  if (!ref) {
    const at = stamp();
    ref = { id: Math.max(0, ...refs.map((r) => r.id)) + 1, infoHash, name: found.name, magnet, origin: 'manual', createdBy: actor, createdAt: at, updatedAt: at };
    refs.push(ref);
  }
  for (const { o, f } of picks) {
    const i = links.findIndex((l) => l.sourceId === o.s.id);
    if (i >= 0) links.splice(i, 1); // origem já ligada é trocada
    links.push({ sourceId: o.s.id, refId: ref.id, fileIndex: f.index, filePath: f.path, fileSize: f.size, verified: f.size === o.s.size });
  }
  return refsOf(titleId);
}

export function updateRef(titleId: number, refId: number, magnet: string): TitleTorrentRefs {
  const own = sourcesOf(titleId);
  const ref = refs.find((r) => r.id === refId && links.some((l) => l.refId === refId && own.some((o) => o.s.id === l.sourceId)));
  if (!ref) throw new MockFail('NOT_FOUND', 'Referência não encontrada', 404);
  if (parse(magnet).infoHash !== ref.infoHash) throw new MockFail('CONFLICT', 'É outro torrent; refaça a ligação', 409);
  Object.assign(ref, { magnet, updatedAt: stamp() });
  return refsOf(titleId);
}

export function unlinkRef(sourceId: number) {
  const i = links.findIndex((l) => l.sourceId === sourceId);
  if (i < 0) throw new MockFail('NOT_FOUND', 'Esta origem não tem referência', 404);
  links.splice(i, 1);
}

// Um pacote da primeira temporada de "Noites de Cobre" ligado (o terceiro com tamanho diferente, não conferido) e um episódio da segunda
// recuperado do histórico, sem rastreadores. O resto do título e os filmes ficam sem referência.
function seed(infoHash: string, name: string, tracker: boolean, origin: Ref['origin'], rows: [season: number, episode: number, delta: number][]) {
  const id = refs.length + 1;
  const at = stamp();
  const magnet = `magnet:?xt=urn:btih:${infoHash}&dn=${encodeURIComponent(name)}${tracker ? '&tr=udp%3A%2F%2Ftracker.exemplo.org%3A1337%2Fannounce' : ''}`;
  refs.push({ id, infoHash, name, magnet, origin, createdBy: 'Dono', createdAt: at, updatedAt: at });
  rows.forEach(([season, episode, delta], fileIndex) => {
    const s = fixtures.playables.find((p) => p.playable.titleId === 3 && p.episode?.seasonNumber === season && p.episode.number === episode)?.sources.find((x) => x.role === 'original');
    if (!s) return;
    const n = (v: number) => String(v).padStart(2, '0');
    links.push({ sourceId: s.id, refId: id, fileIndex, filePath: `${name}/${name}.S${n(season)}E${n(episode)}.mkv`, fileSize: s.size + delta, verified: delta === 0 && origin !== 'recovered' });
  });
}
seed('8bb6e723' + 'a1'.repeat(16), 'Noites.de.Cobre.S01.1080p.WEB-DL', true, 'magnet', [[1, 1, 0], [1, 2, 0], [1, 3, -12_000_000]]);
seed('c0ffee11' + '0'.repeat(32), 'Noites de Cobre T2E1', false, 'recovered', [[2, 1, 0]]);
