import { z } from 'zod';
import { TorrentFileKind, TorrentOrigin, TorrentState } from './enums.js';

/** Tamanho máximo de um .torrent enviado. */
export const TORRENT_FILE_MAX_BYTES = 10 * 1024 ** 2;
/** Tamanho máximo do link magnético. */
export const MAGNET_MAX = 8192;

const id = z.number().int().positive();
const bytes = z.number().int().nonnegative();

export const TorrentFileSchema = z.object({
  id, index: bytes, path: z.string(), size: bytes, kind: TorrentFileKind, chosen: z.boolean(),
  /** por que o arquivo não pode ser escolhido (ex.: "Maior que 2 MB"); nulo quando pode */
  lockedReason: z.string().nullable(),
});
export type TorrentFile = z.infer<typeof TorrentFileSchema>;

export const TorrentSchema = z.object({
  id, infoHash: z.string(), name: z.string(), origin: TorrentOrigin, state: TorrentState,
  totalSize: bytes, chosenSize: bytes, downloaded: bytes, rate: bytes, peers: bytes, etaSeconds: z.number().nullable(), error: z.string().nullable(),
  /** vídeos deste torrent já entregues à Entrada */
  videosInIncoming: bytes,
  addedBy: z.string(), files: z.array(TorrentFileSchema), createdAt: z.string().datetime(), updatedAt: z.string().datetime(),
});
export type Torrent = z.infer<typeof TorrentSchema>;
