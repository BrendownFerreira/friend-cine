// Handlers do MSW: uma implementação por rota do contrato. As mutações alteram `fixtures` em memória.
import { IMAGES_PREFIX, IMDB_UNKNOWN, INVITE_INVALID, PUBLIC_ROUTES, RESET_INVALID, parseImdbId, routes, type CollectionItem, type ErrorCode, type RouteDef, type Slot } from '@friend-cine/shared';
import { delay, http, HttpResponse } from 'msw';
import {
  autoRatings, buildPlayable, capturePwa, categoryRef, fixtures, genreRef, people, pick, seasonListItem, stamp, syncTitles, tagRef, titleDetail, titlesWithPerson, type CollectionItemRow, type MockCollection,
} from './fixtures';
import { mockAdmin } from './admin';
import { mockAuth } from './auth';
import { mockLinks } from './convites';
import { mockDisk } from './disk';
import { mockProgress } from './progresso';
import { mockRoomPasswords } from './room-passwords';
import { mockRoomStart } from './room-start';
import { mockNextEpisode } from './room-video';
import { linkRef, lookupRef, refsOf, unlinkRef, updateRef } from './torrent-refs';
import { MockFail, addFile, addMagnet, controlTorrent, listTorrents, startTorrent } from './torrents';

type Collection = MockCollection;

// o TMDB simulado conhece só a série e o piloto do caso que motivou o id forçado
const filhos = { tmdbId: 1409, tmdbKind: 'tv' as const, name: 'Filhos da Anarquia (SIMULADO)', originalName: 'Sons of Anarchy', year: 2008, overview: 'Resultado simulado do TMDB.', posterPath: null };
function mockFind(ref: string) {
  const imdbId = parseImdbId(ref);
  if (imdbId === 'tt1124373') return { imdbId, tmdb: filhos, season: null, episode: null, episodeName: null };
  if (imdbId === 'tt1284388') return { imdbId, tmdb: filhos, season: 1, episode: 1, episodeName: 'Piloto' };
  throw new MockFail('NOT_FOUND', IMDB_UNKNOWN, 404);
}
type Names = Record<string, string>;
type Title = (typeof fixtures.titles)[number];

class Fail extends Error {
  constructor(
    readonly code: ErrorCode,
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}
// o progresso é da conta da sessão simulada; a conta de que a aba acha que é só serve para recusar, como na API
const minhaConta = (account: number) => {
  const id = mockAuth.me().account!.id;
  if (id !== account) throw new Fail('ACCOUNT_MISMATCH', 'A conta desta aba não é a da sessão. Recarregando a sessão.', 409);
  return id;
};
// a permissão da sessão simulada, como a guarda da API (só a conta convidadora fica aquém da admin)
const need = (permission: 'accounts.manage' | 'invites.manage') => {
  if (!mockAuth.can(permission)) throw new Fail('FORBIDDEN', 'Sua conta não tem permissão para isso', 403);
};
// a mensagem inteira vem de quem chama, com o gênero certo ("Sala não encontrada")
const must = <T>(value: T | undefined, message: string): T => {
  if (value === undefined) throw new Fail('NOT_FOUND', message, 404);
  return value;
};
// titles e playables são lidos por fixtures.ts como constantes: mutam no lugar, nunca são reatribuídos
const removeWhere = <T>(list: T[], drop: (item: T) => boolean) => {
  for (let i = list.length - 1; i >= 0; i--) if (drop(list[i] as T)) list.splice(i, 1);
};

// o contexto vem validado pelos schemas da rota; os tipos de cada rota não valem o custo aqui
/* eslint-disable @typescript-eslint/no-explicit-any */
type Ctx = { params: any; query: any; body: any; actor: string };
const now = () => new Date().toISOString();
const page = <T>(list: T[], q: { page: number; pageSize: number }) => ({ items: list.slice((q.page - 1) * q.pageSize, q.page * q.pageSize), total: list.length });
const nextId = (list: { id: number }[]) => Math.max(0, ...list.map((i) => i.id)) + 1;
const ok = { ok: true } as const;
const log = (c: Ctx, entity: string, entityId: number | null, action: string, summary: string, before: unknown = null, after: unknown = null) => {
  const at = now();
  [before, after] = [before && structuredClone(before), after && structuredClone(after)]; // o log guarda o retrato, não o objeto vivo
  fixtures.activity.unshift({ id: nextId(fixtures.activity), at, actor: c.actor, accountId: null, entity, entityId, action, before, after, summary, createdAt: at, updatedAt: at } as never);
};

const playableOf = (id: number) => must(fixtures.playables.find((p) => p.playable.id === id), 'Vídeo não encontrado');
const titleOf = (id: number) => must(fixtures.titles.find((t) => t.id === id), 'Título não encontrado');
const collectionOf = (id: number) => must(fixtures.collections.find((c) => c.id === id), 'Coleção não encontrada');
const categoryOf = (id: number) => must(fixtures.categories.find((c) => c.id === id), 'Categoria não encontrada');
const genreOf = (id: number) => must(fixtures.genres.find((g) => g.id === id), 'Gênero não encontrado');
const tagOf = (id: number) => must(fixtures.tags.find((t) => t.id === id), 'Tag não encontrada');

// nomes dobrados como o `name_fold` da API: minúsculas e sem acento
const fold = (s: string) => s.normalize('NFD').replace(/\p{Diacritic}/gu, '').trim().toLowerCase();
/** Nome repetido no mesmo idioma dentro do eixo: 409, como a API. */
const noClash = (list: { id: number; names: Names }[], names: Names, message: string, except?: number) => {
  const clash = list.some((x) => x.id !== except && Object.entries(names).some(([lang, n]) => x.names[lang] !== undefined && fold(x.names[lang]) === fold(n)));
  if (clash) throw new Fail('CONFLICT', message, 409);
};
/** Nome digitado na tela é pt-BR. */
const byPtName = <T extends { names: Names }>(list: T[], name: string) => list.find((x) => x.names['pt-BR'] !== undefined && fold(x.names['pt-BR']) === fold(name));
/** Gênero e tag pelo nome em qualquer idioma, o pedido primeiro (o findByName da API). */
const byAnyName = <T extends { names: Names }>(list: T[], name: string, lang = 'pt-BR') =>
  list.find((x) => x.names[lang] !== undefined && fold(x.names[lang]) === fold(name)) ?? list.find((x) => Object.values(x.names).some((n) => fold(n) === fold(name)));
const matches = (names: Names, q?: string) => !q || Object.values(names).some((n) => fold(n).includes(fold(q)));
const byName = <T extends { name: string }>(a: T, b: T) => a.name.localeCompare(b.name, 'pt-BR');
const uniqueById = <T extends { id: number }>(list: T[]) => list.filter((x, i) => list.findIndex((y) => y.id === x.id) === i);

const countOf = (key: 'categories' | 'genres' | 'tags', id: number) => fixtures.titles.filter((t) => t[key].some((r) => r.id === id)).length;
const toCategory = (c: (typeof fixtures.categories)[number]) => ({ ...c, name: pick(c.names), count: countOf('categories', c.id) });
const toGenre = (g: (typeof fixtures.genres)[number]) => ({ ...g, name: pick(g.names), count: countOf('genres', g.id) });
const toTag = (t: (typeof fixtures.tags)[number]) => ({ ...t, name: pick(t.names), count: countOf('tags', t.id) });
/** O gênero e todos os descendentes (filtrar pelo pai traz os filhos). */
const genreTree = (id: number): Set<number> => new Set([id, ...fixtures.genres.filter((g) => g.parentId === id).flatMap((g) => [...genreTree(g.id)])]);

const hasChild = (c: Collection, childId: number) => c.items.some((i) => 'collectionId' in i && i.collectionId === childId);
/** A coleção e todas as descendentes. */
const descendants = (id: number, acc = new Set<number>()) => {
  if (acc.has(id)) return acc;
  acc.add(id);
  for (const i of fixtures.collections.find((c) => c.id === id)?.items ?? []) if ('collectionId' in i) descendants(i.collectionId, acc);
  return acc;
};
// títulos apagados não contam: deleteTitle não mexe nas coleções
const isLive = (titleId: number) => fixtures.titles.some((t) => t.id === titleId);
/** Títulos da coleção e das descendentes, sem repetir. */
const titlesUnder = (id: number) =>
  new Set([...descendants(id)].flatMap((cid) => fixtures.collections.find((c) => c.id === cid)?.items.flatMap((i) => ('titleId' in i && isLive(i.titleId) ? [i.titleId] : [])) ?? []));
const toCollection = (c: Collection) => ({ ...c, items: undefined, name: pick(c.names), count: titlesUnder(c.id).size });
const newCollection = (data: Omit<Collection, 'id' | 'items' | 'createdAt' | 'updatedAt'>) => {
  const at = now();
  const col: Collection = { id: nextId(fixtures.collections), ...data, items: [], createdAt: at, updatedAt: at };
  fixtures.collections.push(col);
  return col;
};
const jobOf = (id: number) => must(fixtures.jobs.find((j) => j.id === id), 'Tarefa não encontrada');
const versionOf = (id: number, slot: Slot) => must(playableOf(id).versions.find((v) => v.slot === slot), 'Versão não encontrada');

type TagInput = { id: number } | { tmdbKeywordId: number; name: string } | { name: string };
const pushTag = (names: Names, tmdbKeywordIds: number[]) => {
  const tag = { id: nextId(fixtures.tags), names, tmdbKeywordIds };
  fixtures.tags.push(tag);
  return tag;
};
// palavra-chave do TMDB cai na tag ligada a ela; sem ligação, acha pelo nome (`en` primeiro) ou cria a tag com ele
const tagFor = (x: TagInput) => {
  if ('id' in x) return tagOf(x.id);
  if ('tmdbKeywordId' in x) {
    const found = fixtures.tags.find((t) => t.tmdbKeywordIds.includes(x.tmdbKeywordId)) ?? byAnyName(fixtures.tags, x.name, 'en');
    if (!found) return pushTag({ en: x.name }, [x.tmdbKeywordId]);
    if (!found.tmdbKeywordIds.includes(x.tmdbKeywordId)) found.tmdbKeywordIds.push(x.tmdbKeywordId);
    return found;
  }
  return byAnyName(fixtures.tags, x.name) ?? pushTag({ 'pt-BR': x.name }, []);
};
const genreFor = (x: number | { name: string }) => {
  if (typeof x === 'number') return genreOf(x);
  const found = byAnyName(fixtures.genres, x.name);
  if (found) return found;
  const genre = { id: nextId(fixtures.genres), slug: null, names: { 'pt-BR': x.name }, parentId: null, categoryId: null, tmdbGenreId: null };
  fixtures.genres.push(genre);
  return genre;
};

type CollectionInput = { id: number; role?: CollectionItemRow['role'] } | { tmdbId: number; name: string } | { name: string; kind?: Collection['kind'] };
// `{ name }` cria a coleção com a imagem do título; nome pt-BR que já existe usa a existente
const collectionFor = (t: Title, x: CollectionInput) => {
  if ('id' in x) return { col: collectionOf(x.id), role: x.role };
  if ('tmdbId' in x) {
    // a API normaliza o nome do TMDB ("X: Coleção" vira "X"); o mock só tira o sufixo
    const name = x.name.replace(/:?\s*Coleção$/i, '').trim();
    const found = fixtures.collections.find((k) => k.tmdbCollectionId === x.tmdbId) ?? byPtName(fixtures.collections, name);
    return { col: found ?? newCollection({ names: { 'pt-BR': name }, kind: 'franchise', tmdbCollectionId: x.tmdbId, posterUrl: null, backdropUrl: null }), role: undefined };
  }
  const found = byPtName(fixtures.collections, x.name);
  return { col: found ?? newCollection({ names: { 'pt-BR': x.name }, kind: x.kind ?? 'franchise', tmdbCollectionId: null, posterUrl: t.posterUrl, backdropUrl: t.backdropUrl }), role: undefined };
};
const isTitleItem = (titleId: number) => (i: CollectionItemRow) => 'titleId' in i && i.titleId === titleId;

/** Categorias, gêneros, tags e coleções do corpo do título: acha ou cria, como a API. Quem chama roda `syncTitles`. */
function classify(t: Title, body: any) {
  // tudo que pode dar 404 é conferido antes de criar gênero, tag ou coleção: nada fica gravado pela metade
  for (const id of body.categories ?? []) categoryOf(id);
  for (const x of body.genres ?? []) if (typeof x === 'number') genreOf(x);
  for (const x of (body.tags ?? []) as TagInput[]) if ('id' in x) tagOf(x.id);
  for (const x of (body.collections ?? []) as CollectionInput[]) if ('id' in x) collectionOf(x.id);
  const cats = body.categories?.map((id: number) => categoryRef(categoryOf(id)));
  const gens = body.genres?.map((x: number | { name: string }) => genreRef(genreFor(x)));
  const tgs = body.tags?.map((x: TagInput) => tagRef(tagFor(x)));
  if (cats) t.categories = uniqueById(cats);
  if (gens) t.genres = uniqueById(gens);
  if (tgs) t.tags = uniqueById(tgs);
  if (!body.collections) return;
  const chosen = (body.collections as CollectionInput[]).map((x) => collectionFor(t, x));
  for (const k of fixtures.collections) if (!chosen.some((c) => c.col === k)) k.items = k.items.filter((i) => !isTitleItem(t.id)(i));
  // quem já estava na coleção mantém a posição; o papel só muda quando vem no corpo
  for (const { col, role } of chosen) {
    const item = col.items.find(isTitleItem(t.id));
    if (item && role) item.role = role;
    if (!item) col.items.push({ titleId: t.id, role: role ?? 'main' });
  }
}

function createTitle(body: any) {
  const t: Title = {
    id: nextId(fixtures.titles), kind: body.kind, name: body.name, originalName: body.originalName ?? null, year: body.year ?? null, overview: body.overview ?? null,
    posterUrl: null, backdropUrl: null, categories: [], genres: [], tags: [], collections: [],
    tmdbId: body.tmdbId ?? null, tmdbKind: body.tmdbKind ?? null, runtime: body.runtime ?? null, ...stamp, previewUrl: null, quality: null,
    ageRating: body.ageRating ?? null, ageRatingSource: body.ageRating ? 'manual' : null, voteAverage: null, voteCount: null, tagline: null, status: null, releaseDate: null, countries: [],
    trailerKey: null, logoUrl: null,
  };
  classify(t, body); // antes do push: um 404 aqui não deixa o título na lista
  fixtures.titles.push(t);
  syncTitles();
  fixtures.titleDetails.push(titleDetail(t.id));
  return t;
}

function removePlayable(id: number, deleteOriginals: boolean, name: string) {
  removeWhere(fixtures.playables, (p) => p.playable.id === id);
  for (const r of fixtures.rooms) {
    if (r.playableId !== id) continue;
    mockRoomPasswords.delete(r.id);
    mockRoomStart.delete(r.id);
  }
  fixtures.rooms = fixtures.rooms.filter((r) => r.playableId !== id);
  const ep = fixtures.episodes.find((e) => e.playableId === id);
  if (ep) Object.assign(ep, { playableId: null, state: null, previewUrl: null });
  if (!deleteOriginals) {
    fixtures.incoming.push({
      id: nextId(fixtures.incoming), filename: `${name}.mkv`, size: 2_400_000_000, suggestedKind: 'movie', createdAt: now(),
      suggestion: { title: name, year: null, season: null, episode: null, tmdb: null }, existing: null, torrent: null,
    });
  }
}

// cenários da Fila no simulado: `?fila=vazia` mostra a fila sem nada; `?fila=sem-falha` tira as tarefas que falharam
const mockQueue = () => {
  const fila = new URLSearchParams(globalThis.location?.search ?? '').get('fila');
  return fila === 'vazia' ? [] : fila === 'sem-falha' ? fixtures.jobs.filter((j) => j.state !== 'failed') : fixtures.jobs;
};

// o site inteiro está atrás do login: só as rotas públicas respondem ao visitante. O simulado não confere permissão por rota.
function guard(name: keyof typeof routes) {
  if ((PUBLIC_ROUTES as readonly string[]).includes(name)) return;
  if (!mockAuth.logged()) throw new Fail('UNAUTHORIZED', 'Entre com a sua conta', 401);
  if (mockAuth.mustChange()) throw new Fail('FORBIDDEN', 'Troque a senha antes de continuar', 403);
}

const impl: Record<keyof typeof routes, (c: Ctx) => unknown> = {
  authMe: () => mockAuth.me(),
  authLogin: ({ body }) => {
    const r = mockAuth.login(body.username, body.password);
    if (r.status === 429) throw new Fail('TOO_MANY_REQUESTS', 'Muitas tentativas. Tente de novo em 30 s.', 429);
    if (r.status === 401) throw new Fail('UNAUTHORIZED', 'Usuário ou senha incorretos', 401);
    return { account: r.account };
  },
  authLogout: () => void mockAuth.logout(),
  authPassword: ({ body }) => {
    if (!mockAuth.logged()) throw new Fail('UNAUTHORIZED', 'Entre com a sua conta', 401);
    if (body.next === body.current) throw new Fail('VALIDATION', 'A senha nova precisa ser diferente da atual', 400);
    const a = mockAuth.changePassword(body.current, body.next);
    if (!a) throw new Fail('VALIDATION', 'Senha atual incorreta', 400);
    return { account: a };
  },
  listAccounts: () => (need('accounts.manage'), mockAdmin.listAccounts()),
  createAccount: (c) => {
    const a = mockAdmin.createAccount(c.body);
    log(c, 'account', a.id, 'create', `Conta "${a.username}" criada`, null, a);
    return a;
  },
  updateAccount: (c) => {
    const { account, what } = mockAdmin.updateAccount(c.params.id, c.body);
    log(c, 'account', account.id, 'update', `Conta "${account.username}" ${what}`, null, account);
    return account;
  },
  resetAccountPassword: (c) => {
    const a = mockAdmin.resetPassword(c.params.id);
    log(c, 'account', a.id, 'update', `Senha da conta "${a.username}" reposta`);
    return a;
  },
  endAccountSessions: (c) => {
    const { account, count } = mockAdmin.endAccountSessions(c.params.id);
    if (count > 0) log(c, 'account', account.id, 'logout', `Sessões da conta "${account.username}" encerradas (${count})`);
    return { count };
  },
  listRoles: () => (need('accounts.manage'), mockAdmin.listRoles()),
  createRole: (c) => {
    const r = mockAdmin.createRole(c.body);
    log(c, 'role', r.id, 'create', `Cargo "${r.name}" criado`, null, r);
    return r;
  },
  updateRole: (c) => {
    const r = mockAdmin.updateRole(c.params.id, c.body);
    log(c, 'role', r.id, 'update', `Cargo "${r.name}" editado`, null, r);
    return r;
  },
  deleteRole: (c) => {
    const r = mockAdmin.deleteRole(c.params.id);
    log(c, 'role', r.id, 'delete', `Cargo "${r.name}" apagado`, r);
    return ok;
  },
  listSessions: () => mockAdmin.listSessions(),
  endSession: (c) => {
    const username = mockAdmin.endSession(c.params.id);
    if (mockAdmin.isCurrentSession(c.params.id)) mockAuth.logout(); // a própria sessão: o cookie some, como na API
    log(c, 'session', c.params.id, 'logout', `Sessão de "${username}" encerrada`);
    return ok;
  },
  listSettings: () => mockAdmin.listSettings(),
  updateSetting: (c) => {
    const s = mockAdmin.updateSetting(c.params.key, c.body.value, mockAuth.me().account?.displayName ?? c.actor);
    log(c, 'setting', null, 'update', `Configuração "${s.key}" alterada`, null, s.value);
    return s;
  },
  // a guarda simulada já garante a sessão
  getProgress: ({ query }) => mockProgress.get(minhaConta(query.account)),
  syncProgress: ({ query, body }) => mockProgress.sync(minhaConta(query.account), body),
  inviteCheck: ({ body }) => ({ email: must(mockAuth.inviteEmail(body.token) ?? undefined, INVITE_INVALID) }),
  authRegister: ({ body }) => ({ account: must(mockAuth.register(body.token, body.password) ?? undefined, INVITE_INVALID) }),
  resetCheck: ({ body }) => ({ account: must(mockAuth.resetLabel(body.token) ?? undefined, RESET_INVALID) }),
  authReset: ({ body }) => {
    if (!mockAuth.useResetLink(body.token)) throw new Fail('NOT_FOUND', RESET_INVALID, 404);
    return ok;
  },
  authProfile: ({ body }) => ({ account: mockAuth.setDisplayName(body.displayName) }),
  listMySessions: () => ({ items: mockAuth.mySessions() }),
  endMySession: ({ params }) => {
    const r = mockAuth.endMySession(params.id);
    if (r === 'current') throw new Fail('CONFLICT', 'Para esta sessão, use "Sair"', 409);
    if (r === 'missing') throw new Fail('NOT_FOUND', 'Sessão não encontrada', 404);
    return ok;
  },
  listInvites: () => (need('invites.manage'), mockLinks.listInvites()),
  createInvite: (c) => {
    need('invites.manage');
    const role = mockAdmin.userRole();
    if (c.body.roleId !== undefined && c.body.roleId !== role.id) need('accounts.manage');
    const out = mockLinks.createInvite(c.body.email, c.body.roleId, mockAuth.me().account?.displayName ?? c.actor);
    log(c, 'invite', out.link.id, 'create', `Convite para "${out.link.email}" criado (${out.role.name})`, null, out.link);
    return { invite: out.link, token: out.token };
  },
  renewInvite: (c) => {
    need('invites.manage');
    const out = mockLinks.renewInvite(c.params.id, mockAuth.me().account?.displayName ?? c.actor);
    log(c, 'invite', out.link.id, 'create', `Convite para "${out.link.email}" gerado de novo`, out.before, out.link);
    return { invite: out.link, token: out.token };
  },
  revokeInvite: (c) => {
    need('invites.manage');
    const out = mockLinks.revokeInvite(c.params.id);
    log(c, 'invite', c.params.id, 'cancel', `Convite para "${out.email}" revogado`, out.before);
    return ok;
  },
  createResetLink: (c) => {
    need('accounts.manage');
    if (c.params.id === 1) throw new Fail('CONFLICT', 'Para a sua conta, use "Trocar senha"', 409);
    const label = mockAdmin.labelOf(c.params.id);
    const out = mockLinks.createResetLink(c.params.id, mockAuth.me().account?.displayName ?? c.actor);
    log(c, 'account', c.params.id, 'update', `Link de redefinição gerado para a conta "${label}"`);
    return out;
  },
  health: () => ({ status: 'ok', uptime: 3600, version: '3.0.0-simulado', tmdbAvailable: true, hwEncoder: 'h264_nvenc', dbDriver: 'sqlite', mediaServer: 'up' }),
  getDisk: () => mockDisk(),
  getTorrents: () => listTorrents(),
  addTorrentMagnet: (c) => addMagnet(c.body.magnet, c.actor),
  addTorrentFile: (c) => addFile(c.body.filename, c.body.content, c.actor),
  startTorrent: (c) => startTorrent(c.params.id, c.body.fileIds),
  controlTorrent: (c) => controlTorrent(c.params.id, c.params.action),
  getTitleTorrentRefs: ({ params }) => (titleOf(params.id), refsOf(params.id)),
  lookupTorrentRef: ({ body }) => lookupRef(body.magnet),
  linkTorrentRef: (c) => (titleOf(c.params.id), linkRef(c.params.id, c.body.magnet, c.body.links, c.actor)),
  updateTorrentRef: (c) => (titleOf(c.params.id), updateRef(c.params.id, c.params.refId, c.body.magnet)),
  unlinkTorrentRef: (c) => (unlinkRef(c.params.id), ok),
  getLooseSubtitles: () => ({ items: structuredClone(fixtures.looseSubtitles) }),
  deleteLooseSubtitle: (c) => {
    must(fixtures.looseSubtitles.find((l) => l.id === c.params.id), 'Legenda solta não encontrada');
    fixtures.looseSubtitles = fixtures.looseSubtitles.filter((l) => l.id !== c.params.id);
    return ok;
  },
  // a solta continua na lista: ela serve a vários vídeos
  attachLooseSubtitle: (c) => {
    const loose = must(fixtures.looseSubtitles.find((l) => l.id === c.body.looseId), 'Legenda solta não encontrada');
    return impl.addSubtitle({ ...c, body: { filename: loose.name, language: c.body.language, label: c.body.label } });
  },
  // números que variam um pouco a cada leitura, para a tela mostrar a atualização
  metrics: () => {
    const wobble = (base: number, spread: number) => base + (Math.random() - 0.5) * spread;
    const GB = 1024 ** 3;
    const count = (state: string) => mockQueue().filter((j) => j.state === state).length;
    return {
      at: now(),
      system: {
        cpu: { usage: wobble(38, 20), cores: 12, model: 'AMD Ryzen 5 5600G with Radeon Graphics' },
        memory: { total: 32 * GB, used: wobble(19.4, 1) * GB },
        disk: { total: 3726 * GB, free: 412 * GB },
        uptime: 9 * 86400 + 4 * 3600 + 17 * 60,
        loadAvg: [wobble(2.1, 0.4), 1.84, 1.52],
        platform: 'Linux 6.12.13-0-lts',
      },
      process: {
        uptime: 2 * 86400 + 3 * 3600, rss: wobble(212, 8) * 1024 ** 2, heapUsed: wobble(88, 6) * 1024 ** 2, heapTotal: 120 * 1024 ** 2, heapLimit: 2240 * 1024 ** 2,
        version: '3.0.0-simulado', node: 'v24.11.1', dbDriver: 'mysql', hwEncoder: 'h264_nvenc',
        jobs: { queued: count('queued'), running: count('running') },
      },
    };
  },
  listTitles: ({ query: q }) => {
    const text = q.q?.toLowerCase();
    const genreIds = q.genre ? genreTree(q.genre) : null;
    const inCollection = q.collection ? titlesUnder(q.collection) : null;
    const withPerson = q.person ? titlesWithPerson(q.person) : null;
    const list = fixtures.titles
      .filter((t) => (!q.kind || t.kind === q.kind) && (!q.category || t.categories.some((c) => c.slug === q.category)) && (!genreIds || t.genres.some((g) => genreIds.has(g.id)))
        && (!q.tag || t.tags.some((x) => x.id === q.tag)) && (!inCollection || inCollection.has(t.id)) && (!withPerson || withPerson.has(t.id)) && (!q.year || t.year === q.year) && (!text || t.name.toLowerCase().includes(text)))
      .sort((a, b) => (q.sort === 'year' ? (b.year ?? 0) - (a.year ?? 0) : q.sort === 'createdAt' ? b.createdAt.localeCompare(a.createdAt) : a.name.localeCompare(b.name, 'pt-BR')));
    return page(list, q);
  },
  getTitle: ({ params }) => must(fixtures.titleDetails.find((d) => d.id === params.id) && titleDetail(params.id), 'Título não encontrado'),
  createTitle: ({ body }) => createTitle(body),
  getPerson: ({ params }) => must(people.find((p) => p.id === params.id), 'Pessoa não encontrada'),
  updateTitle: (c) => {
    const t = titleOf(c.params.id);
    const patch = { ...c.body }; // as imagens vêm do TMDB pela API; aqui só os campos de texto
    for (const k of ['posterPath', 'backdropPath', 'categories', 'genres', 'tags', 'collections', 'ageRating']) delete patch[k];
    const before = { ...t };
    classify(t, c.body);
    Object.assign(t, patch, { updatedAt: now() });
    // sem vínculo os dados automáticos do TMDB somem, como na API; a faixa só se não for manual (créditos e empresas saem do detalhe)
    if (c.body.tmdbId === null) {
      if (before.ageRatingSource !== 'manual') [t.ageRating, t.ageRatingSource] = [null, null];
      Object.assign(t, { voteAverage: null, voteCount: null, tagline: null, status: null, releaseDate: null, countries: [], trailerKey: null, logoUrl: null });
    }
    // faixa à mão grava a origem manual; null volta na hora à automática, sem pedido ao TMDB
    if (c.body.ageRating !== undefined) {
      const auto = autoRatings.get(t.id) ?? null;
      [t.ageRating, t.ageRatingSource] = c.body.ageRating ? [c.body.ageRating, 'manual'] : auto ? auto : [null, null];
    }
    syncTitles();
    log(c, 'title', t.id, 'update', `Título "${t.name}" editado`, before, t);
    return t;
  },
  deleteTitle: (c) => {
    const t = titleOf(c.params.id);
    for (const p of fixtures.playables.filter((p) => p.playable.titleId === t.id)) removePlayable(p.playable.id, c.query.deleteOriginals, t.name);
    const seasonIds = fixtures.seasons.filter((s) => s.titleId === t.id).map((s) => s.id);
    fixtures.episodes = fixtures.episodes.filter((e) => !seasonIds.includes(e.seasonId));
    fixtures.seasons = fixtures.seasons.filter((s) => s.titleId !== t.id);
    removeWhere(fixtures.titles, (x) => x.id === t.id);
    fixtures.titleDetails = fixtures.titleDetails.filter((d) => d.id !== t.id);
    log(c, 'title', t.id, 'delete', `Título "${t.name}" apagado`, t, null);
    return ok;
  },
  listSeasons: ({ params, query }) => (titleOf(params.id), page(fixtures.seasons.filter((s) => s.titleId === params.id).sort((a, b) => a.number - b.number).map(seasonListItem), query)),
  listEpisodes: ({ params, query }) => {
    must(fixtures.seasons.find((s) => s.id === params.id), 'Temporada não encontrada');
    return page(fixtures.episodes.filter((e) => e.seasonId === params.id).sort((a, b) => a.number - b.number), query);
  },
  updateEpisode: (c) => {
    const e = must(fixtures.episodes.find((x) => x.id === c.params.id), 'Episódio não encontrado');
    Object.assign(e, c.body, { updatedAt: now() });
    log(c, 'episode', e.id, 'update', `Episódio ${e.number} editado`);
    return e;
  },
  // simulado: sem série do TMDB é 409, como a API; com ela, atualiza o que as fixtures já têm (o dublê não inventa temporada nem episódio)
  syncTitleTmdb: ({ params }) => {
    const t = titleOf(params.id);
    if (t.kind !== 'series' || t.tmdbKind !== 'tv' || t.tmdbId === null) throw new Fail('CONFLICT', 'Este título não tem série do TMDB', 409);
    const own = fixtures.seasons.filter((s) => s.titleId === t.id);
    const episodesUpdated = fixtures.episodes.filter((e) => own.some((s) => s.id === e.seasonId)).length;
    return { seasonsCreated: 0, seasonsUpdated: own.length, episodesCreated: 0, episodesUpdated };
  },
  // simulado: relê só o que é do TMDB (a nota ganha um voto, para a tela mostrar a troca); a faixa à mão fica. O título 7 falha, para a tela mostrar o erro
  refreshTitleTmdb: ({ params }) => {
    const t = titleOf(params.id);
    if (t.tmdbId === null) throw new Fail('CONFLICT', 'Este título não tem vínculo com o TMDB', 409);
    if (t.id === 7) throw new Fail('TMDB_UNAVAILABLE', 'O TMDB não respondeu agora (SIMULADO). Tente de novo daqui a pouco.', 503);
    const auto = autoRatings.get(t.id) ?? null;
    if (t.ageRatingSource !== 'manual') [t.ageRating, t.ageRatingSource] = auto ? auto : [null, null];
    if (t.voteCount !== null) t.voteCount++;
    t.updatedAt = now();
    return t;
  },
  tmdbSearch: ({ query: q }) => ({
    items: [
      { tmdbId: 9001, tmdbKind: q.kind ?? 'movie', name: `${q.q} (SIMULADO)`, originalName: q.q, year: q.year ?? 2023, overview: 'Resultado simulado do TMDB.', posterPath: '/simulado-1.jpg' },
      { tmdbId: 9002, tmdbKind: q.kind ?? 'tv', name: `${q.q}: a série (SIMULADO)`, originalName: null, year: 2020, overview: null, posterPath: null },
    ],
  }),
  tmdbFind: ({ params }) => mockFind(params.imdbId),
  tmdbDetails: ({ params }) => {
    const genres = [{ tmdbId: 18, name: 'Drama' }, { tmdbId: 14, name: 'Fantasia' }];
    const tv = params.kind === 'tv';
    const keyword = (tmdbId: number, name: string) => {
      const tag = fixtures.tags.find((t) => t.tmdbKeywordIds.includes(tmdbId));
      return { tmdbId, name, tagId: tag?.id ?? null, tagName: tag ? pick(tag.names) : null };
    };
    return {
      tmdbId: params.id, tmdbKind: params.kind, name: 'Título do TMDB (SIMULADO)', originalName: null, year: 2023, overview: 'Detalhe simulado do TMDB.',
      posterPath: '/simulado-1.jpg', genres, originalLanguage: tv ? 'ja' : 'en', runtime: 110, backdropPath: '/simulado-2.jpg',
      collection: params.kind === 'movie' ? { tmdbId: 131635, name: 'Jogos Vorazes: Coleção', posterPath: '/simulado-3.jpg', backdropPath: null } : null,
      // simulado: a série vem como anime japonês, para a tela mostrar a categoria sugerida
      suggested: {
        categoryIds: tv ? fixtures.categories.filter((c) => c.slug === 'anime').map((c) => c.id) : [],
        genreIds: fixtures.genres.filter((g) => genres.some((x) => x.tmdbId === g.tmdbGenreId)).map((g) => g.id),
      },
      keywords: [keyword(4565, 'dystopia'), keyword(9748, 'revenge'), keyword(1234, 'survival game')],
      ageRating: { value: tv ? '12' : '14', source: tv ? 'us' : 'br' }, voteAverage: 7.2, voteCount: 512, tagline: 'Frase simulada do TMDB.',
      status: tv ? 'Returning Series' : 'Released', releaseDate: '2023-05-10', countries: tv ? ['JP'] : ['US'],
    };
  },
  listCategories: () => ({ items: fixtures.categories.toSorted((a, b) => a.position - b.position).map(toCategory) }),
  createCategory: (c) => {
    const names: Names = c.body.names;
    noClash(fixtures.categories, names, 'Já existe uma categoria com esse nome');
    const base = fold(pick(names)).replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'categoria';
    let slug = base;
    for (let n = 2; fixtures.categories.some((x) => x.slug === slug); n++) slug = `${base}-${n}`;
    const cat = { id: nextId(fixtures.categories), slug, names, position: fixtures.categories.length };
    fixtures.categories.push(cat);
    log(c, 'category', cat.id, 'create', `Categoria "${pick(names)}" criada`, null, toCategory(cat));
    return toCategory(cat);
  },
  updateCategory: (c) => {
    const cat = categoryOf(c.params.id);
    const before = toCategory(cat);
    if (c.body.names) {
      noClash(fixtures.categories, c.body.names, 'Já existe uma categoria com esse nome', cat.id);
      cat.names = c.body.names;
    }
    if (c.body.position !== undefined) {
      const order = fixtures.categories.toSorted((a, b) => a.position - b.position).filter((x) => x !== cat);
      order.splice(c.body.position, 0, cat);
      order.forEach((x, i) => (x.position = i));
    }
    syncTitles();
    log(c, 'category', cat.id, 'update', `Categoria "${pick(cat.names)}" editada`, before, toCategory(cat));
    return toCategory(cat);
  },
  deleteCategory: (c) => {
    const cat = categoryOf(c.params.id);
    const before = toCategory(cat);
    removeWhere(fixtures.categories, (x) => x.id === cat.id);
    for (const g of fixtures.genres) if (g.categoryId === cat.id) g.categoryId = null;
    syncTitles();
    log(c, 'category', cat.id, 'delete', `Categoria "${before.name}" apagada`, before, null);
    return ok;
  },
  listGenres: ({ query }) => ({ items: fixtures.genres.filter((g) => matches(g.names, query.q)).map(toGenre).sort(byName) }),
  createGenre: (c) => {
    const { names, parentId, categoryId } = c.body as { names: Names; parentId?: number; categoryId?: number };
    if (parentId !== undefined) genreOf(parentId);
    if (categoryId !== undefined) categoryOf(categoryId);
    noClash(fixtures.genres, names, 'Já existe um gênero com esse nome');
    const genre = { id: nextId(fixtures.genres), slug: null, names, parentId: parentId ?? null, categoryId: categoryId ?? null, tmdbGenreId: null };
    fixtures.genres.push(genre);
    log(c, 'genre', genre.id, 'create', `Gênero "${pick(names)}" criado`, null, toGenre(genre));
    return toGenre(genre);
  },
  updateGenre: (c) => {
    const genre = genreOf(c.params.id);
    const before = toGenre(genre);
    const { names, parentId, categoryId } = c.body as { names?: Names; parentId?: number | null; categoryId?: number | null };
    if (names) noClash(fixtures.genres, names, 'Já existe um gênero com esse nome', genre.id);
    if (parentId) {
      genreOf(parentId);
      if (genreTree(genre.id).has(parentId)) throw new Fail('CONFLICT', 'Um gênero não pode ficar dentro dele mesmo', 409);
    }
    if (categoryId) categoryOf(categoryId);
    Object.assign(genre, names && { names }, parentId !== undefined && { parentId }, categoryId !== undefined && { categoryId });
    syncTitles();
    log(c, 'genre', genre.id, 'update', `Gênero "${pick(genre.names)}" editado`, before, toGenre(genre));
    return toGenre(genre);
  },
  deleteGenre: (c) => {
    const genre = genreOf(c.params.id);
    const before = toGenre(genre);
    removeWhere(fixtures.genres, (x) => x.id === genre.id);
    // os filhos vão para a raiz
    for (const g of fixtures.genres) if (g.parentId === genre.id) g.parentId = null;
    syncTitles();
    log(c, 'genre', genre.id, 'delete', `Gênero "${before.name}" apagado`, before, null);
    return ok;
  },
  listTags: ({ query }) => ({ items: fixtures.tags.filter((t) => matches(t.names, query.q)).map(toTag).sort(byName) }),
  updateTag: (c) => {
    const tag = tagOf(c.params.id);
    const before = toTag(tag);
    noClash(fixtures.tags, c.body.names, 'Já existe uma tag com esse nome', tag.id);
    tag.names = c.body.names;
    syncTitles();
    log(c, 'tag', tag.id, 'update', `Tag "${pick(tag.names)}" editada`, before, toTag(tag));
    return toTag(tag);
  },
  deleteTag: (c) => {
    const tag = tagOf(c.params.id);
    const before = toTag(tag);
    removeWhere(fixtures.tags, (x) => x.id === tag.id);
    syncTitles();
    log(c, 'tag', tag.id, 'delete', `Tag "${before.name}" apagada`, before, null);
    return ok;
  },
  listCollections: ({ query: q }) =>
    page(
      fixtures.collections
        .filter((c) => matches(c.names, q.q) && (!q.kind || c.kind === q.kind) && (!q.root || !fixtures.collections.some((p) => hasChild(p, c.id))))
        .map(toCollection)
        .sort((a, b) => fold(a.name).localeCompare(fold(b.name)) || a.id - b.id),
      q,
    ),
  getCollection: ({ params }) => {
    const c = collectionOf(params.id);
    const items = c.items.flatMap((i, position): CollectionItem[] =>
      'titleId' in i
        ? fixtures.titles.filter((t) => t.id === i.titleId).map((title) => ({ type: 'title', role: i.role, position, title }))
        : fixtures.collections.filter((k) => k.id === i.collectionId).map((k) => ({ type: 'collection', role: i.role, position, collection: toCollection(k) })),
    );
    const parents = fixtures.collections.filter((p) => hasChild(p, c.id)).map((p) => ({ id: p.id, name: pick(p.names) }));
    return { ...toCollection(c), parents, items };
  },
  createCollection: (c) => {
    const names: Names = c.body.names;
    noClash(fixtures.collections, names, 'Já existe uma coleção com esse nome');
    // a imagem do TMDB (posterPath) a API baixa; o mock só copia a do título
    const from = c.body.imageFromTitleId ? titleOf(c.body.imageFromTitleId) : null;
    const col = newCollection({
      names, kind: c.body.kind ?? 'franchise', tmdbCollectionId: c.body.tmdbCollectionId ?? null, posterUrl: from?.posterUrl ?? null, backdropUrl: from?.backdropUrl ?? null,
    });
    log(c, 'collection', col.id, 'create', `Coleção "${pick(names)}" criada`, null, toCollection(col));
    return toCollection(col);
  },
  updateCollection: (c) => {
    const col = collectionOf(c.params.id);
    const before = toCollection(col);
    if (c.body.names) noClash(fixtures.collections, c.body.names, 'Já existe uma coleção com esse nome', col.id);
    type ItemInput = ({ titleId: number } | { collectionId: number }) & { role?: CollectionItemRow['role'] };
    const input = c.body.items as ItemInput[] | undefined;
    if (input && new Set(input.map((i) => ('titleId' in i ? `t${i.titleId}` : `c${i.collectionId}`))).size !== input.length) throw new Fail('VALIDATION', 'Item repetido na lista', 400);
    // sem papel no corpo, o item que já estava mantém o dele
    const items = input?.map((i): CollectionItemRow => {
      const same = (x: CollectionItemRow) => ('titleId' in i ? 'titleId' in x && x.titleId === i.titleId : 'collectionId' in x && x.collectionId === i.collectionId);
      const role = i.role ?? col.items.find(same)?.role ?? 'main';
      if ('titleId' in i) {
        titleOf(i.titleId);
        return { titleId: i.titleId, role };
      }
      collectionOf(i.collectionId);
      if (descendants(i.collectionId).has(col.id)) throw new Fail('CONFLICT', 'Uma coleção não pode ficar dentro dela mesma', 409);
      return { collectionId: i.collectionId, role };
    });
    const poster = c.body.posterFromTitleId ? titleOf(c.body.posterFromTitleId) : null;
    const backdrop = c.body.backdropFromTitleId ? titleOf(c.body.backdropFromTitleId) : null;
    // a imagem vem de um título da coleção (já com os itens novos) ou das descendentes, como a API
    const inside = new Set((items ?? col.items).flatMap((i) => ('titleId' in i ? [i.titleId] : [...titlesUnder(i.collectionId)])));
    if ([poster, backdrop].some((t) => t && !inside.has(t.id))) throw new Fail('VALIDATION', 'A imagem tem de vir de um título da coleção ou de uma coleção de dentro dela', 400);
    if (c.body.names) col.names = c.body.names;
    if (c.body.kind) col.kind = c.body.kind;
    if (items) col.items = items;
    if (poster) col.posterUrl = poster.posterUrl;
    if (backdrop) col.backdropUrl = backdrop.backdropUrl;
    col.updatedAt = now();
    syncTitles();
    log(c, 'collection', col.id, 'update', `Coleção "${pick(col.names)}" editada`, before, toCollection(col));
    return toCollection(col);
  },
  // apaga só o grupo: as filhas ficam e, sem outro pai, viram raiz
  deleteCollection: (c) => {
    const col = collectionOf(c.params.id);
    const before = toCollection(col);
    removeWhere(fixtures.collections, (x) => x.id === col.id);
    for (const p of fixtures.collections) p.items = p.items.filter((i) => !('collectionId' in i && i.collectionId === col.id));
    syncTitles();
    log(c, 'collection', col.id, 'delete', `Coleção "${before.name}" apagada`, before, null);
    return ok;
  },
  // simulado: a primeira busca junta os títulos 1 e 3 numa coleção do TMDB; as seguintes não acham nada novo
  fillCollectionsFromTmdb: (c) => {
    const name = 'Coleção do TMDB (SIMULADO)';
    if (byPtName(fixtures.collections, name)) return { added: 0, collections: [] };
    const col = newCollection({ names: { 'pt-BR': name }, kind: 'franchise', tmdbCollectionId: 1, posterUrl: null, backdropUrl: null });
    col.items = [{ titleId: 1, role: 'main' }, { titleId: 3, role: 'main' }];
    syncTitles();
    log(c, 'collection', col.id, 'create', `Coleção "${name}" criada pelo TMDB`, null, toCollection(col));
    return { added: 2, collections: [{ id: col.id, name, added: 2 }] };
  },
  getSimilar: ({ params }) => {
    const t = titleOf(params.id);
    const shares = (a: { id: number }[], b: { id: number }[]) => a.some((x) => b.some((y) => y.id === x.id));
    return { items: fixtures.titles.filter((o) => o.id !== t.id && (shares(o.tags, t.tags) || shares(o.genres, t.genres) || shares(o.categories, t.categories))).slice(0, 12) };
  },
  listIncoming: ({ query }) => page(fixtures.incoming, query),
  classifyIncoming: (c) => {
    const f = must(fixtures.incoming.find((i) => i.id === c.params.id), 'Arquivo não encontrado');
    const title = c.body.newTitle ? createTitle(c.body.newTitle) : titleOf(c.body.titleId);
    let episodeId: number | null = null;
    if (c.body.seasonNumber != null && c.body.episodeNumber != null) {
      let season = fixtures.seasons.find((s) => s.titleId === title.id && s.number === c.body.seasonNumber);
      if (!season) {
        season = { id: nextId(fixtures.seasons), titleId: title.id, number: c.body.seasonNumber, name: `Temporada ${c.body.seasonNumber}`, overview: null, posterUrl: null, ...stamp };
        fixtures.seasons.push(season);
      }
      const seasonId = season.id;
      let ep = fixtures.episodes.find((e) => e.seasonId === seasonId && e.number === c.body.episodeNumber);
      if (!ep) {
        ep = { id: nextId(fixtures.episodes), seasonId, number: c.body.episodeNumber, name: null, overview: null, stillUrl: null, airDate: null, ...stamp, playableId: null, state: null, previewUrl: null, posterUrl: null };
        fixtures.episodes.push(ep);
      }
      episodeId = ep.id;
    }
    const detail = buildPlayable({ id: nextId(fixtures.playables.map((p) => ({ id: p.playable.id }))), titleId: title.id, episodeId, state: 'queued' });
    fixtures.playables.push(detail);
    // as legendas marcadas do torrent viram uma faixa cada (o simulado não grava mais que isso)
    const chosen = f.torrent?.subtitles.filter((s) => (c.body.subtitleFileIds ?? []).includes(s.fileId)) ?? [];
    for (const s of chosen) impl.addSubtitle({ ...c, params: { id: detail.sources[0]!.id }, body: { filename: s.name, language: s.language, label: null } });
    const ep = fixtures.episodes.find((e) => e.id === episodeId);
    if (ep) Object.assign(ep, { playableId: detail.playable.id, state: 'queued' });
    fixtures.incoming = fixtures.incoming.filter((i) => i.id !== f.id);
    fixtures.titleDetails = fixtures.titleDetails.filter((d) => d.id !== title.id).concat(titleDetail(title.id));
    log(c, 'incoming', f.id, 'classify', `Arquivo "${f.filename}" classificado como ${title.name}`, f, detail.playable);
    return detail.playable;
  },
  identifyIncoming: (c) => {
    const f = must(fixtures.incoming.find((i) => i.id === c.params.id), 'Arquivo não encontrado');
    const m = mockFind(c.body.imdbId);
    const lead = /^(\d{1,3})\D/.exec(f.filename);
    f.suggestedKind = 'series';
    f.suggestion = { title: m.tmdb.name, year: m.tmdb.year, season: m.season ?? f.suggestion.season ?? 1, episode: m.episode ?? f.suggestion.episode ?? (lead ? Number(lead[1]) : null), tmdb: m.tmdb };
    log(c, 'incoming', f.id, 'update', `Arquivo "${f.filename}" identificado como ${m.tmdb.name} pelo IMDb`, null, null);
    return structuredClone(f);
  },
  discardIncoming: (c) => {
    const f = must(fixtures.incoming.find((i) => i.id === c.params.id), 'Arquivo não encontrado');
    fixtures.incoming = fixtures.incoming.filter((i) => i.id !== f.id);
    log(c, 'incoming', f.id, 'discard', `Arquivo "${f.filename}" descartado`, f, null);
    return ok;
  },
  getPlayable: ({ params }) => playableOf(params.id),
  getNextEpisode: ({ params }) => ({ next: (playableOf(params.id), mockNextEpisode(params.id)) }),
  deletePlayable: (c) => {
    const p = playableOf(c.params.id);
    removePlayable(p.playable.id, c.query.deleteOriginals, p.title.name);
    fixtures.titleDetails = fixtures.titleDetails.map((d) => (d.id === p.title.id ? titleDetail(d.id) : d));
    log(c, 'playable', p.playable.id, 'delete', `Vídeo de "${p.title.name}" apagado`);
    return ok;
  },
  deleteSource: (c) => {
    const p = must(fixtures.playables.find((x) => x.sources.some((s) => s.id === c.params.id)), 'Fonte não encontrada');
    if (p.sources.find((s) => s.id === c.params.id)?.role === 'original') throw new Fail('CONFLICT', 'A fonte original não se apaga solta, só se troca', 409);
    p.sources = p.sources.filter((s) => s.id !== c.params.id);
    p.subtitleTracks = p.subtitleTracks.filter((t) => t.sourceId !== c.params.id);
    log(c, 'source', c.params.id, 'delete', `Fonte personalizada de "${p.title.name}" apagada`);
    return ok;
  },
  activateVersion: (c) => {
    const v = versionOf(c.params.id, c.params.slot);
    Object.assign(v, { state: 'queued', origin: 'generated', updatedAt: now() });
    log(c, 'version', v.id, 'activate', `Versão ${v.slot} ativada`);
    return v;
  },
  deactivateVersion: (c) => {
    const v = versionOf(c.params.id, c.params.slot);
    Object.assign(v, { state: 'off', origin: null, updatedAt: now() });
    log(c, 'version', v.id, 'deactivate', `Versão ${v.slot} desativada`);
    return v;
  },
  updateAudioTrack: (c) => {
    const t = must(fixtures.playables.flatMap((p) => p.audioTracks).find((x) => x.id === c.params.id), 'Faixa de áudio não encontrada');
    Object.assign(t, c.body, { updatedAt: now() });
    return t;
  },
  updateSubtitleTrack: (c) => {
    const t = must(fixtures.playables.flatMap((p) => p.subtitleTracks).find((x) => x.id === c.params.id), 'Legenda não encontrada');
    Object.assign(t, c.body, { updatedAt: now() });
    return t;
  },
  addSubtitle: (c) => {
    const p = must(fixtures.playables.find((x) => x.sources.some((s) => s.id === c.params.id)), 'Fonte não encontrada');
    const at = now();
    const t = {
      id: nextId(fixtures.playables.flatMap((x) => x.subtitleTracks)), sourceId: c.params.id, streamIndex: null, language: c.body.language, label: c.body.label,
      format: 'webvtt', forced: false, enabled: true, isDefault: false, supported: true, vttUrl: `/s/simulado/demo/subs/pt.vtt`, state: 'ready', createdAt: at, updatedAt: at,
    } as unknown as (typeof p.subtitleTracks)[number];
    p.subtitleTracks.push(t);
    log(c, 'subtitle_track', t.id, 'upload', `Legenda enviada em "${p.title.name}": ${c.body.filename}`);
    return t;
  },
  deleteSubtitleTrack: (c) => {
    const p = must(fixtures.playables.find((x) => x.subtitleTracks.some((s) => s.id === c.params.id)), 'Legenda não encontrada');
    if (p.subtitleTracks.find((s) => s.id === c.params.id)?.streamIndex !== null) throw new Fail('CONFLICT', 'Só legenda enviada pode ser apagada', 409);
    p.subtitleTracks = p.subtitleTracks.filter((s) => s.id !== c.params.id);
    log(c, 'subtitle_track', c.params.id, 'delete', `Legenda enviada de "${p.title.name}" apagada`);
    return ok;
  },
  refreshThumbnails: (c) => {
    const p = must(fixtures.playables.find((x) => x.sources.some((s) => s.id === c.params.id)), 'Fonte não encontrada');
    const at = now();
    const mk = (kind: 'thumbnails' | 'preview', label: string) => ({
      ...must(fixtures.jobs.find((j) => j.kind === kind), 'Modelo de tarefa ausente'), id: nextId(fixtures.jobs), kind, state: 'queued', progress: 0, error: null, attempts: 0,
      startedAt: null, finishedAt: null, playableId: p.playable.id, targetType: 'source', targetId: c.params.id, label: `${p.title.name}, ${label} (SIMULADO)`, createdAt: at, updatedAt: at,
    } as (typeof fixtures.jobs)[number]);
    const made: (typeof fixtures.jobs)[number][] = [];
    for (const j of [mk('thumbnails', 'miniaturas'), mk('preview', 'prévia')]) { fixtures.jobs.push(j); made.push(j); }
    p.activeJobs.push(...made);
    log(c, 'source', c.params.id, 'update', `Pediu para refazer miniaturas e prévia de "${p.title.name}"`);
    return made;
  },
  listJobs: ({ query: q }) => page(mockQueue().filter((j) => (!q.state || j.state === q.state) && (!q.kind || j.kind === q.kind) && (!q.playableId || j.playableId === q.playableId)), q),
  cancelJob: (c) => {
    const j = jobOf(c.params.id);
    if (j.state !== 'queued' && j.state !== 'running') throw new Fail('CONFLICT', 'A tarefa já terminou', 409);
    Object.assign(j, { state: 'canceled', finishedAt: now(), updatedAt: now() });
    log(c, 'job', j.id, 'cancel', `Tarefa cancelada: ${j.label}`);
    return j;
  },
  retryJob: (c) => {
    const j = jobOf(c.params.id);
    if (j.state !== 'failed' && j.state !== 'canceled') throw new Fail('CONFLICT', 'Só tarefas que falharam ou foram canceladas voltam para a fila', 409);
    Object.assign(j, { state: 'queued', progress: 0, error: null, fps: null, etaSeconds: null, startedAt: null, finishedAt: null, attempts: j.attempts + 1, updatedAt: now() });
    log(c, 'job', j.id, 'retry', `Tarefa reiniciada: ${j.label}`);
    return j;
  },
  listActivity: ({ query: q }) =>
    page(fixtures.activity.filter((a) => (!q.entity || a.entity === q.entity) && (q.entityId === undefined || a.entityId === q.entityId) && (!q.actor || a.actor === q.actor)), q),
  listRooms: ({ query }) => page(fixtures.rooms, query),
  getRoom: ({ params }) => must(fixtures.rooms.find((r) => r.id === params.id), 'Sala não encontrada'),
  createRoom: (c) => {
    const p = playableOf(c.body.playableId);
    const ep = fixtures.episodes.find((e) => e.playableId === p.playable.id);
    const season = ep && fixtures.seasons.find((s) => s.id === ep.seasonId);
    const room = {
      id: `sala-${Math.random().toString(36).slice(2, 8)}`, name: c.body.name, playableId: p.playable.id, titleName: p.title.name,
      episodeLabel: ep && season ? `T${season.number}:E${ep.number}` : null, posterUrl: p.title.posterUrl, memberCount: 0, createdAt: now(), hasPassword: !!c.body.password,
    };
    if (c.body.password) mockRoomPasswords.set(room.id, c.body.password);
    // como a API: startAt acima da duração conhecida vira a duração; omitido (ou 0) a sala nasce em 0:00 e nada se guarda
    if (c.body.startAt) mockRoomStart.set(room.id, Math.min(c.body.startAt, p.sources[0]?.duration ?? c.body.startAt));
    fixtures.rooms.unshift(room);
    log(c, 'room', null, 'create', `Sala "${room.name}" criada`, null, room);
    return { ...room, ownerKey: `dono-simulado-${room.id}` };
  },
  closeRoom: (c) => {
    const r = must(fixtures.rooms.find((x) => x.id === c.params.id), 'Sala não encontrada');
    fixtures.rooms = fixtures.rooms.filter((x) => x.id !== r.id);
    mockRoomPasswords.delete(r.id);
    mockRoomStart.delete(r.id);
    log(c, 'room', null, 'delete', `Sala "${r.name}" fechada`, r, null);
    return ok;
  },
};
/* eslint-enable @typescript-eslint/no-explicit-any */

const fail = (code: ErrorCode, message: string, status: number) => HttpResponse.json({ error: { code, message } }, { status });

// logo SIMULADO: a mídia simulada não tem logo, então o SVG é desenhado aqui com o nome atual do título
const xml = (s: string) => s.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);
const logoHandler = http.get(`${IMAGES_PREFIX}/logo-:id.svg`, ({ params }) => {
  const t = fixtures.titles.find((x) => x.id === Number(params.id));
  if (!t) return new HttpResponse(null, { status: 404 });
  const name = xml(t.name.replace(/ \(SIMULADO\)$/, '').toUpperCase());
  const height = capturePwa ? 130 : 180;
  const caption = capturePwa ? '' : '<text x="6" y="164" font-family="Arial, sans-serif" font-size="26" letter-spacing="10" fill="#f4e7c5" opacity="0.7">LOGO SIMULADO</text>';
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="600" height="${height}" viewBox="0 0 600 ${height}">`
    + `<text x="4" y="112" textLength="592" lengthAdjust="spacingAndGlyphs" font-family="Georgia, serif" font-size="96" font-weight="700" fill="#f4e7c5" stroke="#5a3d12" stroke-width="3" paint-order="stroke">${name}</text>`
    + `${caption}</svg>`;
  return new HttpResponse(svg, { headers: { 'Content-Type': 'image/svg+xml' } });
});

const routeHandlers = (Object.keys(routes) as (keyof typeof routes)[]).map((name) => {
  const route: RouteDef = routes[name];
  const method = route.method.toLowerCase() as 'get' | 'post' | 'put' | 'patch' | 'delete';
  return http[method](route.path, async ({ request, params }) => {
    await delay(120);
    const check = (schema: RouteDef['params'], value: unknown) => {
      const r = schema ? schema.safeParse(value) : { success: true as const, data: {} };
      if (!r.success) throw new Fail('VALIDATION', r.error.message, 400);
      return r.data;
    };
    try {
      guard(name);
      const body = request.method === 'GET' || request.method === 'DELETE' ? undefined : await request.json().catch(() => undefined);
      const ctx: Ctx = {
        params: check(route.params, params),
        query: check(route.query, Object.fromEntries(new URL(request.url).searchParams)),
        body: route.body ? check(route.body, body) : undefined,
        actor: mockAuth.me().account?.displayName ?? 'Anônimo',
      };
      const result = impl[name](ctx);
      return name === 'authLogout' ? new HttpResponse(null, { status: 204 }) : HttpResponse.json(result as never);
    } catch (e) {
      if (e instanceof Fail || e instanceof MockFail) return fail(e.code, e.message, e.status);
      throw e;
    }
  });
});

// Os JPEGs de mock têm o rótulo gravado. Na captura, o mesmo endereço entrega arte abstrata sem texto.
const capturePoster = http.get(`${IMAGES_PREFIX}/poster-:id.jpg`, ({ params }) => {
  const id = Number(params.id);
  if (!Number.isInteger(id) || id < 1 || id > 12) return new HttpResponse(null, { status: 404 });
  const hue = (id * 47) % 360;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 500 750">
    <defs><linearGradient id="poster" x2="1" y2="1">
      <stop stop-color="hsl(${hue} 48% 34%)"/><stop offset="1" stop-color="hsl(${hue} 42% 9%)"/>
    </linearGradient></defs>
    <rect width="500" height="750" fill="url(#poster)"/>
  </svg>`;
  return new HttpResponse(svg, { headers: { 'Content-Type': 'image/svg+xml' } });
});

export const handlers = [...routeHandlers, logoHandler, ...(capturePwa ? [capturePoster] : [])];
