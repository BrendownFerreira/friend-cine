import type { z } from 'zod';
import type { routes } from '@friend-cine/shared';

type SyncResult = z.infer<(typeof routes)['syncTitleTmdb']['response']>;

/** "1 episódio atualizado, 1 novo" / "2 episódios atualizados, 3 novos". */
export function syncResultText({ episodesUpdated: n, episodesCreated: m }: Pick<SyncResult, 'episodesUpdated' | 'episodesCreated'>): string {
  return `${n} ${n === 1 ? 'episódio atualizado' : 'episódios atualizados'}, ${m} ${m === 1 ? 'novo' : 'novos'}`;
}
