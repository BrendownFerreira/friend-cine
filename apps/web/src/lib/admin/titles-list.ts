import type { TitleListItem } from '@friend-cine/shared';

/** Valor do filtro de qualidade para os títulos sem nenhuma versão pronta. */
export const NO_QUALITY = '__sem__';
export type ReadyFilter = 'all' | 'ready' | 'none';

const RANK = ['4K', '1080p', '720p', '480p', '360p'];
const rank = (q: string) => (RANK.includes(q) ? RANK.indexOf(q) : RANK.length);

/** As qualidades que aparecem nos títulos carregados, da melhor para a pior. */
export const qualityChoices = (items: Pick<TitleListItem, 'quality'>[]): string[] =>
  [...new Set(items.flatMap((i) => (i.quality ? [i.quality] : [])))].sort((a, b) => rank(a) - rank(b) || a.localeCompare(b, 'pt-BR'));

/**
 * Filtros que a lista da API não faz: a qualidade pronta e se há versão pronta.
 * shortcut: a lista da API só traz a melhor qualidade pronta, não o estado de cada versão (na fila, com falha); quando ela trouxer, trocar `ready` por esse estado.
 */
export const filterTitles = <T extends Pick<TitleListItem, 'quality'>>(items: T[], quality: string, ready: ReadyFilter): T[] =>
  items.filter((i) => (!quality || (quality === NO_QUALITY ? i.quality === null : i.quality === quality)) && (ready === 'all' || (ready === 'ready') === (i.quality !== null)));
