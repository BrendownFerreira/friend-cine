import { z } from 'zod';
import { SourceRole, TorrentFileKind, TorrentOrigin, TorrentState } from './enums.js';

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

/** De onde a referência veio: download por link, download por .torrent, informada à mão no card, ou recuperada do histórico. */
export const TorrentRefOrigin = z.enum(['magnet', 'file', 'manual', 'recovered']);
export type TorrentRefOrigin = z.infer<typeof TorrentRefOrigin>;

/** Ligação de um arquivo de origem a um arquivo do torrent; `season`/`episode` nulos em filme. */
export const TorrentRefLinkSchema = z.object({
  sourceId: id, playableId: id, role: SourceRole, slot: z.string().nullable(), season: z.number().int().nullable(), episode: z.number().int().nullable(),
  fileIndex: bytes, filePath: z.string(), fileSize: bytes,
  /** tamanho da origem como o banco guarda */
  sourceSize: bytes,
  /** o tamanho medido no disco batia com o do torrent quando a ligação foi feita */
  verified: z.boolean(),
});
export type TorrentRefLink = z.infer<typeof TorrentRefLinkSchema>;

/** Torrent de referência com as ligações de UM título. O `magnet` só sai nas rotas de `torrent.manage`. */
export const TorrentRefSchema = z.object({
  id, infoHash: z.string(), name: z.string(), magnet: z.string(), origin: TorrentRefOrigin,
  /** o link guardado traz ao menos um rastreador */
  hasTrackers: z.boolean(),
  links: z.array(TorrentRefLinkSchema), createdBy: z.string(), createdAt: z.string().datetime(), updatedAt: z.string().datetime(),
});
export type TorrentRef = z.infer<typeof TorrentRefSchema>;

/** Origem do título ainda sem referência. */
export const UnlinkedSourceSchema = z.object({
  sourceId: id, playableId: id, role: SourceRole, slot: z.string().nullable(), season: z.number().int().nullable(), episode: z.number().int().nullable(), size: bytes,
});
export type UnlinkedSource = z.infer<typeof UnlinkedSourceSchema>;

/** `available` falso: sem o Transmission, a consulta de link novo não funciona (ver, editar link e desligar funcionam). */
export const TitleTorrentRefsSchema = z.object({ available: z.boolean(), refs: z.array(TorrentRefSchema), unlinked: z.array(UnlinkedSourceSchema) });
export type TitleTorrentRefs = z.infer<typeof TitleTorrentRefsSchema>;

/** Resultado da consulta de um link: os arquivos do torrent, na posição e no caminho que o motor usa. */
export const TorrentLookupSchema = z.object({
  infoHash: z.string(), name: z.string(),
  files: z.array(z.object({ index: bytes, path: z.string(), size: bytes, kind: TorrentFileKind })),
});
export type TorrentLookup = z.infer<typeof TorrentLookupSchema>;

/** Quantas origens uma chamada de ligar aceita (uma temporada longa cabe com folga). */
export const TORRENT_REF_LINKS_MAX = 500;
