import { apiCall } from '../api';
import { episodeLabel, watchState } from '../titulo/playable-state';
import { type ContinueCard, type Entry, type SeriesData, type TitleLite, parseEpisodeLabel, seriesCard } from './continue';

/** A imagem do episódio (a do TMDB), que só a lista da temporada traz; qualquer falha, null. */
async function stillOf(titleId: number, at: { season: number; number: number }): Promise<string | null> {
  try {
    const seasons = await apiCall('listSeasons', { params: { id: titleId }, query: { pageSize: 100 } });
    const season = seasons.items.find((s) => s.number === at.season);
    if (!season) return null;
    const eps = await apiCall('listEpisodes', { params: { id: season.id }, query: { pageSize: 200 } });
    return eps.items.find((e) => e.number === at.number)?.stillUrl ?? null;
  } catch {
    return null;
  }
}

/**
 * O cartão de uma série, com os dados de episódio que a lista de títulos não traz: o episódio do registro (`getPlayable`)
 * ou, se foi visto até o fim, o seguinte (`getNextEpisode`). Vídeo apagado, resposta com erro ou nada pronto para seguir: null.
 */
export async function loadSeriesCard(entry: Entry, title: TitleLite): Promise<ContinueCard | null> {
  try {
    const { progress } = entry;
    let data: SeriesData;
    let at: { season: number; number: number } | null;
    if (progress.finished) {
      const { next } = await apiCall('getNextEpisode', { params: { id: progress.playableId } });
      data = { next };
      at = next?.ready ? parseEpisodeLabel(next.label) : null;
    } else {
      const p = await apiCall('getPlayable', { params: { id: progress.playableId } });
      if (p.title.id !== title.id || !p.episode) return null;
      const originalState = p.versions.find((v) => v.slot === 'original')?.state ?? null;
      const canWatch = watchState({ originalState, versions: p.versions, sources: p.sources }).canWatch;
      data = { playable: { code: episodeLabel(p.episode.seasonNumber, p.episode.number), name: p.episode.name, canWatch } };
      at = { season: p.episode.seasonNumber, number: p.episode.number };
    }
    const card = seriesCard(entry, title, data);
    if (!card || !at) return card;
    const still = await stillOf(title.id, at);
    return still ? { ...card, image: still } : card;
  } catch {
    return null;
  }
}
