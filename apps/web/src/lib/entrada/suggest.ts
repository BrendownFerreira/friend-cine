import { apiCall } from '../api';
import type { Row } from './incoming-view';

type Details = Awaited<ReturnType<typeof fetchDetails>>;
const fetchDetails = (t: NonNullable<Row['tmdb']>) => apiCall('tmdbDetails', { params: { kind: t.tmdbKind, id: t.tmdbId } });

// episódios do mesmo seriado repetem o tmdbId: enquanto uma chamada está em voo, quem pede o mesmo TMDB recebe a mesma promessa
const inflight = new Map<string, Promise<Details | null>>();

/** Detalhes do TMDB da linha, ou null se a busca falhou (a linha segue classificável à mão e a tela avisa). */
export function detailsOf(t: NonNullable<Row['tmdb']>): Promise<Details | null> {
  const key = `${t.tmdbKind}:${t.tmdbId}`;
  let p = inflight.get(key);
  if (!p) {
    p = fetchDetails(t).then(
      (d) => (inflight.delete(key), d),
      () => (inflight.delete(key), null),
    );
    inflight.set(key, p);
  }
  return p;
}
