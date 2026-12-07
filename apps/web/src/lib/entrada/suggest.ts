import { apiCall } from '../api';
import { applyTmdb, type Row } from './incoming-view';

/** Busca os detalhes do TMDB da linha e aplica a sugestão. Sem TMDB, ou se a busca falha, a linha volta como está: o dono ainda pode classificar à mão. */
export async function withSuggestion(row: Row): Promise<Row> {
  if (!row.tmdb) return row;
  try {
    return applyTmdb(row, await apiCall('tmdbDetails', { params: { kind: row.tmdb.tmdbKind, id: row.tmdb.tmdbId } }));
  } catch {
    return row;
  }
}
