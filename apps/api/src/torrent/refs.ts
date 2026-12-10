import type { SourceRole, TitleTorrentRefs, TorrentLookup, TorrentRefOrigin } from '@friend-cine/shared';
import { stat } from 'node:fs/promises';
import { resolveInside } from '../catalog/paths.js';
import type { Tx } from '../catalog/mappers.js';
import type { Db } from '../db/index.js';
import { magnetHasTrackers } from './magnet.js';

/** O que as rotas de referência usam do serviço de torrent (a consulta pelo motor e o resultado guardado). */
export interface RefLookup {
  readonly available: boolean;
  lookup(magnet: string): Promise<TorrentLookup>;
  lookupCached(infoHash: string): Promise<TorrentLookup | null>;
}

/** `verified`: o arquivo da origem (caminho relativo a DATA_DIR), medido no disco, tem o tamanho declarado no torrent. */
export async function sizeMatches(dataDir: string, rel: string, size: bigint): Promise<boolean> {
  try {
    return (await stat(resolveInside(dataDir, rel), { bigint: true })).size === size;
  } catch {
    return false; // sem arquivo ou caminho recusado: não conferido
  }
}

/**
 * Cria a referência do código ou reaproveita a que já existe. Devolve o id. O link novo só entra no lugar do guardado se traz
 * rastreadores: com `replace` (a ligação pelo card) sempre; sem ele (classificar, recuperação) só se o guardado não tem nenhum.
 */
export async function upsertRef(
  tx: Tx, r: { infoHash: string; name: string; magnet: string; origin: TorrentRefOrigin; createdBy: string }, replace = false,
): Promise<number> {
  const now = new Date();
  const ref = await tx.torrentRef.upsert({
    where: { infoHash: r.infoHash }, create: { ...r, createdAt: now, updatedAt: now }, update: {}, select: { id: true, magnet: true },
  });
  if (ref.magnet !== r.magnet && magnetHasTrackers(r.magnet) && (replace || !magnetHasTrackers(ref.magnet)))
    await tx.torrentRef.update({ where: { id: ref.id }, data: { magnet: r.magnet, updatedAt: now } });
  return ref.id;
}

/** Liga a origem ao arquivo do torrent; a ligação que ela já tinha é trocada. */
export async function linkSource(
  tx: Tx, l: { sourceId: number; refId: number; fileIndex: number; filePath: string; fileSize: bigint; verified: boolean; createdBy: string },
): Promise<void> {
  const now = new Date();
  const data = { refId: l.refId, fileIndex: l.fileIndex, filePath: l.filePath, fileSize: l.fileSize, verified: l.verified ? 1 : 0, updatedAt: now };
  await tx.sourceTorrent.upsert({ where: { sourceId: l.sourceId }, create: { ...data, sourceId: l.sourceId, createdBy: l.createdBy, createdAt: now }, update: data });
}

/** As referências do título com as ligações das origens dele, e as origens ainda sem referência. */
export async function titleTorrentRefs(db: Db, titleId: number, available: boolean): Promise<TitleTorrentRefs> {
  const sources = await db.source.findMany({
    where: { playable: { titleId } },
    select: {
      id: true, playableId: true, role: true, slot: true, size: true,
      playable: { select: { episode: { select: { number: true, season: { select: { number: true } } } } } },
      torrentLink: { include: { ref: true } },
    },
  });
  const key = (s: (typeof sources)[number]) => [s.playable.episode?.season.number ?? -1, s.playable.episode?.number ?? -1, s.id];
  sources.sort((a, b) => {
    const [x, y] = [key(a), key(b)];
    return x[0]! - y[0]! || x[1]! - y[1]! || x[2]! - y[2]!;
  });
  const base = (s: (typeof sources)[number]) => ({
    sourceId: s.id, playableId: s.playableId, role: s.role as SourceRole, slot: s.slot,
    season: s.playable.episode?.season.number ?? null, episode: s.playable.episode?.number ?? null,
  });
  const refs = new Map<number, TitleTorrentRefs['refs'][number]>();
  const unlinked: TitleTorrentRefs['unlinked'] = [];
  for (const s of sources) {
    const l = s.torrentLink;
    if (!l) {
      unlinked.push({ ...base(s), size: Number(s.size) });
      continue;
    }
    let ref = refs.get(l.refId);
    if (!ref) {
      const r = l.ref;
      ref = {
        id: r.id, infoHash: r.infoHash, name: r.name, magnet: r.magnet, origin: r.origin as TorrentRefOrigin, hasTrackers: magnetHasTrackers(r.magnet),
        links: [], createdBy: r.createdBy, createdAt: r.createdAt.toISOString(), updatedAt: r.updatedAt.toISOString(),
      };
      refs.set(l.refId, ref);
    }
    ref.links.push({ ...base(s), fileIndex: l.fileIndex, filePath: l.filePath, fileSize: Number(l.fileSize), sourceSize: Number(s.size), verified: l.verified === 1 });
  }
  return { available, refs: [...refs.values()].sort((a, b) => a.id - b.id), unlinked };
}
