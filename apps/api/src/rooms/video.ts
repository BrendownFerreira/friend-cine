import { WATCHABLE_VERSION } from '../media/service.js';
import { IMAGES_PREFIX, type NextEpisode, type Room } from '@friend-cine/shared';
import type { Db } from '../db/index.js';

export type RoomVideo = Pick<Room, 'playableId' | 'titleName' | 'episodeLabel' | 'posterUrl'> & { duration: number | null; ready: boolean };

export const episodeLabel = (season: number, episode: number): string => `T${season}:E${episode}`;

// a condição do master (media/service.ts): versão pronta com HLS gravado e o áudio resolvido
const readyVersions = { where: WATCHABLE_VERSION, select: { id: true }, take: 1 } as const;

export async function loadRoomVideo(db: Db, playableId: number): Promise<RoomVideo | null> {
  const p = await db.playable.findUnique({
    where: { id: playableId },
    select: {
      title: { select: { name: true, posterPath: true } },
      episode: { select: { number: true, season: { select: { number: true } } } },
      sources: { where: { role: 'original' }, select: { duration: true }, take: 1 },
      versions: readyVersions,
    },
  });
  if (!p) return null;
  return {
    playableId,
    titleName: p.title.name,
    episodeLabel: p.episode ? episodeLabel(p.episode.season.number, p.episode.number) : null,
    posterUrl: p.title.posterPath ? `${IMAGES_PREFIX}/${p.title.posterPath}` : null,
    duration: p.sources[0]?.duration ?? null,
    ready: p.versions.length > 0,
  };
}

export async function nextEpisode(db: Db, playableId: number): Promise<NextEpisode | null> {
  const cur = await db.playable.findUnique({
    where: { id: playableId },
    select: { titleId: true, episode: { select: { number: true, season: { select: { number: true } } } } },
  });
  if (!cur?.episode) return null;
  const { number: season } = cur.episode.season;
  const eps = await db.episode.findMany({
    where: { season: { titleId: cur.titleId, ...(season === 0 ? { number: 0 } : { number: { gt: 0 } }) } },
    select: {
      id: true, number: true, name: true, season: { select: { number: true } },
      playables: { orderBy: { id: 'asc' }, take: 1, select: { id: true, versions: readyVersions } },
    },
  });
  const after = eps
    .filter((e) => e.season.number > season || (e.season.number === season && e.number > cur.episode!.number))
    .sort((a, b) => a.season.number - b.season.number || a.number - b.number)[0];
  if (!after) return null;
  const pl = after.playables[0];
  return {
    episodeId: after.id,
    label: episodeLabel(after.season.number, after.number),
    name: after.name,
    playableId: pl?.id ?? null,
    ready: !!pl?.versions.length,
  };
}
