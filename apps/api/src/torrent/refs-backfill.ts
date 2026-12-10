import type { FastifyBaseLogger } from 'fastify';
import type { Db } from '../db/index.js';
import { buildMagnet } from './magnet.js';
import { linkSource, sizeMatches, upsertRef } from './refs.js';

/** Marca da recuperação em `settings`; fora do registro SETTINGS, então a tela de configurações não a lista nem a edita. */
export const BACKFILL_KEY = 'torrent_refs.backfill';
/** Até onde, antes da atividade `download` do torrent, procurar as entregas dele (mesma transação, poucos milissegundos). */
const DELIVERY_WINDOW_MS = 10 * 60 * 1000;

const baseName = (p: string) => p.slice(p.lastIndexOf('/') + 1);
const objectOf = (v: unknown) => (v && typeof v === 'object' ? (v as Record<string, unknown>) : {});

/**
 * Recupera, uma vez só, a referência das origens que vieram de torrent antes de ela existir. A cadeia é a do registro de
 * atividade: arquivo de `torrent_files` → atividade `upload` da entrega do mesmo torrent (nome e tamanho) → `classify` da mesma
 * linha da Entrada → item tocável → origem original de mesmo tamanho (conferida pelo tamanho medido). Torrent sem atividade de
 * entrega: uma única origem original sem ligação com o mesmo tamanho liga como não conferida. Pula arquivo ainda na Entrada e descartado.
 * Idempotente: não troca ligação existente e grava a marca no fim. Nunca lança; o log leva só contagens.
 */
export async function backfillTorrentRefs(db: Db, dataDir: string, log: FastifyBaseLogger): Promise<void> {
  try {
    if (await db.setting.findUnique({ where: { key: BACKFILL_KEY }, select: { id: true } })) return;
    const counts = { verified: 0, unverified: 0, linked: 0, inIncoming: 0, discarded: 0, skipped: 0 };
    const torrents = await db.torrent.findMany({
      where: { state: 'done' },
      select: { id: true, infoHash: true, name: true, magnet: true, addedBy: true, files: { where: { kind: 'video', chosen: { not: 0 } }, orderBy: { fileIndex: 'asc' } } },
      orderBy: { id: 'asc' },
    });
    type File = (typeof torrents)[number]['files'][number];
    const pending: { t: (typeof torrents)[number]; f: File }[] = [];
    const link = async (t: (typeof torrents)[number], f: File, source: { id: number; path: string }, measured: boolean) => {
      const verified = measured && (await sizeMatches(dataDir, source.path, f.size));
      await db.$transaction(async (tx) => {
        const refId = await upsertRef(tx, { infoHash: t.infoHash, name: t.name, magnet: t.magnet ?? buildMagnet(t.infoHash, t.name), origin: 'recovered', createdBy: t.addedBy });
        await linkSource(tx, { sourceId: source.id, refId, fileIndex: f.fileIndex, filePath: f.path, fileSize: f.size, verified, createdBy: t.addedBy });
      });
      counts[verified ? 'verified' : 'unverified']++;
    };

    for (const t of torrents) {
      const download = await db.activity.findFirst({ where: { entity: 'torrent', entityId: t.id, action: 'download' }, orderBy: { id: 'desc' } });
      // as entregas do torrent: atividades `upload` gravadas na mesma transação, logo antes do `download`
      const uploads = download
        ? await db.activity.findMany({
            where: { entity: 'incoming', action: 'upload', actor: t.addedBy, id: { lt: download.id }, at: { gte: new Date(download.at.getTime() - DELIVERY_WINDOW_MS) } },
            orderBy: { id: 'desc' },
          })
        : [];
      const taken = new Set<number>();
      for (const f of t.files) {
        if (f.incomingId !== null) {
          counts.inIncoming++; // ganha a referência ao classificar
          continue;
        }
        // já ligado (classificado depois da referência, ou recuperado antes): não procura outra origem para ele
        if (await db.sourceTorrent.findFirst({ where: { ref: { infoHash: t.infoHash }, fileIndex: f.fileIndex }, select: { id: true } })) {
          counts.linked++;
          continue;
        }
        const up = uploads.find((a) => !taken.has(a.id) && objectOf(a.after).filename === baseName(f.path) && objectOf(a.after).size === Number(f.size));
        if (up?.entityId != null) {
          taken.add(up.id);
          const steps = await db.activity.findMany({ where: { entity: 'incoming', entityId: up.entityId, action: { in: ['classify', 'discard'] } }, orderBy: { id: 'desc' } });
          if (steps[0]?.action === 'discard') {
            counts.discarded++;
            continue;
          }
          const playableId = objectOf(steps[0]?.after).id;
          const source = typeof playableId === 'number'
            ? await db.source.findFirst({ where: { playableId, role: 'original' }, select: { id: true, path: true, size: true, torrentLink: { select: { id: true } } } })
            : null;
          if (source) {
            // a cadeia fechou: a origem trocada (outro tamanho) ou já ligada a outro torrent fica como está, sem cair no tamanho único
            if (source.size === f.size && !source.torrentLink) await link(t, f, source, true);
            else counts.skipped++;
            continue;
          }
        }
        // com a entrega registrada e a cadeia aberta (descartado sem `upload` casável, por exemplo), o tamanho único ligaria a uma origem qualquer
        if (download) counts.skipped++;
        else pending.push({ t, f });
      }
    }
    // sem cadeia: só quando uma única origem original sem ligação tem o mesmo tamanho (depois das cadeias, que têm preferência)
    for (const { t, f } of pending) {
      const same = await db.source.findMany({ where: { role: 'original', size: f.size, torrentLink: { is: null } }, select: { id: true, path: true }, take: 2 });
      if (same.length === 1) await link(t, f, same[0]!, false);
      else counts.skipped++;
    }
    const now = new Date();
    await db.setting.create({ data: { key: BACKFILL_KEY, value: counts, updatedAt: now } });
    log.info(counts, 'Referências de torrent recuperadas do histórico');
  } catch {
    log.warn('Falha ao recuperar as referências de torrent do histórico; tenta de novo na próxima subida');
  }
}
