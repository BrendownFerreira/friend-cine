import { createHash } from 'node:crypto';
import type { BuildAppOptions } from '../../src/app.js';
import type { TorrentEngine } from '../../src/torrent/engine.js';
import { torrentPlugin } from '../../src/torrent/plugin.js';
import { makeApp, type TestApp } from '../catalog/helpers.js';
import { FakeEngine } from './fake-engine.js';

export type Bencodable = number | string | Buffer | Bencodable[] | { [k: string]: Bencodable };

const B = (s: string | Buffer) => (typeof s === 'string' ? Buffer.from(s, 'utf8') : s);

export function encodeBencode(v: Bencodable): Buffer {
  if (typeof v === 'number') return Buffer.from(`i${v}e`);
  if (typeof v === 'string' || Buffer.isBuffer(v)) {
    const b = B(v);
    return Buffer.concat([Buffer.from(`${b.length}:`), b]);
  }
  if (Array.isArray(v)) return Buffer.concat([Buffer.from('l'), ...v.map(encodeBencode), Buffer.from('e')]);
  const keys = Object.keys(v).sort();
  return Buffer.concat([Buffer.from('d'), ...keys.flatMap((k) => [encodeBencode(k), encodeBencode(v[k]!)]), Buffer.from('e')]);
}

export type TorrentSpec = {
  name: string;
  /** Um arquivo só: usa `length`; vários: `files` com o caminho em componentes. */
  length?: number;
  files?: { path: string[]; length: number; pathUtf8?: string[] }[];
  nameUtf8?: string;
  pieces?: boolean;
  fileTree?: boolean;
};

export function makeTorrent(spec: TorrentSpec): { buf: Buffer; infoHash: string; info: Buffer } {
  const info: Record<string, Bencodable> = { name: spec.name, 'piece length': 16384 };
  if (spec.nameUtf8 !== undefined) info['name.utf-8'] = spec.nameUtf8;
  if (spec.pieces !== false) info.pieces = Buffer.alloc(20, 1);
  if (spec.fileTree) info['file tree'] = { [spec.name]: { '': { length: spec.length ?? 1 } } };
  if (spec.files) {
    info.files = spec.files.map((f) => ({
      length: f.length,
      path: f.path,
      ...(f.pathUtf8 ? { 'path.utf-8': f.pathUtf8 } : {}),
    }));
  } else info.length = spec.length ?? 1;
  const infoBuf = encodeBencode(info);
  const buf = encodeBencode({ announce: 'http://t.example/a', info });
  return { buf, info: infoBuf, infoHash: createHash('sha1').update(infoBuf).digest('hex') };
}

export type TorrentApp = TestApp & { engine: TorrentEngine };

/** App com o catálogo e o torrent ligados ao motor dado (padrão: um FakeEngine); lê o motor a cada `pollMs`. */
export async function makeTorrentApp(
  o: { engine?: TorrentEngine; pollMs?: number; appOptions?: Partial<BuildAppOptions> } = {},
): Promise<TorrentApp> {
  const t = await makeApp({ scanIntervalMs: 0 }, {}, o.appOptions);
  const engine = o.engine ?? new FakeEngine();
  await t.app.register(torrentPlugin, { engine, pollMs: o.pollMs ?? 10 });
  await t.app.ready();
  return { ...t, engine };
}

/** Repete `fn` até ela devolver algo verdadeiro (ou falha em 3 s). */
export async function waitFor<T>(fn: () => Promise<T | false | null | undefined>): Promise<T> {
  const until = Date.now() + 3000;
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() > until) throw new Error('waitFor: a condição não veio a tempo');
    await new Promise((r) => setTimeout(r, 15));
  }
}

const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
export function toBase32(b: Buffer): string {
  let bits = '';
  for (const x of b) bits += x.toString(2).padStart(8, '0');
  let out = '';
  for (let i = 0; i + 5 <= bits.length; i += 5) out += B32[parseInt(bits.slice(i, i + 5), 2)];
  return out;
}
