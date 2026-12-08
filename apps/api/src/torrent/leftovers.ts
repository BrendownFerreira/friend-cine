import type { FastifyBaseLogger } from 'fastify';
import { existsSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { resolveInside } from '../catalog/paths.js';
import type { Db } from '../db/index.js';
import { safeTorrentPath } from './files.js';
import { languageFromName } from './subtitles.js';

/**
 * Põe em dia o que sobra de um torrent concluído: (1) com nenhum vídeo esperando na Entrada, as legendas escolhidas e nunca usadas
 * viram legendas soltas; (2) com nada esperando (nem vídeo, nem legenda solta), apaga `torrents/<id>/` e `torrents/<id>.torrent`.
 * Idempotente e sem lançar: falha vira aviso (texto fixo) no log. Só apaga as duas rotas acima, vindas do id inteiro do banco.
 */
export async function settleLeftovers(db: Db, dataDir: string, torrentId: number, log?: FastifyBaseLogger): Promise<void> {
  try {
    if (!Number.isInteger(torrentId)) return;
    const row = await db.torrent.findUnique({ where: { id: torrentId }, include: { files: true } });
    if (!row || row.state !== 'done') return;
    if (row.files.some((f) => f.kind === 'video' && f.incomingId !== null)) return;

    const dir = resolveInside(dataDir, `torrents/${torrentId}`);
    for (const f of row.files) {
      if (f.kind !== 'subtitle' || f.chosen === 0 || f.lockedReason !== null || f.usedIn !== null || !safeTorrentPath(f.path)) continue;
      const rel = `torrents/${torrentId}/${f.path}`;
      const abs = resolveInside(dir, f.path); // estritamente dentro da pasta do torrent
      if (!existsSync(abs) || (await db.looseSubtitle.findUnique({ where: { path: rel }, select: { id: true } }))) continue;
      const originalName = f.path.slice(f.path.lastIndexOf('/') + 1);
      await db.looseSubtitle.create({
        data: { torrentId, path: rel, originalName, language: languageFromName(originalName), size: Number(f.size), createdAt: new Date() },
      });
    }

    if ((await db.looseSubtitle.count({ where: { torrentId } })) > 0) return;
    await rm(dir, { recursive: true, force: true });
    await rm(resolveInside(dataDir, `torrents/${torrentId}.torrent`), { force: true });
  } catch {
    log?.warn({ torrentId }, 'Falha ao limpar a pasta do torrent');
  }
}
