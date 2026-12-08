import { normalizeLanguage, type TitleDetail } from '@friend-cine/shared';
import type { Tx } from './mappers.js';

// faixas padrão, da mais alta para a mais baixa; a altura equivalente alcança a faixa com 5% de folga
const STANDARD = [2160, 1440, 1080, 720, 480, 360];

const label = (h: number): string => (h === 2160 ? '4K' : `${h}p`);

/** Altura da `original`: a maior entre a real e a que a largura pede em 16:9 (filme em scope, 1920x800, vale 1080p). */
function originalRank(width: number | null, height: number | null): number | null {
  if (!width && !height) return null;
  const h = Math.max(height ?? 0, Math.round(((width ?? 0) * 9) / 16));
  return STANDARD.find((s) => h >= s * 0.95) ?? h;
}

/** Melhor qualidade pronta de cada título (uma consulta para todos): o slot vale por ele mesmo, a `original` pelas dimensões. */
// shortcut: carrega uma linha por versão pronta de cada episódio, trocar por SQL agrupado se séries longas pesarem na lista
export async function qualityByTitle(tx: Tx, titleIds: number[]): Promise<Map<number, string>> {
  const best = new Map<number, number>();
  if (!titleIds.length) return new Map();
  const versions = await tx.version.findMany({
    where: { state: 'ready', playable: { titleId: { in: titleIds } } },
    select: { slot: true, width: true, height: true, source: { select: { width: true, height: true } }, playable: { select: { titleId: true } } },
  });
  for (const v of versions) {
    const rank = v.slot === 'original' ? originalRank(v.width ?? v.source?.width ?? null, v.height ?? v.source?.height ?? null) : Number.parseInt(v.slot, 10);
    if (rank && rank > (best.get(v.playable.titleId) ?? 0)) best.set(v.playable.titleId, rank);
  }
  return new Map([...best].map(([id, rank]) => [id, label(rank)]));
}

// códigos que normalizeLanguage dá ao português (pt-PT também vira `por`)
const PORTUGUESE = ['pt-BR', 'por'];

/**
 * Badges de áudio do título: faixas prontas e ligadas das fontes de todos os vídeos dele. "Dublado" é áudio em português num título
 * cujo idioma original (do TMDB, `pt`) não é o português; sem o idioma original, vale a marca `isOriginal` da faixa.
 */
export async function audioOfTitle(tx: Tx, titleId: number, originalLanguage: string | null): Promise<TitleDetail['audio']> {
  const where = { state: 'ready', enabled: 1, source: { playable: { titleId } } };
  const originalIsPt = originalLanguage === null ? null : PORTUGUESE.includes(normalizeLanguage(originalLanguage));
  const [dubbed, subtitled, surround] = await Promise.all([
    originalIsPt === true ? null : tx.audioTrack.findFirst({
      where: { ...where, language: { in: PORTUGUESE }, ...(originalIsPt === null ? { isOriginal: 0 } : {}) }, select: { id: true },
    }),
    tx.subtitleTrack.findFirst({ where: { ...where, language: { in: PORTUGUESE }, forced: 0 }, select: { id: true } }),
    tx.audioTrack.findFirst({ where: { ...where, channels: { gte: 6 } }, select: { id: true } }),
  ]);
  return { dubbed: !!dubbed, subtitled: !!subtitled, surround: !!surround };
}
