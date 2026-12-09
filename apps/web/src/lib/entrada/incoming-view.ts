import type { Category, Genre, IncomingFileSchema, TitleKind, TmdbKind } from '@friend-cine/shared';
import type { z } from 'zod';
import { genreLabel } from '../catalogo/genre-tree';
import { formatBytes } from '../ui/format';
import { defaultSubtitleIds } from './subtitle-choice';

/** Categorias e gêneros do catálogo, com os rótulos já montados uma vez (o gênero sai como "Fantasia › Isekai"). */
export type Catalog = { categories: Category[]; genres: Genre[]; catLabels: Map<number, string>; genLabels: Map<number, string> };
/** O catálogo da tela: ainda vindo, falhou, ou pronto. Nunca se confunde "não veio" com "não tem". */
export type CatalogState = 'carregando' | 'falhou' | Catalog;

export const buildCatalog = (categories: Category[], genres: Genre[]): Catalog => ({
  categories,
  genres,
  catLabels: new Map(categories.map((c) => [c.id, c.name])),
  genLabels: new Map(genres.map((g) => [g.id, genreLabel(g, genres)])),
});

/** ChipInput trabalha com rótulos e a linha guarda ids: ids que o catálogo não conhece não viram etiqueta. */
export const labelsOf = (ids: number[], names: Map<number, string>): string[] => ids.flatMap((id) => names.get(id) ?? []);
/** Rótulos de volta para ids. Rótulos iguais mantêm os ids que a linha já tinha (`current`), sem trocar um pelo outro. */
export function idsOf(labels: string[], names: Map<number, string>, current: number[] = []): number[] {
  const used = new Set<number>();
  return labels.flatMap((l) => {
    const id = [...current, ...names.keys()].find((i) => names.get(i) === l && !used.has(i));
    if (id === undefined) return [];
    used.add(id);
    return id;
  });
}

export type IncomingFile = z.infer<typeof IncomingFileSchema>;

/** Uma linha da lista de pendentes: o que a tela mostra e edita. Números ficam como texto, como nos campos. */
export type Row = {
  id: number;
  filename: string;
  sizeLabel: string;
  /** formato sugerido, editável quando o título é novo */
  kind: TitleKind;
  /** ids de Category e Genre do título novo; o TMDB sugere e o dono tira o que não serve */
  categories: number[];
  genres: number[];
  /** o que a sugestão do TMDB pôs na linha (para desmarcar tirar); null enquanto não houve sugestão */
  tmdbSuggested: { categories: number[]; genres: number[] } | null;
  /** a busca da sugestão falhou: a linha segue classificável à mão */
  tmdbFailed: boolean;
  mode: 'new' | 'existing';
  title: string;
  year: string;
  season: string;
  episode: string;
  tmdb: { tmdbId: number; tmdbKind: TmdbKind; name: string; year: number | null; posterPath: string | null } | null;
  /** o título do acervo com o mesmo TMDB, como a API listou; a linha vira "existente" quando a tela o encontra */
  existing: IncomingFile['existing'];
  /** temporada e episódio que a API sugeriu: a validação só avisa se o dono os manteve */
  suggestedSeason: number | null;
  suggestedEpisode: number | null;
  useTmdb: boolean;
  titleId: number | null;
  titleKind: TitleKind | null;
  /** classificação do título existente escolhido, só para leitura */
  titleCategories: number[];
  titleGenres: number[];
  /** o torrent de onde o vídeo veio e as legendas dele; null para arquivo enviado */
  torrent: IncomingFile['torrent'];
  /** ids das legendas do torrent marcadas para ligar ao classificar */
  subtitleIds: number[];
  selected: boolean;
  status: 'idle' | 'busy' | 'error';
  message: string;
};

export type ClassifyBody = {
  titleId?: number;
  newTitle?: { kind: TitleKind; name: string; year: number | null; categories: number[]; genres: number[]; tmdbId?: number; tmdbKind?: TmdbKind; posterPath?: string | null };
  seasonNumber?: number | null;
  episodeNumber?: number | null;
  /** só em vídeo de torrent: as legendas marcadas */
  subtitleFileIds?: number[];
};

/** O nome vem da API; se vier com pasta (de qualquer sistema), fica só o último pedaço. */
const baseName = (filename: string) => filename.split(/[\\/]/).at(-1) || filename;
const text = (n: number | null) => (n === null ? '' : String(n));

export function toRow(f: IncomingFile): Row {
  const s = f.suggestion;
  return {
    id: f.id,
    filename: baseName(f.filename),
    sizeLabel: formatBytes(f.size),
    kind: f.suggestedKind,
    categories: [],
    genres: [],
    tmdbSuggested: null,
    tmdbFailed: false,
    mode: 'new',
    title: s.title,
    year: text(s.year),
    season: text(s.season),
    episode: text(s.episode),
    tmdb: s.tmdb && { tmdbId: s.tmdb.tmdbId, tmdbKind: s.tmdb.tmdbKind, name: s.tmdb.name, year: s.tmdb.year, posterPath: s.tmdb.posterPath },
    existing: f.existing,
    suggestedSeason: s.season,
    suggestedEpisode: s.episode,
    useTmdb: s.tmdb !== null,
    titleId: null,
    titleKind: null,
    titleCategories: [],
    titleGenres: [],
    torrent: f.torrent,
    subtitleIds: defaultSubtitleIds(f.torrent?.subtitles ?? []),
    selected: false,
    status: 'idle',
    message: '',
  };
}

const norm = (v: string) => v.replace(/\([^)]*\)/g, '').normalize('NFD').replace(/\p{M}/gu, '').replace(/\s+/g, ' ').trim().toLowerCase();

/**
 * A linha já vem apontando para o título do acervo: primeiro o que tem o mesmo TMDB (`existing`, se `titles` o traz, com a
 * classificação que `existing` não tem), depois o de mesmo nome (sem acento, caixa nem observação entre parênteses, como o ano).
 */
export function matchExisting(row: Row, titles: ExistingTitle[]): Row {
  const year = number(row.year);
  // por nome só serve o mesmo formato, sem TMDB diferente e (filme) do mesmo ano; na dúvida a linha fica "Título novo"
  const sameWork = (t: ExistingTitle) =>
    norm(t.name) === norm(row.title) &&
    t.kind === row.kind &&
    !(row.tmdb && t.tmdbId != null && t.tmdbId !== row.tmdb.tmdbId) &&
    (t.kind === 'series' || year === null || Number.isNaN(year) || t.year == null || t.year === year);
  const hit = titles.find((t) => t.id === row.existing?.titleId) ?? titles.find(sameWork);
  return hit ? { ...row, mode: 'existing', ...existingOf(hit), title: hit.name } : row;
}

export type ExistingTitle = { id: number; name: string; kind: TitleKind; year?: number | null; tmdbId?: number | null; categories: { id: number }[]; genres: { id: number }[] };
/** Os campos da linha que descrevem o título existente escolhido. */
export const existingOf = (t: ExistingTitle) => ({
  titleId: t.id,
  titleKind: t.kind,
  titleCategories: t.categories.map((c) => c.id),
  titleGenres: t.genres.map((g) => g.id),
});

/**
 * O que o TMDB sugere entra na linha: o formato dele e as categorias e gêneros que faltavam, só os que o catálogo tem
 * (id sem etiqueta não pode seguir escondido). `askedKind` é o formato da linha quando o pedido saiu: se o dono mudou
 * enquanto esperava, o formato dele fica. O dono tira o que não serve antes de classificar.
 */
export function applyTmdb(
  row: Row,
  d: { tmdbKind: TmdbKind; suggested: { categoryIds: number[]; genreIds: number[] } },
  catalog: Catalog,
  askedKind: TitleKind = row.kind,
): Row {
  const added = (have: number[], more: number[], known: Map<number, string>) => more.filter((id, i) => known.has(id) && !have.includes(id) && more.indexOf(id) === i);
  const categories = added(row.categories, d.suggested.categoryIds, catalog.catLabels);
  const genres = added(row.genres, d.suggested.genreIds, catalog.genLabels);
  return {
    ...row,
    kind: row.kind === askedKind ? (d.tmdbKind === 'tv' ? 'series' : 'movie') : row.kind,
    categories: [...row.categories, ...categories],
    genres: [...row.genres, ...genres],
    tmdbSuggested: { categories, genres },
    tmdbFailed: false,
  };
}

/** Desmarcar "Usar dados do TMDB" tira da linha o que a sugestão trouxe; o que o dono pôs fica. */
export const dropTmdb = (row: Row): Row => ({
  ...row,
  categories: row.categories.filter((id) => !row.tmdbSuggested?.categories.includes(id)),
  genres: row.genres.filter((id) => !row.tmdbSuggested?.genres.includes(id)),
  tmdbSuggested: null,
  tmdbFailed: false,
});

/** Recarga depois de um envio: linhas conhecidas mantêm a edição, novas entram (já com o que foi buscado para elas, se houver), as que sumiram saem. `prev` deve ser a lista de agora, lida depois de qualquer espera. */
export function mergeRows(prev: Row[], items: IncomingFile[], fetched: Map<number, Row> = new Map()): Row[] {
  const known = new Map(prev.map((r) => [r.id, r]));
  return items.map((f) => known.get(f.id) ?? fetched.get(f.id) ?? toRow(f));
}

/** Tipo que vale para a linha: o do título escolhido ou o do novo. */
export const effectiveKind = (r: Row): TitleKind => (r.mode === 'existing' ? (r.titleKind ?? r.kind) : r.kind);
export const hasEpisode = (r: Row) => effectiveKind(r) === 'series';

const number = (v: string) => (v.trim() === '' ? null : /^\d+$/.test(v.trim()) ? Number(v.trim()) : NaN);

/**
 * Aviso da linha em modo "existente" que mantém o título, a temporada e o episódio sugeridos quando o acervo já tem
 * a original desse episódio; null nos outros casos. A tela o mostra desde o carregamento e `validateRow` o devolve.
 */
export function existingNotice(r: Row): string | null {
  const e = r.existing;
  if (r.mode !== 'existing' || e === null || !e.episodeHasFile) return null;
  const same = r.titleId === e.titleId && number(r.season) === r.suggestedSeason && number(r.episode) === r.suggestedEpisode;
  return same ? 'Esse episódio já tem arquivo; troque a original pelo editor.' : null;
}

/** Mensagem do primeiro problema, ou null se a linha pode ser enviada. */
export function validateRow(r: Row): string | null {
  if (r.mode === 'existing' && r.titleId === null) return 'Escolha um título existente ou passe para novo título.';
  if (r.mode === 'new' && r.title.trim() === '') return 'Dê um nome ao título.';
  if (r.mode === 'new' && Number.isNaN(number(r.year))) return 'O ano deve ter só números.';
  if (hasEpisode(r) && Number.isNaN(number(r.season))) return 'A temporada deve ter só números.';
  if (hasEpisode(r) && Number.isNaN(number(r.episode))) return 'O episódio deve ter só números.';
  return existingNotice(r);
}

/** Estado da linha na triagem: pronto para confirmar, pede revisão (com o porquê), falhou no último envio ou classificando. */
export type RowTone = 'ready' | 'review' | 'error' | 'busy';
export function rowState(r: Row): { tone: RowTone; text: string } {
  if (r.status === 'busy') return { tone: 'busy', text: 'Classificando' };
  if (r.status === 'error') return { tone: 'error', text: r.message };
  const problem = validateRow(r);
  return problem ? { tone: 'review', text: problem } : { tone: 'ready', text: 'Pronto' };
}

/** O destino que a linha propõe, para o resumo: nome (vazio se ainda não há), se é do catálogo e "T2 E3" quando é episódio. */
export function destinationOf(r: Row): { name: string; existing: boolean; kind: TitleKind; episode: string | null } {
  const existing = r.mode === 'existing';
  const name = existing && r.titleId === null ? '' : r.title.trim();
  const [s, e] = [r.season.trim(), r.episode.trim()];
  const episode = hasEpisode(r) && (s || e) ? [s && `T${s}`, e && `E${e}`].filter(Boolean).join(' ') : null;
  return { name, existing, kind: effectiveKind(r), episode };
}

/** Frase do placar da Entrada: quantos esperam e quantos estão prontos ou pedem revisão; vazia sem linhas. */
export function tallyText(rows: Row[]): string {
  if (!rows.length) return '';
  const tones = rows.map((r) => rowState(r).tone);
  const ready = tones.filter((t) => t === 'ready').length;
  const review = tones.filter((t) => t === 'review' || t === 'error').length;
  const head = `${rows.length} ${rows.length === 1 ? 'arquivo esperando' : 'arquivos esperando'}`;
  if (rows.length === 1) return `${head}: ${ready ? 'pronto para confirmar' : review ? 'pede revisão' : 'classificando'}.`;
  if (ready === rows.length) return `${head}, todos prontos para confirmar.`;
  const parts = [ready && `${ready} ${ready === 1 ? 'pronto' : 'prontos'}`, review && `${review} para revisar`].filter(Boolean);
  return parts.length ? `${head}: ${parts.join(', ')}.` : `${head}.`;
}

/** Corpo de classifyIncoming: titleId ou newTitle, nunca os dois. Chame depois de validateRow. */
export function toClassify(r: Row, catalog: Catalog | null): ClassifyBody {
  const body: ClassifyBody =
    r.mode === 'existing' && r.titleId !== null
      ? { titleId: r.titleId }
      : {
          newTitle: {
            kind: r.kind,
            name: r.title.trim(),
            year: number(r.year),
            // só o que a tela mostra como etiqueta: sem catálogo, nada
            categories: catalog ? r.categories.filter((id) => catalog.catLabels.has(id)) : [],
            genres: catalog ? r.genres.filter((id) => catalog.genLabels.has(id)) : [],
            ...(r.useTmdb && r.tmdb ? { tmdbId: r.tmdb.tmdbId, tmdbKind: r.tmdb.tmdbKind, posterPath: r.tmdb.posterPath } : {}),
          },
        };
  if (hasEpisode(r)) {
    body.seasonNumber = number(r.season);
    body.episodeNumber = number(r.episode);
  }
  if (r.torrent !== null) body.subtitleFileIds = [...r.subtitleIds];
  return body;
}

/** Velocidade suavizada (bytes por segundo) a partir da última amostra. */
export const smoothSpeed = (prev: number, bytes: number, ms: number) => (prev > 0 ? prev * 0.7 + ((bytes / ms) * 1000) * 0.3 : (bytes / ms) * 1000);

/** Um envio em andamento ou terminado, como a lista de envios mostra. */
export type UploadItem = {
  id: number;
  name: string;
  size: number;
  sent: number;
  /** bytes por segundo, suavizado; 0 até a primeira amostra */
  speed: number;
  phase: 'sending' | 'paused' | 'done' | 'error';
  message: string;
};
