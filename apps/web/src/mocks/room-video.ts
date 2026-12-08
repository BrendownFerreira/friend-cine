// O que a API monta para a sala a partir do banco (rooms/video.ts), sobre os dublês.
import type { NextEpisode, Room } from '@friend-cine/shared';
import { fixtures } from './fixtures';

export function mockRoomVideo(playableId: number): (Pick<Room, 'playableId' | 'titleName' | 'episodeLabel' | 'posterUrl'> & { ready: boolean }) | null {
  const p = fixtures.playables.find((x) => x.playable.id === playableId);
  if (!p) return null;
  const ep = fixtures.episodes.find((e) => e.playableId === playableId);
  const season = ep && fixtures.seasons.find((s) => s.id === ep.seasonId);
  return {
    playableId,
    titleName: p.title.name,
    episodeLabel: ep && season ? `T${season.number}:E${ep.number}` : null,
    posterUrl: p.title.posterUrl,
    ready: p.versions.find((v) => v.slot === 'original')?.state === 'ready',
  };
}

export function mockNextEpisode(playableId: number): NextEpisode | null {
  const cur = fixtures.episodes.find((e) => e.playableId === playableId);
  const curSeason = cur && fixtures.seasons.find((s) => s.id === cur.seasonId);
  if (!cur || !curSeason) return null;
  const next = fixtures.episodes
    .flatMap((e) => {
      const s = fixtures.seasons.find((x) => x.id === e.seasonId);
      // temporada 0 (especiais) fica fora da ordem, salvo quando o atual é dela
      return s && s.titleId === curSeason.titleId && (s.number === 0) === (curSeason.number === 0) ? [{ e, s }] : [];
    })
    .filter(({ e, s }) => s.number > curSeason.number || (s.number === curSeason.number && e.number > cur.number))
    .sort((a, b) => a.s.number - b.s.number || a.e.number - b.e.number)[0];
  if (!next) return null;
  return {
    episodeId: next.e.id, label: `T${next.s.number}:E${next.e.number}`, name: next.e.name, playableId: next.e.playableId, ready: next.e.state === 'ready',
  };
}
