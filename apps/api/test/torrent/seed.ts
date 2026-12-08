import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { insertIncoming, suggestFromFilename } from '../../src/catalog/incoming-store.js';
import type { Db } from '../../src/db/index.js';

export const SRT = '1\n00:00:01,000 --> 00:00:03,000\nOlá\n\n2\n00:00:05,000 --> 00:00:07,500\nMundo\n';

type Sub = { path: string; content?: string | null; chosen?: boolean; usedIn?: string };

/**
 * Torrent concluído com os arquivos em DATA_DIR/torrents/<id>/<nome>/..., as linhas de torrent_files e um item da
 * Entrada por vídeo. `content: null` deixa a legenda sem arquivo no disco.
 */
export async function seedTorrent(db: Db, dataDir: string, o: { name?: string; videos: string[]; subs?: Sub[]; state?: string }) {
  const name = o.name ?? 'Pacote';
  const now = new Date();
  const { id } = await db.torrent.create({
    data: { infoHash: 'a'.repeat(40), name, origin: 'file', state: o.state ?? 'done', addedBy: 'Ana', createdAt: now, updatedAt: now },
  });
  const put = (rel: string, content: string) => {
    const abs = path.join(dataDir, 'torrents', String(id), name, rel);
    mkdirSync(path.dirname(abs), { recursive: true });
    writeFileSync(abs, content);
  };
  let fileIndex = 0;
  const videos = [];
  for (const v of o.videos) {
    put(v, 'video');
    const rel = `torrents/${id}/${name}/${v}`;
    const filename = path.basename(v);
    const incomingId = await insertIncoming(db, { path: rel, originalName: filename, size: 5, ...suggestFromFilename(filename) });
    const f = await db.torrentFile.create({
      data: { torrentId: id, fileIndex: fileIndex++, path: `${name}/${v}`, size: 5n, kind: 'video', chosen: 1, incomingId, createdAt: now },
    });
    videos.push({ fileId: f.id, incomingId, path: rel });
  }
  const subs = [];
  for (const s of o.subs ?? []) {
    if (s.content !== null) put(s.path, s.content ?? SRT);
    const f = await db.torrentFile.create({
      data: {
        torrentId: id, fileIndex: fileIndex++, path: `${name}/${s.path}`, size: BigInt((s.content ?? SRT).length), kind: 'subtitle',
        chosen: s.chosen === false ? 0 : 1, usedIn: s.usedIn ?? null, createdAt: now,
      },
    });
    subs.push({ fileId: f.id, abs: path.join(dataDir, 'torrents', String(id), name, s.path) });
  }
  return { id, name, dir: path.join(dataDir, 'torrents', String(id)), videos, subs };
}
