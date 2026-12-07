// Handlers do MSW: uma implementação por rota do contrato. As mutações alteram `fixtures` em memória.
import { ACTOR_HEADER, MEDIA_PREFIX, decodeActor, routes, type ErrorCode, type RouteDef, type Slot } from '@friend-cine/shared';
import { delay, http, HttpResponse } from 'msw';
import { buildPlayable, fixtures, stamp, titleDetail } from './fixtures';
import { mockRoomPasswords } from './room-passwords';

type Collection = (typeof fixtures.collections)[number];

class Fail extends Error {
  constructor(
    readonly code: ErrorCode,
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}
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
  fixtures.activity.unshift({ id: nextId(fixtures.activity), at, actor: c.actor, entity, entityId, action, before, after, summary, createdAt: at, updatedAt: at } as never);
};

const playableOf = (id: number) => must(fixtures.playables.find((p) => p.playable.id === id), 'Vídeo não encontrado');
const titleOf = (id: number) => must(fixtures.titles.find((t) => t.id === id), 'Título não encontrado');
const collectionOf = (id: number) => must(fixtures.collections.find((c) => c.id === id), 'Coleção não encontrada');
// títulos apagados não contam: deleteTitle não mexe nas coleções
const liveIds = (c: Collection) => c.titleIds.filter((id) => fixtures.titles.some((t) => t.id === id));
const toCollection = (c: Collection) => ({ ...c, titleIds: undefined, count: liveIds(c).length });
const sameName = (name: string, except?: number) =>
  fixtures.collections.some((c) => c.id !== except && c.name.toLocaleLowerCase('pt-BR') === name.trim().toLocaleLowerCase('pt-BR'));
const noDuplicate = (name: string, except?: number) => {
  if (sameName(name, except)) throw new Fail('CONFLICT', 'Já existe uma coleção com esse nome', 409);
};
const countBy = (names: string[][], q?: string) => {
  const counts = new Map<string, number>();
  for (const n of names.flat()) counts.set(n, (counts.get(n) ?? 0) + 1);
  return [...counts].filter(([n]) => !q || n.toLowerCase().includes(q.toLowerCase())).sort(([a], [b]) => a.localeCompare(b, 'pt-BR')).map(([name, count]) => ({ name, count }));
};
const jobOf = (id: number) => must(fixtures.jobs.find((j) => j.id === id), 'Tarefa não encontrada');
const versionOf = (id: number, slot: Slot) => must(playableOf(id).versions.find((v) => v.slot === slot), 'Versão não encontrada');

function createTitle(body: any) {
  const t = {
    id: nextId(fixtures.titles), kind: body.kind, name: body.name, originalName: body.originalName ?? null, year: body.year ?? null, overview: body.overview ?? null,
    posterUrl: null, backdropUrl: null, genres: body.genres ?? [], tags: (body.tags ?? []).map((t: { name: string }) => t.name),
    collections: [] as { id: number; name: string }[], tmdbId: body.tmdbId ?? null, tmdbKind: body.tmdbKind ?? null, runtime: body.runtime ?? null, ...stamp,
    previewUrl: null,
  };
  fixtures.titles.push(t);
  fixtures.titleDetails.push(titleDetail(t.id));
  return t;
}

function removePlayable(id: number, deleteOriginals: boolean, name: string) {
  removeWhere(fixtures.playables, (p) => p.playable.id === id);
  for (const r of fixtures.rooms) if (r.playableId === id) mockRoomPasswords.delete(r.id);
  fixtures.rooms = fixtures.rooms.filter((r) => r.playableId !== id);
  const ep = fixtures.episodes.find((e) => e.playableId === id);
  if (ep) Object.assign(ep, { playableId: null, state: null, previewUrl: null });
  if (!deleteOriginals) {
    fixtures.incoming.push({
      id: nextId(fixtures.incoming), filename: `${name}.mkv`, size: 2_400_000_000, suggestedKind: 'movie', createdAt: now(),
      suggestion: { title: name, year: null, season: null, episode: null, tmdb: null },
    });
  }
}

const impl: Record<keyof typeof routes, (c: Ctx) => unknown> = {
  health: () => ({ status: 'ok', uptime: 3600, version: '3.0.0-simulado', tmdbAvailable: true, hwEncoder: 'h264_nvenc', dbDriver: 'sqlite' }),
  listTitles: ({ query: q }) => {
    const text = q.q?.toLowerCase();
    const list = fixtures.titles
      .filter((t) => (!q.kind || t.kind === q.kind) && (!q.genre || t.genres.includes(q.genre)) && (!q.tag || t.tags.includes(q.tag)) && (!q.collection || t.collections.some((c) => c.id === q.collection)) && (!q.year || t.year === q.year) && (!text || t.name.toLowerCase().includes(text)))
      .sort((a, b) => (q.sort === 'year' ? (b.year ?? 0) - (a.year ?? 0) : q.sort === 'createdAt' ? b.createdAt.localeCompare(a.createdAt) : a.name.localeCompare(b.name, 'pt-BR')));
    return page(list, q);
  },
  getTitle: ({ params }) => must(fixtures.titleDetails.find((d) => d.id === params.id) && titleDetail(params.id), 'Título não encontrado'),
  createTitle: ({ body }) => createTitle(body),
  updateTitle: (c) => {
    const t = titleOf(c.params.id);
    const patch = { ...c.body }; // as imagens vêm do TMDB pela API; aqui só os campos de texto
    delete patch.posterPath;
    delete patch.backdropPath;
    delete patch.collections;
    if (patch.tags) patch.tags = patch.tags.map((x: { name: string }) => x.name);
    const before = { ...t };
    if (c.body.collections) {
      const at = now();
      const ids = (c.body.collections as ({ id: number } | { tmdbId: number; name: string })[]).map((x) => {
        if ('id' in x) return collectionOf(x.id);
        // a API normaliza o nome do TMDB ("X: Coleção" vira "X"); o mock só tira o sufixo
        const name = x.name.replace(/:?\s*Coleção$/i, '').trim();
        const found = fixtures.collections.find((k) => k.tmdbCollectionId === x.tmdbId) ?? fixtures.collections.find((k) => k.name === name);
        if (found) return found;
        const col: Collection = { id: nextId(fixtures.collections), name, tmdbCollectionId: x.tmdbId, posterUrl: null, backdropUrl: null, titleIds: [], createdAt: at, updatedAt: at };
        fixtures.collections.push(col);
        return col;
      });
      for (const k of fixtures.collections) k.titleIds = k.titleIds.filter((id) => id !== t.id);
      for (const k of ids) k.titleIds.push(t.id);
      patch.collections = ids.map(({ id, name }) => ({ id, name }));
    }
    Object.assign(t, patch, { updatedAt: now() });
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
  listSeasons: ({ params, query }) => (titleOf(params.id), page(fixtures.seasons.filter((s) => s.titleId === params.id).sort((a, b) => a.number - b.number), query)),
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
  tmdbSearch: ({ query: q }) => ({
    items: [
      { tmdbId: 9001, tmdbKind: q.kind ?? 'movie', name: `${q.q} (SIMULADO)`, originalName: q.q, year: q.year ?? 2023, overview: 'Resultado simulado do TMDB.', posterPath: '/simulado-1.jpg' },
      { tmdbId: 9002, tmdbKind: q.kind ?? 'tv', name: `${q.q}: a série (SIMULADO)`, originalName: null, year: 2020, overview: null, posterPath: null },
    ],
  }),
  tmdbDetails: ({ params }) => ({
    tmdbId: params.id, tmdbKind: params.kind, name: 'Título do TMDB (SIMULADO)', originalName: null, year: 2023, overview: 'Detalhe simulado do TMDB.',
    posterPath: '/simulado-1.jpg', genres: ['Drama'], runtime: 110, backdropPath: '/simulado-2.jpg',
    collection: params.kind === 'movie' ? { tmdbId: 131635, name: 'Jogos Vorazes: Coleção', posterPath: '/simulado-3.jpg', backdropPath: null } : null,
    keywords: [
      { tmdbId: 4565, name: 'dystopia', tagName: 'Distopia' },
      { tmdbId: 9748, name: 'revenge', tagName: 'Vingança' },
      { tmdbId: 1234, name: 'survival game', tagName: null },
    ],
  }),
  listGenres: ({ query }) => ({ items: countBy(fixtures.titles.map((t) => t.genres), query.q) }),
  listTags: ({ query }) => ({ items: countBy(fixtures.titles.map((t) => t.tags), query.q) }),
  listCollections: ({ query: q }) =>
    page(fixtures.collections.filter((c) => !q.q || c.name.toLowerCase().includes(q.q.toLowerCase())).map(toCollection), q),
  getCollection: ({ params }) => {
    const c = collectionOf(params.id);
    return { ...toCollection(c), titles: liveIds(c).flatMap((id) => fixtures.titles.filter((t) => t.id === id)) };
  },
  createCollection: (c) => {
    noDuplicate(c.body.name);
    const at = now();
    const col: Collection = {
      id: nextId(fixtures.collections), name: c.body.name, tmdbCollectionId: c.body.tmdbCollectionId ?? null, posterUrl: null, backdropUrl: null,
      titleIds: [], createdAt: at, updatedAt: at,
    };
    fixtures.collections.push(col);
    log(c, 'collection', col.id, 'create', `Coleção "${col.name}" criada`, null, toCollection(col));
    return toCollection(col);
  },
  updateCollection: (c) => {
    const col = collectionOf(c.params.id);
    const before = toCollection(col);
    const order: number[] | undefined = c.body.order;
    const live = liveIds(col);
    if (order && (order.length !== live.length || !live.every((id) => order.includes(id)))) throw new Fail('VALIDATION', 'A ordem deve ter exatamente os títulos da coleção', 400);
    if (c.body.name) {
      noDuplicate(c.body.name, col.id);
      col.name = c.body.name;
    }
    if (order) col.titleIds = [...order];
    col.updatedAt = now();
    for (const t of fixtures.titles) for (const x of t.collections) if (x.id === col.id) x.name = col.name;
    log(c, 'collection', col.id, 'update', `Coleção "${col.name}" editada`, before, toCollection(col));
    return toCollection(col);
  },
  deleteCollection: (c) => {
    const col = collectionOf(c.params.id);
    removeWhere(fixtures.collections, (x) => x.id === col.id);
    for (const t of fixtures.titles) t.collections = t.collections.filter((x) => x.id !== col.id);
    log(c, 'collection', col.id, 'delete', `Coleção "${col.name}" apagada`, toCollection(col), null);
    return ok;
  },
  // simulado: a primeira busca junta os títulos 1 e 3 numa coleção do TMDB; as seguintes não acham nada novo
  fillCollectionsFromTmdb: (c) => {
    const name = 'Coleção do TMDB (SIMULADO)';
    if (fixtures.collections.some((x) => x.name === name)) return { added: 0, collections: [] };
    const at = now();
    const col: Collection = { id: nextId(fixtures.collections), name, tmdbCollectionId: 1, posterUrl: null, backdropUrl: null, titleIds: [1, 3], createdAt: at, updatedAt: at };
    fixtures.collections.push(col);
    for (const t of fixtures.titles) if (col.titleIds.includes(t.id)) t.collections.push({ id: col.id, name: col.name });
    log(c, 'collection', col.id, 'create', `Coleção "${col.name}" criada pelo TMDB`, null, toCollection(col));
    return { added: 2, collections: [{ id: col.id, name, added: 2 }] };
  },
  getSimilar: ({ params }) => {
    const t = titleOf(params.id);
    return { items: fixtures.titles.filter((o) => o.id !== t.id && (o.tags.some((x) => t.tags.includes(x)) || o.genres.some((x) => t.genres.includes(x)))).slice(0, 12) };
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
    const ep = fixtures.episodes.find((e) => e.id === episodeId);
    if (ep) Object.assign(ep, { playableId: detail.playable.id, state: 'queued' });
    fixtures.incoming = fixtures.incoming.filter((i) => i.id !== f.id);
    fixtures.titleDetails = fixtures.titleDetails.filter((d) => d.id !== title.id).concat(titleDetail(title.id));
    log(c, 'incoming', f.id, 'classify', `Arquivo "${f.filename}" classificado como ${title.name}`, f, detail.playable);
    return detail.playable;
  },
  discardIncoming: (c) => {
    const f = must(fixtures.incoming.find((i) => i.id === c.params.id), 'Arquivo não encontrado');
    fixtures.incoming = fixtures.incoming.filter((i) => i.id !== f.id);
    log(c, 'incoming', f.id, 'discard', `Arquivo "${f.filename}" descartado`, f, null);
    return ok;
  },
  getPlayable: ({ params }) => playableOf(params.id),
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
      format: 'webvtt', forced: false, enabled: true, isDefault: false, supported: true, vttUrl: `${MEDIA_PREFIX}/demo/subs/pt.vtt`, state: 'ready', createdAt: at, updatedAt: at,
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
  listJobs: ({ query: q }) => page(fixtures.jobs.filter((j) => (!q.state || j.state === q.state) && (!q.kind || j.kind === q.kind) && (!q.playableId || j.playableId === q.playableId)), q),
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
    fixtures.rooms.unshift(room);
    log(c, 'room', null, 'create', `Sala "${room.name}" criada`, null, room);
    return { ...room, ownerKey: `dono-simulado-${room.id}` };
  },
  closeRoom: (c) => {
    const r = must(fixtures.rooms.find((x) => x.id === c.params.id), 'Sala não encontrada');
    fixtures.rooms = fixtures.rooms.filter((x) => x.id !== r.id);
    mockRoomPasswords.delete(r.id);
    log(c, 'room', null, 'delete', `Sala "${r.name}" fechada`, r, null);
    return ok;
  },
};
/* eslint-enable @typescript-eslint/no-explicit-any */

const fail = (code: ErrorCode, message: string, status: number) => HttpResponse.json({ error: { code, message } }, { status });

export const handlers = (Object.keys(routes) as (keyof typeof routes)[]).map((name) => {
  const route: RouteDef = routes[name];
  const method = route.method.toLowerCase() as 'get' | 'post' | 'patch' | 'delete';
  return http[method](route.path, async ({ request, params }) => {
    await delay(120);
    const check = (schema: RouteDef['params'], value: unknown) => {
      const r = schema ? schema.safeParse(value) : { success: true as const, data: {} };
      if (!r.success) throw new Fail('VALIDATION', r.error.message, 400);
      return r.data;
    };
    try {
      const body = request.method === 'GET' || request.method === 'DELETE' ? undefined : await request.json().catch(() => undefined);
      const ctx: Ctx = {
        params: check(route.params, params),
        query: check(route.query, Object.fromEntries(new URL(request.url).searchParams)),
        body: route.body ? check(route.body, body) : undefined,
        actor: decodeActor(request.headers.get(ACTOR_HEADER) ?? undefined) ?? 'Anônimo',
      };
      return HttpResponse.json(impl[name](ctx) as never);
    } catch (e) {
      if (e instanceof Fail) return fail(e.code, e.message, e.status);
      throw e;
    }
  });
});
