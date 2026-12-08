// Torrent simulado: estado em memória e o ciclo metadata → choosing → downloading → delivering → done.
// O relógio é o `tickTorrents`, chamado a cada 1 s pelo socket falso; os testes o chamam à mão.
import {
  JobServerEvents, missingBytes, noSpaceMessage, type ErrorCode, type Torrent, type TorrentFile,
} from '@friend-cine/shared';
import type { z } from 'zod';
import { mockDisk } from './disk';
import { fixtures } from './fixtures';

export class MockFail extends Error {
  constructor(
    readonly code: ErrorCode,
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

type Progress = z.infer<(typeof JobServerEvents)['torrents:progress']>;
type IncomingFile = (typeof fixtures.incoming)[number];
const MB = 1024 ** 2;
const METADATA_TICKS = 3;
const DOWNLOAD_TICKS = 10;

let torrents: Torrent[] = [];
let fileSeq = 0;
const age = new Map<number, number>(); // ticks desde que o torrent entrou em metadata

const flag = () => new URLSearchParams(globalThis.location?.search ?? '').get('torrent');
const stamp = () => new Date().toISOString();
const find = (id: number) => {
  const t = torrents.find((x) => x.id === id);
  if (!t) throw new MockFail('NOT_FOUND', 'Torrent não encontrado', 404);
  return t;
};
const touch = (t: Torrent, patch: Partial<Torrent>) => Object.assign(t, patch, { updatedAt: stamp() });

/** Só para os testes: leva o torrent a um estado que o simulado não produz sozinho. */
export function forceTorrentState(id: number, state: Torrent['state'], error: string | null = null) {
  touch(find(id), { state, error });
}

export function resetTorrents() {
  torrents = [];
  age.clear();
}

export function listTorrents() {
  return { available: flag() !== 'indisponivel', items: structuredClone(torrents) };
}

const guard = () => {
  if (flag() === 'indisponivel') throw new MockFail('TORRENT_UNAVAILABLE', 'O torrent não está disponível neste servidor', 503);
};

function demoFiles(name: string): TorrentFile[] {
  const spec: [string, number, TorrentFile['kind'], boolean, string | null][] = [
    [`${name}/${name}.mkv`, 4200 * MB, 'video', true, null],
    [`${name}/Sample/Sample.mkv`, 60 * MB, 'video', false, null],
    [`${name}/Subs/${name}.pt-BR.srt`, 90 * 1024, 'subtitle', true, null],
    [`${name}/Subs/${name}.en.srt`, 85 * 1024, 'subtitle', true, null],
    [`${name}/${name}.nfo`, 3 * 1024, 'other', false, 'Não usado pelo Friend Cine'],
    [`${name}/capa.jpg`, 400 * 1024, 'other', false, 'Não usado pelo Friend Cine'],
  ];
  return spec.map(([path, size, kind, chosen, lockedReason], index) => ({ id: ++fileSeq, index, path, size, kind, chosen, lockedReason }));
}

function create(origin: Torrent['origin'], infoHash: string, name: string, state: Torrent['state'], actor: string): Torrent {
  const at = stamp();
  const t: Torrent = {
    id: Math.max(0, ...torrents.map((x) => x.id)) + 1, infoHash, name, origin, state, totalSize: 0, chosenSize: 0, downloaded: 0, rate: 0, peers: 0, etaSeconds: null,
    error: null, videosInIncoming: 0, addedBy: actor, files: [], createdAt: at, updatedAt: at,
  };
  if (state === 'choosing') reveal(t);
  torrents.push(t);
  age.set(t.id, 0);
  return structuredClone(t);
}

/** Os metadados chegaram: o torrent mostra os arquivos. */
function reveal(t: Torrent) {
  const files = demoFiles(t.name);
  touch(t, { state: 'choosing', files, totalSize: files.reduce((s, f) => s + f.size, 0), peers: 5 });
}

const BTIH = /^urn:btih:([0-9a-f]{40}|[a-z2-7]{32})$/i;
const BTMH = /^urn:btmh:1220[0-9a-f]{64}$/i;

export function addMagnet(magnet: string, actor: string): Torrent {
  guard();
  const bad = (why: string) => new MockFail('VALIDATION', `Link magnético inválido: ${why}`, 400);
  if (!/^magnet:\?/i.test(magnet)) throw bad('ele precisa começar com magnet:?');
  const params = new URLSearchParams(magnet.slice(magnet.indexOf('?') + 1));
  const xt = params.getAll('xt').find((x) => BTIH.test(x) || BTMH.test(x));
  if (!xt) throw bad('falta o código do torrent (xt=urn:btih:…)');
  const infoHash = (xt.match(BTIH)?.[1] ?? xt.slice(-64)).toLowerCase();
  const known = torrents.find((t) => t.infoHash === infoHash && !['done', 'canceled', 'failed'].includes(t.state));
  if (known) return structuredClone(known);
  return create('magnet', infoHash, params.get('dn')?.trim() || `Torrent ${infoHash.slice(0, 8)}`, 'metadata', actor);
}

export function addFile(filename: string, content: string, actor: string): Torrent {
  guard();
  if (!/\.torrent$/i.test(filename)) throw new MockFail('VALIDATION', 'O arquivo precisa ser um .torrent', 400);
  let h = 2166136261;
  for (const ch of filename + content) h = Math.imul(h ^ ch.charCodeAt(0), 16777619) >>> 0;
  const infoHash = h.toString(16).padStart(8, '0').repeat(5);
  return create('file', infoHash, filename.replace(/\.torrent$/i, ''), 'choosing', actor);
}

export function startTorrent(id: number, fileIds: number[]): Torrent {
  guard();
  const t = find(id);
  if (t.state !== 'choosing') throw new MockFail('CONFLICT', 'Este torrent não está esperando a escolha dos arquivos', 409);
  const picked = new Set(fileIds);
  for (const fid of picked) {
    const f = t.files.find((x) => x.id === fid);
    if (!f) throw new MockFail('VALIDATION', 'Há arquivo que não é deste torrent', 400);
    if (f.lockedReason) throw new MockFail('VALIDATION', `${f.path.split('/').at(-1)}: ${f.lockedReason}`, 400);
  }
  const chosenSize = t.files.reduce((s, f) => s + (picked.has(f.id) ? f.size : 0), 0);
  const disk = mockDisk();
  const missing = missingBytes(disk, chosenSize);
  if (missing > 0) throw new MockFail('INSUFFICIENT_STORAGE', noSpaceMessage(missing, disk.reserve), 507);
  const rate = Math.max(1, Math.round(chosenSize / DOWNLOAD_TICKS));
  touch(t, {
    state: 'downloading', files: t.files.map((f) => ({ ...f, chosen: picked.has(f.id) })), chosenSize, downloaded: 0, rate, peers: 8, etaSeconds: DOWNLOAD_TICKS,
  });
  return structuredClone(t);
}

const allowed: Record<'pause' | 'resume' | 'cancel' | 'dismiss', Torrent['state'][]> = {
  pause: ['queued', 'downloading'],
  resume: ['paused'],
  cancel: ['metadata', 'choosing', 'queued', 'downloading', 'paused', 'failed'],
  dismiss: ['done', 'failed', 'canceled'],
};

export function controlTorrent(id: number, action: keyof typeof allowed): Torrent {
  guard();
  const t = find(id);
  if (!allowed[action].includes(t.state)) {
    const why = action === 'dismiss' ? 'Só dá para dispensar um torrent concluído, cancelado ou com erro' : 'Este torrent não aceita esta ação agora';
    throw new MockFail('CONFLICT', why, 409);
  }
  if (action === 'pause') touch(t, { state: 'paused', rate: 0, etaSeconds: null });
  else if (action === 'resume') touch(t, { state: 'queued', rate: 0, etaSeconds: null }); // como a API: o relógio o leva a downloading
  else if (action === 'cancel') touch(t, { state: 'canceled', rate: 0, etaSeconds: null });
  const copy = structuredClone(t);
  if (action === 'dismiss') torrents = torrents.filter((x) => x.id !== id);
  return copy;
}

const etaOf = (t: Torrent) => Math.ceil((t.chosenSize - t.downloaded) / Math.max(1, t.rate || t.chosenSize / DOWNLOAD_TICKS));

/** Entrega os vídeos escolhidos à Entrada, como a API faz ao concluir. */
function deliver(t: Torrent) {
  const videos = t.files.filter((f) => f.chosen && f.kind === 'video');
  const subtitles = t.files.filter((f) => f.chosen && f.kind === 'subtitle').map((f) => ({
    fileId: f.id, name: f.path.split('/').at(-1) ?? f.path, language: f.path.match(/\.([a-z]{2,3}(?:-[A-Za-z0-9]+)?)\.srt$/)?.[1] ?? 'und', size: f.size, paired: true, usedIn: null,
  }));
  for (const f of videos) {
    const filename = f.path.split('/').at(-1) ?? f.path;
    const entry: IncomingFile = {
      id: Math.max(0, ...fixtures.incoming.map((i) => i.id)) + 1, filename, size: f.size, suggestedKind: 'movie', createdAt: stamp(),
      suggestion: { title: t.name.replace(/\s*\(\d{4}\)$/, ''), year: Number(t.name.match(/\((\d{4})\)$/)?.[1]) || null, season: null, episode: null, tmdb: null }, existing: null,
      torrent: { id: t.id, name: t.name, subtitles },
    };
    fixtures.incoming.push(entry);
  }
  touch(t, { state: 'done', videosInIncoming: videos.length, rate: 0, etaSeconds: null });
}

/** Avança 1 s do simulado; devolve o que o socket falso deve emitir. */
export function tickTorrents(): { progress: Progress[]; changed: number[] } {
  const progress: Progress[] = [];
  const changed: number[] = [];
  if (flag() === 'indisponivel') return { progress, changed };
  for (const t of torrents) {
    if (t.state === 'metadata') {
      const n = (age.get(t.id) ?? 0) + 1;
      age.set(t.id, n);
      if (flag() !== 'semfontes' && n >= METADATA_TICKS) {
        reveal(t);
        // como a API: o progresso em `choosing` chega antes da recarga que traz os arquivos
        progress.push({ torrentId: t.id, state: t.state, downloaded: t.downloaded, rate: t.rate, peers: t.peers, etaSeconds: t.etaSeconds });
        changed.push(t.id);
      }
    } else if (t.state === 'queued') {
      const rate = Math.max(1, Math.round(t.chosenSize / DOWNLOAD_TICKS));
      touch(t, { state: 'downloading', rate, etaSeconds: Math.ceil((t.chosenSize - t.downloaded) / rate) });
      changed.push(t.id);
    } else if (t.state === 'downloading') {
      const downloaded = Math.min(t.chosenSize, t.downloaded + t.rate);
      touch(t, { downloaded, etaSeconds: 0 });
      if (downloaded >= t.chosenSize) {
        touch(t, { state: 'delivering', rate: 0 });
        changed.push(t.id);
      } else touch(t, { etaSeconds: etaOf(t) });
      progress.push({ torrentId: t.id, state: t.state, downloaded: t.downloaded, rate: t.rate, peers: t.peers, etaSeconds: t.etaSeconds });
    } else if (t.state === 'delivering') {
      deliver(t);
      changed.push(t.id);
    }
  }
  return { progress, changed };
}
