// Dados SIMULADOS do modo de desenvolvimento sem API. Cada item passa pelo schema do shared.
import {
  ActivitySchema, AudioTrackSchema, CollectionSchema, EpisodeListItemSchema, IMAGES_PREFIX, IncomingFileSchema, JobSchema, LooseSubtitleSchema, PlayableDetailSchema,
  CompanySchema, PersonSchema, RoomSchema, SeasonSchema, SubtitleTrackSchema, TitleDetailSchema, TitleListItemSchema, TitleSchema, VersionSchema,
  type Activity, type AgeRating, type AgeRatingSource, type CollectionRole, type EpisodeListItem, type Job, type Room, type Season, type SeasonListItem, type Slot, type TitleKind,
  type VersionState,
} from '@friend-cine/shared';
import type { z } from 'zod';
import { localToday } from '../lib/ui/format';

export type IncomingFile = z.infer<typeof IncomingFileSchema>;
export type LooseSubtitle = z.infer<typeof LooseSubtitleSchema>;
export type PlayableDetail =z.infer<typeof PlayableDetailSchema>;

// A captura abre por URL em um navegador limpo e usa os mesmos dados fictícios do mock.
export const capturePwa = new URLSearchParams(globalThis.location?.search).has('captura-pwa');
const mockLabel = capturePwa ? '' : ' (SIMULADO)';

const DEMO = '/s/simulado/demo'; // link assinado de mentira: o simulado ignora o token
export const MOCK_MASTER = `${DEMO}/master.m3u8`;
const THUMBS = `${DEMO}/thumbs/thumbs.vtt`;
const PREVIEW = `${DEMO}/preview.mp4`;
const nn = (n: number) => String(((n - 1) % 12) + 1).padStart(2, '0');
const ago = (hours: number) => new Date(Date.parse('2026-12-05T12:00:00Z') - hours * 3_600_000).toISOString();

// categorias, gêneros e tags simulados: lista pequena, sem a semente da API
type Names = Record<string, string>;
/** Nome para a tela: pt-BR, depois en, depois o primeiro que existir (a regra do `pickName` da API). */
export const pick = (names: Names) => names['pt-BR'] ?? names.en ?? Object.values(names)[0] ?? '';
export const categories: { id: number; slug: string; names: Names; position: number }[] = [
  { id: 1, slug: 'anime', names: { 'pt-BR': 'Anime', en: 'Anime' }, position: 0 },
  { id: 2, slug: 'documentario', names: { 'pt-BR': 'Documentário', en: 'Documentary' }, position: 1 },
];
const g = (id: number, pt: string, en: string, extra: { parentId?: number; categoryId?: number; tmdbGenreId?: number } = {}) => ({
  id, slug: null as string | null, names: { 'pt-BR': pt, en } as Names, parentId: extra.parentId ?? null, categoryId: extra.categoryId ?? null, tmdbGenreId: extra.tmdbGenreId ?? null,
});
export const genres = [
  g(1, 'Drama', 'Drama', { tmdbGenreId: 18 }), g(2, 'Ficção científica', 'Science Fiction', { tmdbGenreId: 878 }), g(3, 'Aventura', 'Adventure', { tmdbGenreId: 12 }),
  g(4, 'Crime', 'Crime', { tmdbGenreId: 80 }), g(5, 'Suspense', 'Thriller', { tmdbGenreId: 53 }), g(6, 'Fantasia', 'Fantasy', { tmdbGenreId: 14 }),
  g(7, 'Comédia', 'Comedy', { tmdbGenreId: 35 }), g(8, 'Mistério', 'Mystery', { tmdbGenreId: 9648 }), g(9, 'Romance', 'Romance', { tmdbGenreId: 10749 }),
  g(10, 'Isekai', 'Isekai', { parentId: 6, categoryId: 1 }), g(11, 'Natureza', 'Nature', { categoryId: 2 }),
];
// tags sem título também ficam: guardam o nome e as palavras-chave do TMDB que o dono acertou
export const tags: { id: number; names: Names; tmdbKeywordIds: number[] }[] = [
  { id: 1, names: { 'pt-BR': 'Distopia', en: 'dystopia' }, tmdbKeywordIds: [4565] },
  { id: 2, names: { 'pt-BR': 'Vingança', en: 'revenge' }, tmdbKeywordIds: [9748] },
];

type Spec = { id: number; kind: TitleKind; categories: string[]; name: string; year: number; genres: string[]; tags: string[]; runtime: number | null; overview: string; art: boolean };
const specs: Spec[] = [
  { id: 1, tags: ['Família', 'Memória'], kind: 'movie', categories: [], name: 'Rua das Acácias', year: 2019, genres: ['Drama'], runtime: 112, art: true, overview: 'Uma família disputa o sobrado da avó no último verão antes da demolição do quarteirão.' },
  { id: 2, tags: ['Espaço', 'Inteligência artificial'], kind: 'movie', categories: [], name: 'Nave Mãe', year: 2023, genres: ['Ficção científica', 'Aventura'], runtime: 128, art: true, overview: 'A tripulação de uma nave de carga descobre que a inteligência de bordo guarda um segredo sobre a rota.' },
  { id: 3, tags: ['Crime organizado'], kind: 'series', categories: [], name: 'Noites de Cobre', year: 2021, genres: ['Crime', 'Drama'], runtime: 48, art: true, overview: 'Numa cidade portuária, uma perita da polícia cruza com o homem que apagou o próprio passado.' },
  { id: 4, tags: ['Isolamento'], kind: 'movie', categories: [], name: 'Ilha Vazia', year: 2017, genres: ['Suspense'], runtime: 98, art: true, overview: 'Cinco amigos chegam a uma ilha sem sinal e percebem que a balsa de volta não existe.' },
  { id: 5, tags: ['Viagem', 'Jornada'], kind: 'series', categories: ['anime'], name: 'Kaze no Tabi', year: 2022, genres: ['Aventura', 'Fantasia'], runtime: 24, art: true, overview: 'Uma jovem cartógrafa segue o vento por seis reinos para refazer o mapa que o pai deixou incompleto.' },
  { id: 6, tags: ['Humor policial'], kind: 'series', categories: [], name: 'Delegacia 7', year: 2018, genres: ['Comédia'], runtime: 30, art: true, overview: 'O plantão noturno da menor delegacia da cidade, contado com muito café e pouquíssimo crime.' },
  { id: 7, tags: ['Memória', 'Isolamento'], kind: 'movie', categories: [], name: 'O Último Farol', year: 2020, genres: ['Drama', 'Mistério'], runtime: 105, art: true, overview: 'O faroleiro aposentado volta ao posto quando a luz se acende sozinha numa noite de tempestade.' },
  { id: 8, tags: ['Verão'], kind: 'movie', categories: [], name: 'Sombras de Verão', year: 2015, genres: ['Romance'], runtime: 94, art: false, overview: 'Dois estranhos dividem uma casa de praia por engano e combinam de não contar a ninguém.' },
  { id: 9, tags: ['Viagem'], kind: 'other', categories: ['documentario'], name: 'Rios Perdidos', year: 2024, genres: ['Natureza'], runtime: 72, art: true, overview: 'Uma expedição segue o curso de rios que desapareceram dos mapas e reaparecem na memória de quem vive perto.' },
  { id: 10, tags: ['Verão'], kind: 'movie', categories: [], name: 'Café com Trovões', year: 2012, genres: ['Comédia', 'Romance'], runtime: 101, art: true, overview: 'Uma confeiteira e um meteorologista disputam o mesmo ponto de esquina e a mesma chuva.' },
  { id: 11, tags: ['Espaço'], kind: 'movie', categories: ['anime'], name: 'Hoshi no Kakera', year: 2019, genres: ['Ficção científica'], runtime: 88, art: true, overview: 'Fragmentos de uma estrela caem sobre um vilarejo e cada um concede um desejo pequeno e perigoso.' },
  { id: 12, tags: [], kind: 'movie', categories: [], name: 'Sem Arquivo', year: 2025, genres: ['Drama'], runtime: null, art: true, overview: 'Título cadastrado sem nenhum vídeo ainda, para testar o estado vazio.' },
];
for (const name of new Set(specs.flatMap((s) => s.tags))) tags.push({ id: tags.length + 1, names: { 'pt-BR': name }, tmdbKeywordIds: [] });

// dados do TMDB por título, variados para a tela mostrar todos os badges: as seis faixas, a convertida dos EUA (2, 5, 11), a escolhida à mão (6),
// sem classificação (7, 12); 4K, 1080p, 720p e sem qualidade; áudio d = dublado, l = legendado, 5 = 5.1. `auto`: a faixa que a regra daria (a do 6
// é nula: sem TMDB, limpar a manual deixa sem classificação). O 6 e o 12 não têm TMDB. Trailer no 1, 2, 3 e 11; logo no 2, 7 e 11 (o destaque do
// início); o resto sem nenhum dos dois.
type Facts = {
  tmdb: number | null; rating: [AgeRating, AgeRatingSource] | null; auto?: [AgeRating, 'br' | 'us'] | null; quality: string | null; audio: string;
  vote?: [number, number]; tagline?: string; status?: string; release?: string; countries?: string[];
  // trailer: chave de formato válido (o vídeo não existe no YouTube); logo: SVG com o nome, servido pelo handler do mock
  trailer?: string; logo?: boolean;
};
const facts: Record<number, Facts> = {
  1: { tmdb: 9101, rating: ['12', 'br'], quality: '1080p', audio: 'dl5', vote: [7.4, 1832], tagline: 'Toda casa guarda um último verão.', status: 'Released', release: '2019-08-22', countries: ['BR'], trailer: 'SimAcacias1' },
  2: { tmdb: 9102, rating: ['14', 'us'], quality: '4K', audio: 'l', vote: [8.1, 12034], tagline: 'A rota mais longa é a que ninguém escolheu.', status: 'Released', release: '2023-04-13', countries: ['US', 'GB'], trailer: 'SimNaveMae2', logo: true },
  3: { tmdb: 9103, rating: ['16', 'br'], quality: '1080p', audio: 'dl', vote: [7.9, 654], status: 'Returning Series', release: '2021-03-04', countries: ['BR', 'PT'], trailer: 'SimCobre_03' },
  4: { tmdb: 9104, rating: ['18', 'br'], quality: '720p', audio: 'l', vote: [6.2, 1411], tagline: 'Não há volta.', status: 'Released', release: '2017-10-05', countries: ['AR', 'BR'] },
  5: { tmdb: 9002, rating: ['L', 'us'], quality: '1080p', audio: 'l', vote: [8.6, 2290], tagline: 'Siga o vento.', status: 'Returning Series', release: '2022-01-09', countries: ['JP'] },
  6: { tmdb: null, rating: ['14', 'manual'], auto: null, quality: '720p', audio: '' },
  7: { tmdb: 9107, rating: null, quality: null, audio: '', vote: [6.8, 97], status: 'Released', release: '2020-11-12', countries: ['PT'], logo: true },
  8: { tmdb: 9108, rating: ['12', 'br'], quality: '1080p', audio: 'd', vote: [5.9, 312], status: 'Released', release: '2015-01-15', countries: ['BR'] },
  9: { tmdb: 9109, rating: ['L', 'br'], quality: '1080p', audio: 'l5', vote: [7.1, 48], status: 'Released', release: '2024-06-05', countries: ['BR', 'PE', 'CO'] },
  10: { tmdb: 9110, rating: ['10', 'br'], quality: '720p', audio: 'dl', vote: [6.5, 803], tagline: 'Previsão: amor com pancadas de chuva.', status: 'Released', release: '2012-02-17', countries: ['BR'] },
  11: { tmdb: 9111, rating: ['12', 'us'], quality: '1080p', audio: 'l5', vote: [7.7, 1205], status: 'Released', release: '2019-07-19', countries: ['JP'], trailer: 'SimHoshi-11', logo: true },
  12: { tmdb: null, rating: null, quality: null, audio: '' },
};
/** Faixa automática de cada título (a que volta quando o dono limpa a escolha à mão). */
export const autoRatings = new Map(
  Object.entries(facts).map(([id, f]) => [Number(id), f.auto !== undefined ? f.auto : f.rating && f.rating[1] !== 'manual' ? (f.rating as [AgeRating, 'br' | 'us']) : null]),
);
const tmdbFields = (id: number) => {
  const f = facts[id]!;
  return {
    tmdbId: f.tmdb, tmdbKind: f.tmdb === null ? null : specs.find((s) => s.id === id)!.kind === 'series' ? 'tv' : 'movie',
    ageRating: f.rating?.[0] ?? null, ageRatingSource: f.rating?.[1] ?? null, voteAverage: f.vote?.[0] ?? null, voteCount: f.vote?.[1] ?? null,
    tagline: f.tagline ?? null, status: f.status ?? null, releaseDate: f.release ?? null, countries: f.countries ?? [], quality: f.quality,
    trailerKey: f.trailer ?? null, logoUrl: f.logo ? `${IMAGES_PREFIX}/logo-${id}.svg` : null,
  };
};
const audioOf = (id: number) => {
  const a = facts[id]?.audio ?? '';
  return { dubbed: a.includes('d'), subtitled: a.includes('l'), surround: a.includes('5') };
};

// elenco, direção, criação e empresas do TMDB, com ids nossos estáveis. Sem foto (as iniciais aparecem): 3, 6, 9 e 12. A Helena (1) está em
// quatro títulos e o Pedro (13) dirige dois, para o catálogo filtrado por pessoa; o 2 tem elenco comprido (a faixa rola), o 9 não tem elenco,
// o 3 tem dois criadores, o 10 dois diretores, o 5 dois canais e o 7 três produtoras. O 6 e o 12 (sem TMDB) e o 8 não têm empresa.
const NO_PHOTO = new Set([3, 6, 9, 12]);
export const people = [
  'Helena Prado', 'Caio Menezes', 'Marta Ribeiro', 'Jonas Albuquerque', 'Lia Takahashi', 'Rafael Duarte', 'Beatriz Nogueira', 'Otávio Lins',
  'Sofia Campos', 'Tiago Moura', 'Yuki Morita', 'Ana Clara Vieira', 'Pedro Henrique Sá', 'Kenji Arai', 'Haruka Sato', 'Nuno Ferraz',
  'Luíza Bastos', 'Davi Okonkwo', 'Irene Calado', 'Gustavo Teles', 'Mirela Antunes', 'Ícaro Dias',
].map((name, i) => PersonSchema.parse({ id: i + 1, tmdbId: 7000 + i + 1, name, photoUrl: NO_PHOTO.has(i + 1) ? null : `${IMAGES_PREFIX}/poster-${nn(i + 1)}.jpg` }));
type Credits = { directors?: number[]; creators?: number[]; cast?: [number, string | null][] };
const credits: Record<number, Credits> = {
  1: { directors: [7], cast: [[1, 'Dona Lúcia'], [2, 'Tavinho'], [3, 'Rita'], [6, 'Seu Armando'], [12, 'Cecília']] },
  2: {
    directors: [8],
    cast: [[4, 'Comandante Ribas'], [1, 'Dra. Ivone Sales'], [5, 'Aiko'], [17, 'Engenheira Tânia'], [18, 'Piloto Okafor'], [6, 'Voz de BÓRA'], [19, 'Mãe de Ribas'],
      [20, 'Cadete Nunes'], [21, 'Oficial de rota'], [22, 'Mecânico'], [2, null], [9, 'Controladora da base']],
  },
  3: { creators: [9, 10], cast: [[3, 'Perita Joana Leal'], [2, 'Mateus / Homem sem nome'], [12, 'Delegada Íris'], [16, 'Contrabandista']] },
  4: { directors: [13], cast: [[2, 'Bruno'], [6, 'Téo'], [3, 'Lívia'], [21, 'Barqueiro']] },
  5: { creators: [11], cast: [[14, 'Rin'], [15, 'Sora'], [5, 'Narradora']] },
  7: { directors: [13], cast: [[16, 'Dário, o faroleiro'], [1, 'Irmã Clotilde']] },
  8: { directors: [20], cast: [[1, 'Marina'], [4, 'Fábio']] },
  9: { directors: [7] },
  10: { directors: [7, 13], cast: [[12, 'Glória'], [4, 'Vicente'], [1, 'Tia Zezé']] },
  11: { directors: [11], cast: [[15, 'Hoshi'], [14, 'Tomo']] },
};
const companies = ['Sobrado Filmes', 'Órbita Produções', 'Maré Alta Conteúdo', 'Kumo Animation', 'Farol Pictures', 'Lume Documentários', 'Canal Porto', 'Kaze TV', 'Tela Viva']
  .map((name, i) => CompanySchema.parse({ id: i + 1, tmdbId: 8000 + i + 1, name, logoUrl: i % 3 === 0 ? `${IMAGES_PREFIX}/logo-${nn(i + 1)}.png` : null }));
const titleCompanies: Record<number, { studios?: number[]; networks?: number[] }> = {
  1: { studios: [1] }, 2: { studios: [2, 1] }, 3: { studios: [3], networks: [7] }, 4: { studios: [2] }, 5: { studios: [4], networks: [8, 9] },
  7: { studios: [5, 3, 1] }, 9: { studios: [6] }, 10: { studios: [1] }, 11: { studios: [4] },
};
const byId = <T extends { id: number }>(list: T[]) => (id: number) => list.find((x) => x.id === id)!;
const creditsOf = (titleId: number) => {
  const c = credits[titleId] ?? {};
  const person = byId(people);
  return { directors: (c.directors ?? []).map(person), creators: (c.creators ?? []).map(person), cast: (c.cast ?? []).map(([id, character]) => ({ ...person(id), character })) };
};
const companiesOf = (titleId: number) => {
  const c = titleCompanies[titleId] ?? {};
  return { studios: (c.studios ?? []).map(byId(companies)), networks: (c.networks ?? []).map(byId(companies)) };
};
/** Títulos em que a pessoa está no elenco, na direção ou na criação (o filtro `person` da lista). */
export const titlesWithPerson = (personId: number) =>
  new Set(Object.entries(credits).flatMap(([id, c]) => ([...(c.directors ?? []), ...(c.creators ?? []), ...(c.cast ?? []).map((x) => x[0])].includes(personId) ? [Number(id)] : [])));

// temporadas e episódios: [titleId, número da temporada, estados dos episódios; null = sem arquivo]
const seasonSpecs: [number, number, (VersionState | null)[]][] = [
  [3, 1, ['ready', 'ready', 'processing', 'queued']],
  [3, 2, ['ready', 'failed', null]],
  [6, 1, ['ready', 'ready', 'ready']],
  // o título 5 tem TMDB: o 4 (o arquivo 4 da Entrada aponta para ele) e o 5 existem sem arquivo, um com estreia futura e outro sem data
  [5, 1, ['ready', 'ready', 'off', null, null]],
];
// estreia do episódio 4 do título 5: daqui a 30 dias, calculada, para a tela nunca mostrar um "futuro" já vencido
const inThirtyDays = localToday(new Date(Date.now() + 30 * 86_400_000));
// filmes com arquivo: [titleId, estado da versão original]
const movieStates: [number, VersionState][] = [[1, 'ready'], [2, 'ready'], [4, 'ready'], [7, 'processing'], [8, 'ready'], [9, 'ready'], [10, 'ready'], [11, 'ready']];

// coleções simuladas: `items` na ordem de exibição; cada item é um título ou uma coleção filha
export type CollectionItemRow = ({ titleId: number } | { collectionId: number }) & { role: CollectionRole };
export type MockCollection = Omit<z.infer<typeof CollectionSchema>, 'name' | 'count'> & { items: CollectionItemRow[] };
export const collections: MockCollection[] = [
  {
    id: 1, names: { 'pt-BR': 'Saga das Estrelas (SIMULADO)' }, kind: 'saga', tmdbCollectionId: null, posterUrl: `${IMAGES_PREFIX}/poster-02.jpg`, backdropUrl: `${IMAGES_PREFIX}/backdrop-02.jpg`,
    items: [{ titleId: 2, role: 'main' }, { titleId: 11, role: 'spinoff' }], createdAt: ago(300), updatedAt: ago(20),
  },
  // um universo com uma franquia dentro: a franquia não aparece como raiz, e os títulos dela ganham a trilha "Universo › Franquia"
  {
    id: 2, names: { 'pt-BR': 'Universo Silêncio (SIMULADO)' }, kind: 'universe', tmdbCollectionId: null, posterUrl: `${IMAGES_PREFIX}/poster-07.jpg`, backdropUrl: `${IMAGES_PREFIX}/backdrop-07.jpg`,
    items: [{ collectionId: 3, role: 'main' }, { titleId: 1, role: 'related' }], createdAt: ago(290), updatedAt: ago(19),
  },
  {
    id: 3, names: { 'pt-BR': 'Trilogia do Isolamento (SIMULADO)' }, kind: 'franchise', tmdbCollectionId: null, posterUrl: `${IMAGES_PREFIX}/poster-04.jpg`, backdropUrl: `${IMAGES_PREFIX}/backdrop-04.jpg`,
    items: [{ titleId: 4, role: 'prequel' }, { titleId: 7, role: 'main' }], createdAt: ago(280), updatedAt: ago(18),
  },
];

export const categoryRef = (c: (typeof categories)[number]) => ({ id: c.id, slug: c.slug, name: pick(c.names) });
export const genreRef = (x: (typeof genres)[number]) => ({ id: x.id, name: pick(x.names), parentId: x.parentId });
export const tagRef = (x: (typeof tags)[number]) => ({ id: x.id, name: pick(x.names) });
/** Coleções em que o título está direto, com papel e posição. */
export const collectionRefs = (titleId: number) =>
  collections.flatMap((c) => {
    const position = c.items.findIndex((i) => 'titleId' in i && i.titleId === titleId);
    return position < 0 ? [] : [{ id: c.id, name: pick(c.names), kind: c.kind, role: c.items[position]!.role, position }];
  });
const byName = <T extends { names: Names }>(list: T[], name: string) => list.find((x) => pick(x.names) === name)!;

const titleBase = (s: Spec) => ({
  id: s.id, kind: s.kind, name: `${s.name}${mockLabel}`, originalName: s.categories.includes('anime') ? s.name : null, year: s.year, overview: s.overview,
  posterUrl: s.art ? `${IMAGES_PREFIX}/poster-${nn(s.id)}.jpg` : null, backdropUrl: s.art ? `${IMAGES_PREFIX}/backdrop-${nn(s.id)}.jpg` : null,
  categories: s.categories.map((slug) => categoryRef(categories.find((c) => c.slug === slug)!)),
  genres: s.genres.map((n) => genreRef(byName(genres, n))), tags: s.tags.map((n) => tagRef(byName(tags, n))), collections: collectionRefs(s.id),
  // o título 5 é o da Entrada simulada (9002, o mesmo da sugestão dos arquivos 4 e 5); os outros códigos não colidem com as sugestões
  ...tmdbFields(s.id), runtime: s.runtime, createdAt: ago(900 - s.id * 40), updatedAt: ago(100 - s.id),
});

const seasons: Season[] = [];
const episodes: EpisodeListItem[] = [];
const playableSpecs: { id: number; titleId: number; episodeId: number | null; state: VersionState; season: number; ep: number }[] = [];
let playableId = 0;
for (const [titleId, state] of movieStates) playableSpecs.push({ id: ++playableId, titleId, episodeId: null, state, season: 0, ep: 0 });
let episodeId = 0;
seasonSpecs.forEach(([titleId, number, states], i) => {
  const seasonId = i + 1;
  seasons.push(SeasonSchema.parse({ id: seasonId, titleId, number, name: `Temporada ${number}`, overview: null, posterUrl: null, createdAt: ago(800), updatedAt: ago(200) }));
  states.forEach((state, e) => {
    episodeId++;
    const pid = state ? ++playableId : null;
    if (pid && state) playableSpecs.push({ id: pid, titleId, episodeId, state, season: number, ep: e + 1 });
    episodes.push(EpisodeListItemSchema.parse({
      id: episodeId, seasonId, number: e + 1, name: `Episódio ${e + 1} (SIMULADO)`, overview: 'Resumo simulado do episódio, só para ocupar espaço na tela.',
      stillUrl: `${IMAGES_PREFIX}/still-${nn(episodeId)}.jpg`, airDate: titleId === 5 && !state ? (e === 3 ? inThirtyDays : null) : `2021-0${e + 1}-1${number}`, createdAt: ago(800), updatedAt: ago(200),
      playableId: pid, state, previewUrl: state === 'ready' ? PREVIEW : null, posterUrl: null,
    }));
  });
});

/** id do playable de um filme (season 0) ou de um episódio. */
const pidOf = (titleId: number, season = 0, ep = 0) => playableSpecs.find((p) => p.titleId === titleId && p.season === season && p.ep === ep)?.id ?? 0;

const titles = specs.map((s) =>
  TitleListItemSchema.parse({ ...titleBase(s), previewUrl: playableSpecs.some((p) => p.titleId === s.id && p.state === 'ready') ? PREVIEW : null }),
);

/** Refaz as referências guardadas nos títulos depois de renomear ou apagar um eixo, ou de mexer nas coleções. */
export function syncTitles() {
  for (const t of titles) {
    t.categories = t.categories.flatMap((r) => categories.filter((c) => c.id === r.id).map(categoryRef));
    t.genres = t.genres.flatMap((r) => genres.filter((x) => x.id === r.id).map(genreRef));
    t.tags = t.tags.flatMap((r) => tags.filter((x) => x.id === r.id).map(tagRef));
    t.collections = collectionRefs(t.id);
  }
}

/** Caminhos da raiz até a coleção; com vários pais, um caminho por pai. O servidor não deixa ciclo. */
export const collectionPaths = (id: number): { id: number; name: string }[][] => {
  const c = collections.find((x) => x.id === id);
  if (!c) return [];
  const me = { id, name: pick(c.names) };
  const parents = collections.filter((p) => p.items.some((i) => 'collectionId' in i && i.collectionId === id));
  return parents.length ? parents.flatMap((p) => collectionPaths(p.id).map((path) => [...path, me])) : [[me]];
};

// uma linha por posição, como no contrato; 2160p só ligada no filme em 2160p (id 2)
const slotStates = (state: VersionState, id: number): [Slot, VersionState][] =>
  state === 'ready'
    ? [['original', 'ready'], ['2160p', id === 2 ? 'ready' : 'off'], ['1080p', 'ready'], ['720p', 'ready'], ['360p', 'queued']]
    : [['original', state], ['2160p', 'off'], ['1080p', 'off'], ['720p', 'off'], ['360p', 'off']];
export const stamp = { createdAt: ago(300), updatedAt: ago(20) };
const source = (id: number, role: 'original' | 'custom', slot: Slot | null) => ({
  id, playableId: id % 1000, role, slot, size: 2_400_000_000, probe: { simulated: true }, duration: 120, videoCodec: 'h264', width: 1920, height: 1080, pixFmt: 'yuv420p', hdr: false, ...stamp,
  masterUrl: role === 'custom' ? `${MOCK_MASTER}?v=custom` : MOCK_MASTER, thumbsUrl: THUMBS, previewUrl: PREVIEW,
});

export const buildPlayable = (p: { id: number; titleId: number; episodeId: number | null; state: VersionState }): PlayableDetail => {
  const title = TitleSchema.parse(titles.find((t) => t.id === p.titleId));
  const ready = p.state === 'ready';
  // a versão própria vem antes da original de propósito: quem escolhe a fonte não pode depender da ordem
  const sources = [...(p.id === 1 ? [source(1001, 'custom', '720p')] : []), source(p.id, 'original', null)];
  const ep = p.episodeId === null ? undefined : episodes.find((e) => e.id === p.episodeId);
  const episode = ep ? { seasonNumber: seasons.find((s) => s.id === ep.seasonId)?.number ?? 0, number: ep.number, name: ep.name } : null;
  return PlayableDetailSchema.parse({
    playable: { id: p.id, titleId: p.titleId, episodeId: p.episodeId, ...stamp },
    title,
    episode,
    sources: ready ? sources : sources.map((s) => ({ ...s, thumbsUrl: null, previewUrl: null })),
    versions: slotStates(p.state, p.id).map(([slot, state], i) =>
      VersionSchema.parse({
        id: p.id * 10 + i, playableId: p.id, slot, state, origin: state === 'off' ? null : slot === 'original' ? 'passthrough' : slot === '720p' && p.id === 1 ? 'custom' : 'generated',
        sourceId: slot === '720p' && p.id === 1 ? 1001 : p.id, codec: state === 'ready' ? 'h264' : null,
        width: state === 'ready' ? { original: 1920, '2160p': 3840, '1080p': 1920, '720p': 1280, '360p': 640 }[slot] : null,
        height: state === 'ready' ? { original: 1080, '2160p': 2160, '1080p': 1080, '720p': 720, '360p': 360 }[slot] : null,
        bitrate: state === 'ready' ? 5_000_000 : null, error: state === 'failed' ? 'ffmpeg terminou com código 1 (simulado)' : null, ...stamp,
      }),
    ),
    audioTracks: [
      AudioTrackSchema.parse({ id: p.id * 10 + 1, sourceId: p.id, streamIndex: 1, language: 'pt-BR', label: 'Português', codec: 'aac', channels: 2, isOriginal: true, enabled: true, isDefault: true, state: ready ? 'ready' : 'processing', ...stamp }),
      AudioTrackSchema.parse({ id: p.id * 10 + 2, sourceId: p.id, streamIndex: 2, language: 'en', label: 'English', codec: 'ac3', channels: 6, isOriginal: false, enabled: true, isDefault: false, state: ready ? 'ready' : 'queued', ...stamp }),
    ],
    subtitleTracks: [
      SubtitleTrackSchema.parse({ id: p.id * 10 + 1, sourceId: p.id, streamIndex: 3, language: 'pt-BR', label: 'Português', format: 'subrip', forced: false, enabled: true, isDefault: true, supported: true, vttUrl: ready ? `${DEMO}/subs/pt.vtt` : null, state: ready ? 'ready' : 'queued', ...stamp }),
      SubtitleTrackSchema.parse({ id: p.id * 10 + 2, sourceId: p.id, streamIndex: 4, language: 'en', label: 'English', format: 'subrip', forced: false, enabled: true, isDefault: false, supported: true, vttUrl: ready ? `${DEMO}/subs/en.vtt` : null, state: ready ? 'ready' : 'queued', ...stamp }),
      SubtitleTrackSchema.parse({ id: p.id * 10 + 3, sourceId: p.id, streamIndex: 5, language: 'ja', label: null, format: 'hdmv_pgs_subtitle', forced: false, enabled: false, isDefault: false, supported: false, vttUrl: null, state: 'unsupported', ...stamp }),
    ],
    activeJobs: [],
  });
};
const playables: PlayableDetail[] = playableSpecs.map((p) => buildPlayable(p));

/** Detalhe do título montado a partir dos playables atuais (as mutações dos handlers mexem neles). */
export const titleDetail = (titleId: number) =>
  TitleDetailSchema.parse({
    ...titles.find((t) => t.id === titleId),
    audio: audioOf(titleId),
    credits: titles.find((t) => t.id === titleId)?.tmdbId === null ? creditsOf(0) : creditsOf(titleId),
    companies: titles.find((t) => t.id === titleId)?.tmdbId === null ? companiesOf(0) : companiesOf(titleId),
    playables: playables
      .filter((p) => p.playable.titleId === titleId)
      .map((p) => {
        const original = p.sources.find((s) => s.role === 'original');
        return {
          id: p.playable.id, episodeId: p.playable.episodeId, originalSourceId: original?.id ?? null,
          originalState: p.versions.find((v) => v.slot === 'original')?.state ?? null, posterUrl: null, previewUrl: original?.previewUrl ?? null,
        };
      }),
    collectionPaths: collectionRefs(titleId).flatMap((r) => collectionPaths(r.id)),
  });

// o alvo segue o tipo da tarefa: faixa de áudio, legenda, fonte (análise, miniaturas, prévia) ou versão
const target = (kind: Job['kind'], pid: number): Pick<Job, 'targetType' | 'targetId'> =>
  kind === 'audio' ? { targetType: 'audio_track', targetId: pid * 10 + 2 }
  : kind === 'subtitle' ? { targetType: 'subtitle_track', targetId: pid * 10 + 1 }
  : kind === 'video' ? { targetType: 'version', targetId: pid * 10 + 3 }
  : { targetType: 'source', targetId: pid };
const job = (id: number, kind: Job['kind'], resource: Job['resource'], state: Job['state'], pid: number | null, label: string, extra: Partial<Job> = {}) =>
  JobSchema.parse({
    id, kind, resource, state, progress: state === 'done' ? 1 : 0, fps: null, etaSeconds: null, payload: { simulated: true }, error: null, pid: null, attempts: 1,
    startedAt: state === 'queued' ? null : ago(2), finishedAt: ['done', 'failed', 'canceled'].includes(state) ? ago(1) : null,
    ...(pid ? target(kind, pid) : { targetType: null, targetId: null }), playableId: pid, label, createdAt: ago(3), updatedAt: ago(1), ...extra,
  });
const jobs: Job[] = [
  job(1, 'video', 'gpu', 'running', pidOf(3, 1, 3), 'Noites de Cobre T1:E3, 720p (SIMULADO)', { progress: 0.42, fps: 88, etaSeconds: 640 }),
  job(2, 'audio', 'cpu', 'running', pidOf(3, 1, 3), 'Noites de Cobre T1:E3, áudio English (SIMULADO)', { progress: 0.1, fps: null, etaSeconds: 95 }),
  job(3, 'video', 'gpu', 'queued', pidOf(3, 1, 4), 'Noites de Cobre T1:E4, 720p (SIMULADO)'),
  job(4, 'thumbnails', 'cpu', 'queued', pidOf(3, 1, 4), 'Noites de Cobre T1:E4, miniaturas (SIMULADO)'),
  job(5, 'probe', 'io', 'done', pidOf(1), 'Rua das Acácias, análise (SIMULADO)'),
  job(6, 'video', 'gpu', 'failed', pidOf(3, 2, 2), 'Noites de Cobre T2:E2, 1080p (SIMULADO)', { error: 'ffmpeg terminou com código 1 (simulado)', attempts: 2 }),
  job(7, 'preview', 'cpu', 'canceled', pidOf(4), 'Ilha Vazia, prévia (SIMULADO)'),
  job(8, 'subtitle', 'io', 'running', pidOf(7), 'O Último Farol, legenda Português (SIMULADO)', { progress: 0.6, etaSeconds: 12 }),
];
// uma legenda enviada (sem fluxo no arquivo) no primeiro vídeo pronto
const withSubs = playables.find((p) => p.subtitleTracks[0]?.state === 'ready');
if (withSubs) withSubs.subtitleTracks.push(SubtitleTrackSchema.parse({ id: withSubs.playable.id * 10 + 9, sourceId: withSubs.playable.id, streamIndex: null, language: 'pt-BR', label: 'Enviada PT-BR', format: 'webvtt', forced: false, enabled: true, isDefault: false, supported: true, vttUrl: `${DEMO}/subs/pt.vtt`, state: 'ready', ...stamp }));
for (const p of playables) p.activeJobs = jobs.filter((j) => j.playableId === p.playable.id && (j.state === 'queued' || j.state === 'running'));

// os arquivos 4 e 5 apontam para o título 5: o episódio 4 existe nas temporadas sem arquivo (episodeHasFile false), o 2 já tem
const incoming: IncomingFile[] = [
  { id: 1, filename: 'Noites.de.Cobre.S02E03.1080p.WEB-DL.mkv', size: 2_100_000_000, suggestedKind: 'series', suggestion: { title: 'Noites de Cobre', year: 2021, season: 2, episode: 3, tmdb: null }, existing: null },
  { id: 2, filename: 'Nave Mae (2023) 2160p HDR.mkv', size: 14_800_000_000, suggestedKind: 'movie', suggestion: { title: 'Nave Mãe', year: 2023, season: null, episode: null, tmdb: { tmdbId: 9001, tmdbKind: 'movie', name: 'Nave Mãe (SIMULADO)', originalName: 'Mother Ship', year: 2023, overview: 'Resultado simulado do TMDB.', posterPath: '/simulado.jpg' } }, existing: null },
  { id: 3, filename: 'video-final-v2.mp4', size: 734_003_200, suggestedKind: 'movie', suggestion: { title: 'video final v2', year: null, season: null, episode: null, tmdb: null }, existing: null },
  { id: 4, filename: '[Grupo] Kaze no Tabi - 04 [720p].mkv', size: 410_000_000, suggestedKind: 'series', suggestion: { title: 'Kaze no Tabi', year: null, season: 1, episode: 4, tmdb: { tmdbId: 9002, tmdbKind: 'tv', name: 'Kaze no Tabi (SIMULADO)', originalName: '風の旅', year: 2022, overview: 'Série simulada do TMDB, de origem japonesa.', posterPath: '/simulado-2.jpg' } }, existing: { titleId: 5, name: 'Kaze no Tabi (SIMULADO)', kind: 'series', episodeHasFile: false } },
  // o aviso de episódio com arquivo aparece desde o carregamento da linha
  { id: 5, filename: '[Grupo] Kaze no Tabi - 02 [720p].mkv', size: 395_000_000, suggestedKind: 'series', suggestion: { title: 'Kaze no Tabi', year: null, season: 1, episode: 2, tmdb: { tmdbId: 9002, tmdbKind: 'tv', name: 'Kaze no Tabi (SIMULADO)', originalName: '風の旅', year: 2022, overview: 'Série simulada do TMDB, de origem japonesa.', posterPath: '/simulado-2.jpg' } }, existing: { titleId: 5, name: 'Kaze no Tabi (SIMULADO)', kind: 'series', episodeHasFile: true } },
  // vídeo de torrent: uma legenda do par, uma de outro idioma e uma já usada em outro episódio
  {
    id: 6, filename: 'Noites.de.Cobre.S01E05.1080p.mkv', size: 1_900_000_000, suggestedKind: 'series', suggestion: { title: 'Noites de Cobre', year: 2021, season: 1, episode: 5, tmdb: null }, existing: null,
    torrent: {
      id: 90, name: 'Noites de Cobre T1 completa',
      subtitles: [
        { fileId: 901, name: 'Noites.de.Cobre.S01E05.pt-BR.srt', language: 'pt-BR', size: 92_160, paired: true, usedIn: null },
        { fileId: 902, name: 'Noites.de.Cobre.S01E05.en.srt', language: 'en', size: 87_040, paired: false, usedIn: null },
        { fileId: 903, name: 'Noites.de.Cobre.S01E01.pt-BR.srt', language: 'pt-BR', size: 90_112, paired: true, usedIn: 'T1:E1' },
      ],
    },
  },
].map((f, i) => IncomingFileSchema.parse({ torrent: null, ...f, createdAt: ago(5 + i * 7) }));

// legendas soltas: sobraram de torrents sem vídeo; a segunda perdeu o torrent de origem
const looseSubtitles: LooseSubtitle[] = [
  { id: 1, name: 'Nave.Mae.2023.pt-BR.srt', language: 'pt-BR', size: 101_376, torrentName: 'Nave Mãe (2023)' },
  { id: 2, name: 'legenda-avulsa.srt', language: 'und', size: 45_056, torrentName: null },
].map((l, i) => LooseSubtitleSchema.parse({ ...l, createdAt: ago(30 + i * 40) }));

const activity: Activity[] = [
  { id: 1, actor: 'Dono', entity: 'title', entityId: 1, action: 'update', summary: 'Título "Rua das Acácias (SIMULADO)" editado', before: { year: 2018 }, after: { year: 2019 } },
  { id: 2, actor: 'Dono', entity: 'version', entityId: 12, action: 'activate', summary: 'Versão 720p ativada em "Rua das Acácias (SIMULADO)"', before: { state: 'off' }, after: { state: 'queued' } },
  { id: 3, actor: 'Ana', entity: 'incoming', entityId: 3, action: 'discard', summary: 'Arquivo "sample.mkv" descartado', before: { filename: 'sample.mkv' }, after: null },
  { id: 4, actor: 'Dono', entity: 'job', entityId: 6, action: 'retry', summary: 'Tarefa reiniciada: Noites de Cobre T2:E2, 1080p', before: { state: 'failed' }, after: { state: 'queued' } },
  { id: 5, actor: 'Dono', entity: 'playable', entityId: 3, action: 'classify', summary: 'Arquivo classificado como Noites de Cobre T1:E3', before: null, after: { titleId: 3 } },
  { id: 6, actor: 'Beto', entity: 'room', entityId: null, action: 'create', summary: 'Sala "Sessão de sexta" criada', before: null, after: { name: 'Sessão de sexta' } },
].map((a, i) => ActivitySchema.parse({ ...a, accountId: null, at: ago(i * 9 + 1), createdAt: ago(i * 9 + 1), updatedAt: ago(i * 9 + 1) }));

const rooms: Room[] = [
  { id: 'sala-sexta', name: 'Sessão de sexta', playableId: pidOf(1), titleName: `Rua das Acácias${mockLabel}`, episodeLabel: null, posterUrl: `${IMAGES_PREFIX}/poster-01.jpg`, memberCount: 3, hasPassword: false },
  { id: 'sala-serie', name: 'Maratona de cobre', playableId: pidOf(3, 1, 2), titleName: `Noites de Cobre${mockLabel}`, episodeLabel: 'T1:E2', posterUrl: `${IMAGES_PREFIX}/poster-03.jpg`, memberCount: 1, hasPassword: false },
  // senha em mocks/room-passwords.ts
  { id: 'sala-trancada', name: 'Só convidados', playableId: pidOf(1), titleName: `Rua das Acácias${mockLabel}`, episodeLabel: null, posterUrl: `${IMAGES_PREFIX}/poster-01.jpg`, memberCount: 2, hasPassword: true },
].map((r, i) => RoomSchema.parse({ ...r, createdAt: ago(2 + i) }));

export const fixtures = {
  titles,
  categories,
  genres,
  tags,
  collections,
  titleDetails: specs.map((s) => titleDetail(s.id)),
  seasons,
  episodes,
  playables,
  incoming,
  looseSubtitles,
  jobs,
  activity,
  rooms,
};
export type Fixtures = typeof fixtures;

/** A temporada como a listagem a devolve: o número de episódios com arquivo é contado na hora (as rotas simuladas mexem nos episódios). */
export const seasonListItem = (s: Season): SeasonListItem => ({
  ...s, episodesWithFile: fixtures.episodes.filter((e) => e.seasonId === s.id && e.playableId !== null).length,
});
