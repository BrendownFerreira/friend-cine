import { describe, it, expect } from 'vitest';
import {
  routes, PUBLIC_ROUTES, paginated, ApiErrorSchema, TitleSchema, UPLOAD_PATH, UploadMetadataSchema,
  masterPath, PlayableDetailSchema, TitleListItemSchema, ErrorCode, MEDIA_PREFIX, IMAGES_PREFIX, BACKEND_PREFIXES,
  RoomClientEvents, RoomServerEvents, JobServerEvents, ChatMessageSchema, RoomStateSchema, IncomingFileSchema, IncomingSubtitleSchema, LooseSubtitleSchema, IMDB_INVALID,
} from '../src/index.js';

describe('contratos', () => {
  it('legenda enviada, apagar legenda e refazer miniaturas', () => {
    expect(routes.addSubtitle.path).toBe('/api/v1/sources/:id/subtitles');
    expect(routes.deleteSubtitleTrack.method).toBe('DELETE');
    expect(routes.refreshThumbnails.path).toBe('/api/v1/sources/:id/refresh-thumbnails');
    expect(routes.updateSubtitleTrack.body.safeParse({ language: 'pt-BR' }).success).toBe(true);
    expect(routes.updateAudioTrack.body.safeParse({ language: 'pt_BR' }).success).toBe(false);
    expect(routes.addSubtitle.body.safeParse({ filename: 'a.srt', language: 'xx_YY', label: null, content: 'x' }).success).toBe(false);
    expect(routes.addSubtitle.body.safeParse({ filename: 'a.srt', language: 'pt-br', label: null, content: 'x' }).success).toBe(true);
  });
  it('createRoom: startAt opcional, em segundos e nunca negativo', () => {
    const base = { playableId: 1, name: 'Sala' };
    expect(routes.createRoom.body.safeParse({ ...base, startAt: 90 }).success).toBe(true);
    expect(routes.createRoom.body.safeParse({ ...base, startAt: 0 }).success).toBe(true);
    expect(routes.createRoom.body.safeParse(base).success).toBe(true);
    expect(routes.createRoom.body.safeParse({ ...base, startAt: -1 }).success).toBe(false);
    expect(routes.createRoom.body.safeParse({ ...base, startAt: 'x' }).success).toBe(false);
  });
  it('rotas', () => {
    expect(routes.getTitle.path).toBe('/api/v1/titles/:id');
    expect(routes.activateVersion.method).toBe('POST');
    expect(routes.activateVersion.path).toBe('/api/v1/playables/:id/versions/:slot/activate');
    expect(Object.keys(routes)).toHaveLength(102);
    expect(routes.getDisk.response.safeParse({ free: null, total: null, reserve: 1, committed: 0 }).success).toBe(true);
    expect(ErrorCode.options).toContain('INSUFFICIENT_STORAGE');
    expect(routes.getRoom.path).toBe('/api/v1/rooms/:id');
    expect(routes.deletePlayable.method).toBe('DELETE');
    expect(routes.deleteSource.path).toBe('/api/v1/sources/:id');
    expect(routes.discardIncoming.path).toBe('/api/v1/incoming/:id');
    expect(routes.updateEpisode.method).toBe('PATCH');
  });
  it('PUBLIC_ROUTES: lista fechada só com nomes de routes, sem repetição', () => {
    expect(PUBLIC_ROUTES.filter((n) => !(n in routes))).toEqual([]);
    expect(new Set(PUBLIC_ROUTES).size).toBe(PUBLIC_ROUTES.length);
    expect([...PUBLIC_ROUTES].sort()).toEqual(['authLogin', 'authLogout', 'authMe', 'authPassword', 'authRegister', 'authReset', 'health', 'inviteCheck', 'resetCheck']);
  });
  it('id do IMDb: recusa texto sem id com a mensagem do desenho e aceita o endereço inteiro', () => {
    const r = routes.identifyIncoming.body.safeParse({ imdbId: 'abc' });
    expect(r.success).toBe(false);
    expect(r.error?.issues[0]?.message).toBe(IMDB_INVALID);
    expect(routes.identifyIncoming.body.safeParse({ imdbId: 'https://www.imdb.com/pt/title/tt1124373/' }).success).toBe(true);
    expect(routes.startTorrent.body.safeParse({ fileIds: [1], imdbId: 'tt1124373' }).success).toBe(true);
    expect(routes.startTorrent.body.safeParse({ fileIds: [1] }).success).toBe(true);
  });
  it('legendas do torrent: soltas, ligar a uma fonte e escolha na classificação', () => {
    expect(routes.getLooseSubtitles.path).toBe('/api/v1/loose-subtitles');
    expect(routes.deleteLooseSubtitle).toMatchObject({ method: 'DELETE', path: '/api/v1/loose-subtitles/:id' });
    expect(routes.attachLooseSubtitle).toMatchObject({ method: 'POST', path: '/api/v1/sources/:id/loose-subtitle' });
    const attach = routes.attachLooseSubtitle.body;
    expect(attach.parse({ looseId: 3, language: 'pt-br', label: null })).toEqual({ looseId: 3, language: 'pt-BR', label: null });
    expect(attach.safeParse({ looseId: 0, language: 'por', label: null }).success).toBe(false);
    expect(attach.safeParse({ looseId: 3, language: 'xx_YY', label: null }).success).toBe(false);
    expect(attach.safeParse({ looseId: 3, language: 'por', label: 'x'.repeat(61) }).success).toBe(false);
    const loose = { id: 1, name: 'a.srt', language: 'por', size: 10, torrentName: null, createdAt: '2026-12-08T00:00:00.000Z' };
    expect(routes.getLooseSubtitles.response.safeParse({ items: [loose] }).success).toBe(true);
    expect(LooseSubtitleSchema.safeParse({ ...loose, torrentName: undefined }).success).toBe(false);
    const sub = { fileId: 2, name: 'a.srt', language: 'por', size: 10, paired: true, usedIn: null };
    expect(IncomingSubtitleSchema.safeParse(sub).success).toBe(true);
    expect(IncomingSubtitleSchema.safeParse({ ...sub, usedIn: 'T1:E1' }).success).toBe(true);
    expect(IncomingSubtitleSchema.safeParse({ ...sub, paired: 1 }).success).toBe(false);
    const item = {
      id: 1, filename: 'a.mkv', size: 1, suggestedKind: 'movie', existing: null, createdAt: '2026-12-08T00:00:00.000Z',
      suggestion: { title: 'a', year: null, season: null, episode: null, tmdb: null },
    };
    expect(IncomingFileSchema.safeParse({ ...item, torrent: null }).success).toBe(true);
    expect(IncomingFileSchema.safeParse({ ...item, torrent: { id: 1, name: 'T', subtitles: [sub] } }).success).toBe(true);
    expect(IncomingFileSchema.safeParse(item).success).toBe(false);
    const b = routes.classifyIncoming.body;
    expect(b.safeParse({ titleId: 1, subtitleFileIds: [] }).success).toBe(true);
    expect(b.safeParse({ titleId: 1, subtitleFileIds: [4, 5] }).success).toBe(true);
    expect(b.safeParse({ titleId: 1, subtitleFileIds: [0] }).success).toBe(false);
  });
  it('todas as rotas começam em /api/v1', () => {
    for (const r of Object.values(routes)) expect(r.path.startsWith('/api/v1/')).toBe(true);
  });
  it('listas paginadas, com padrão 1/50 e máximo 200', () => {
    expect(routes.listTitles.query.parse({})).toMatchObject({ page: 1, pageSize: 50 });
    expect(routes.listTitles.query.parse({ page: '2', pageSize: '10' })).toMatchObject({ page: 2, pageSize: 10 });
    expect(routes.listTitles.query.safeParse({ pageSize: '201' }).success).toBe(false);
    expect(paginated(TitleSchema).safeParse({ items: [], total: 0 }).success).toBe(true);
  });
  it('filtros novos', () => {
    expect(routes.listTitles.query.parse({ year: '2023' }).year).toBe(2023);
    expect(routes.listJobs.query.parse({ playableId: '4', state: 'running' })).toMatchObject({ playableId: 4, state: 'running' });
    expect(routes.listActivity.query.parse({ entity: 'title', entityId: '3' })).toMatchObject({ entityId: 3 });
  });
  it('erro da API', () => {
    expect(ApiErrorSchema.safeParse({ error: { code: 'NOT_FOUND', message: 'Título não encontrado' } }).success).toBe(true);
    expect(ApiErrorSchema.safeParse({ error: { code: 'OUTRO', message: 'x' } }).success).toBe(false);
  });
  it('a conta: caminhos e métodos, e a sessão própria não traz a conta nem token', () => {
    expect([routes.authProfile, routes.listMySessions, routes.endMySession].map((r) => `${r.method} ${r.path}`)).toEqual([
      'PATCH /api/v1/auth/profile', 'GET /api/v1/auth/sessions', 'DELETE /api/v1/auth/sessions/:id',
    ]);
    expect(routes.authProfile.body.parse({ displayName: ' Ana ' })).toEqual({ displayName: 'Ana' });
    expect(routes.authProfile.body.safeParse({ displayName: '' }).success).toBe(false);
    expect(Object.keys(routes.listMySessions.response.shape.items.element.shape).sort()).toEqual(['createdAt', 'current', 'expiresAt', 'id', 'ip', 'lastSeenAt', 'userAgent']);
    for (const n of ['authProfile', 'listMySessions', 'endMySession']) expect(PUBLIC_ROUTES as readonly string[]).not.toContain(n);
  });
  it('classifyIncoming exige titleId ou newTitle, um só', () => {
    const b = routes.classifyIncoming.body;
    const newTitle = { kind: 'movie', name: 'X' };
    expect(b.safeParse({}).success).toBe(false);
    expect(b.safeParse({ titleId: 1 }).success).toBe(true);
    expect(b.safeParse({ newTitle }).success).toBe(true);
    expect(b.safeParse({ titleId: 1, newTitle }).success).toBe(false);
    expect(b.safeParse({ newTitle: { kind: 'movie', name: '   ' } }).success).toBe(false);
  });
  it('deleteOriginals é false por padrão e lê texto', () => {
    expect(routes.deleteTitle.query.parse({}).deleteOriginals).toBe(false);
    expect(routes.deleteTitle.query.parse({ deleteOriginals: 'true' }).deleteOriginals).toBe(true);
    expect(routes.deletePlayable.query.parse({}).deleteOriginals).toBe(false);
  });
  it('activateVersion recusa posição desconhecida', () => {
    expect(routes.activateVersion.params.safeParse({ id: '1', slot: '4k' }).success).toBe(false);
    expect(routes.activateVersion.params.parse({ id: '1', slot: '720p' })).toEqual({ id: 1, slot: '720p' });
  });
  it('health informa tmdb, codificador e o servidor de mídia', () => {
    const h = { status: 'ok', uptime: 1, version: '3', tmdbAvailable: false, hwEncoder: null, dbDriver: 'sqlite' };
    for (const mediaServer of ['up', 'down', 'unknown', 'unconfigured', 'key_mismatch', 'dir_mismatch'])
      expect(routes.health.response.safeParse({ ...h, mediaServer }).success, mediaServer).toBe(true);
    expect(routes.health.response.safeParse(h).success).toBe(false);
    expect(routes.health.response.safeParse({ ...h, mediaServer: 'outro' }).success).toBe(false);
  });
  it('upload: metadados chegam como texto', () => {
    expect(UPLOAD_PATH).toBe('/uploads');
    expect(UploadMetadataSchema.parse({ filename: 'a.mkv' })).toEqual({ filename: 'a.mkv' });
    expect(UploadMetadataSchema.parse({ filename: 'a.mkv', playableId: '3', slot: '1080p' }))
      .toEqual({ filename: 'a.mkv', playableId: 3, slot: '1080p' });
    expect(UploadMetadataSchema.parse({ filename: 'a.mkv', playableId: '3', replaceOriginal: 'true' }).replaceOriginal).toBe(true);
    expect(UploadMetadataSchema.safeParse({ filename: 'a.mkv', slot: '1080p' }).success).toBe(false);
    expect(UploadMetadataSchema.safeParse({ filename: 'a.mkv', replaceOriginal: 'true' }).success).toBe(false);
    expect(UploadMetadataSchema.safeParse({ filename: 'a.mkv', playableId: '3', slot: '1080p', replaceOriginal: 'true' }).success).toBe(false);
    expect(UploadMetadataSchema.safeParse({ filename: 'a.mkv', playableId: '3', slot: 'original' }).success).toBe(false);
  });
  it('master.m3u8', () => {
    expect(masterPath(7)).toBe('/api/v1/playables/7/master.m3u8');
    expect(masterPath(7, 9)).toBe('/api/v1/playables/7/sources/9/master.m3u8');
    expect(PlayableDetailSchema.shape.activeJobs).toBeDefined();
  });
  it('eventos de socket', () => {
    expect(RoomClientEvents['room:chat'].safeParse({ text: '' }).success).toBe(false);
    expect(RoomClientEvents['room:chat'].safeParse({ text: 'oi' }).success).toBe(true);
    expect(RoomClientEvents['room:chat'].safeParse({ text: 'x'.repeat(501) }).success).toBe(false);
    expect(RoomClientEvents['room:join'].safeParse({ roomId: '' }).success).toBe(false);
    expect(RoomClientEvents['time:ping'].safeParse({ sentAt: 1 }).success).toBe(true);
    const state = { playing: true, position: 1, at: 2, rate: 1, waitingFor: ['m1'], controlsOpen: true, finished: false, upNext: null };
    expect(RoomServerEvents['room:state'].safeParse(state).success).toBe(true);
    expect(RoomServerEvents['room:state'].safeParse({ ...state, controlsOpen: undefined }).success).toBe(false);
    expect(RoomClientEvents['room:controls'].safeParse({ open: false }).success).toBe(true);
    expect(RoomClientEvents['room:controls'].safeParse({}).success).toBe(false);
    expect(RoomClientEvents['room:join'].safeParse({ roomId: 'r1', ownerKey: 'k' }).success).toBe(true);
    // o nome vem da conta: um nickname mandado não chega ao servidor
    expect(RoomClientEvents['room:join'].parse({ roomId: 'r1', nickname: 'Outro', ownerKey: 'k' })).toEqual({ roomId: 'r1', ownerKey: 'k' });
    const room = { id: 'r1', name: 'Sala', playableId: 1, titleName: 'X', episodeLabel: 'T1:E3', posterUrl: null,
      memberCount: 1, createdAt: '2026-12-05T00:00:00.000Z', hasPassword: false };
    const member = { id: 'm1', nickname: 'Ana', buffering: false, owner: true };
    const msg = { id: 'c1', memberId: 'm1', nickname: 'Ana', text: 'oi', at: 5 };
    expect(RoomServerEvents['room:welcome'].safeParse({ room, members: [member], history: [msg], state, suggestions: [] }).success).toBe(true);
    expect(RoomServerEvents['room:welcome'].safeParse({ room, members: [member], history: Array(21).fill(msg), state, suggestions: [] }).success).toBe(false);
    expect(RoomServerEvents['room:members'].safeParse({ members: [member] }).success).toBe(true);
    expect(RoomServerEvents['room:chat'].safeParse(msg).success).toBe(true);
    expect(RoomServerEvents['room:error'].safeParse({ code: 'ROOM_NOT_FOUND', message: 'x' }).success).toBe(true);
    expect(RoomServerEvents['room:error'].safeParse({ message: 'x' }).success).toBe(false);
    expect(RoomServerEvents['room:closed'].safeParse({ reason: 'video_deleted' }).success).toBe(true);
    expect(RoomServerEvents['room:closed'].safeParse({}).success).toBe(false);
    const link = { jobId: 1, playableId: 2, targetType: 'version', targetId: 3 };
    expect(JobServerEvents['jobs:changed'].safeParse({ ...link, targetType: 'playable' }).success).toBe(false);
    expect(JobServerEvents['jobs:progress'].safeParse({ ...link, state: 'running', progress: 0.5, fps: null, etaSeconds: null }).success).toBe(true);
    expect(JobServerEvents['jobs:changed'].safeParse(link).success).toBe(true);
    expect(JobServerEvents['jobs:changed'].safeParse({ jobId: 1 }).success).toBe(false);
  });
  it('sala que continua: troca, sugestão, fim e contagem', () => {
    expect(RoomClientEvents['room:switch'].safeParse({ playableId: 7 }).success).toBe(true);
    expect(RoomClientEvents['room:switch'].safeParse({ playableId: 0 }).success).toBe(false);
    expect(RoomClientEvents['room:suggest'].safeParse({}).success).toBe(false);
    expect(RoomClientEvents['room:ended'].safeParse({}).success).toBe(true);
    expect(RoomClientEvents['room:upnext-cancel'].safeParse({}).success).toBe(true);
    const room = { id: 'r1', name: 'Sala', playableId: 8, titleName: 'X', episodeLabel: 'T1:E4', posterUrl: null,
      memberCount: 1, createdAt: '2026-12-05T00:00:00.000Z', hasPassword: false };
    expect(RoomServerEvents['room:switched'].safeParse({ room }).success).toBe(true);
    const state = { playing: false, position: 0, at: 2, rate: 1, waitingFor: [], controlsOpen: true, finished: true,
      upNext: { playableId: 8, label: 'T1:E4', at: 12_000 } };
    expect(RoomStateSchema.safeParse(state).success).toBe(true);
    expect(RoomStateSchema.safeParse({ ...state, upNext: undefined }).success).toBe(false);
    expect(RoomStateSchema.safeParse({ ...state, finished: undefined }).success).toBe(false);
    const suggestion = { playableId: 8, titleName: 'Duna', episodeLabel: null, posterUrl: null };
    const msg = { id: 'c1', memberId: 'm1', nickname: 'Ana', text: 'sugeriu Duna', at: 5 };
    expect(ChatMessageSchema.safeParse({ ...msg, suggestion }).success).toBe(true);
    expect(ChatMessageSchema.safeParse({ ...msg, suggestion: { playableId: 8 } }).success).toBe(false);
    const member = { id: 'm1', nickname: 'Ana', buffering: false, owner: true };
    const open = { ...suggestion, nickname: 'Ana' };
    const welcome = { room, members: [member], history: [msg], state };
    expect(RoomServerEvents['room:welcome'].safeParse({ ...welcome, suggestions: [open] }).success).toBe(true);
    expect(RoomServerEvents['room:welcome'].safeParse(welcome).success).toBe(false);
    expect(RoomServerEvents['room:welcome'].safeParse({ ...welcome, suggestions: Array(11).fill(open) }).success).toBe(false);
    for (const code of ['VIDEO_NOT_FOUND', 'VIDEO_NOT_READY'])
      expect(RoomServerEvents['room:error'].safeParse({ code, message: 'x' }).success).toBe(true);
  });
  it('prefixos de mídia e imagens', () => {
    expect(MEDIA_PREFIX).toBe('/s');
    expect(IMAGES_PREFIX).toBe('/images');
    expect(BACKEND_PREFIXES).toEqual(['/api', '/s', '/images', '/uploads', '/socket.io']);
  });
  it('códigos de erro incluem FORBIDDEN e PAYLOAD_TOO_LARGE', () => {
    expect(ErrorCode.options).toEqual(expect.arrayContaining(['FORBIDDEN', 'PAYLOAD_TOO_LARGE', 'UNSUPPORTED_MEDIA', 'MEDIA_UNAVAILABLE']));
  });
  it('listTitles responde com previewUrl', () => {
    const t = { id: 1, kind: 'movie', name: 'X', originalName: null, year: null, overview: null, posterUrl: null, backdropUrl: null,
      categories: [], genres: [], tags: [], collections: [], tmdbId: null, tmdbKind: null, runtime: null, ageRating: null, ageRatingSource: null, voteAverage: null, voteCount: null, tagline: null, status: null, releaseDate: null, countries: [], trailerKey: null, logoUrl: null, createdAt: '2026-12-05T00:00:00.000Z', updatedAt: '2026-12-05T00:00:00.000Z' };
    expect(routes.listTitles.response.safeParse({ items: [{ ...t, previewUrl: null, quality: '1080p' }], total: 1 }).success).toBe(true);
    expect(routes.listTitles.response.safeParse({ items: [t], total: 1 }).success).toBe(false);
    expect(TitleListItemSchema.shape.previewUrl).toBeDefined();
  });
  it('eixos: rotas novas, nomes por idioma e filtros por id', () => {
    expect(routes.listCategories.path).toBe('/api/v1/categories');
    expect(routes.updateGenre.method).toBe('PATCH');
    expect(routes.deleteTag.path).toBe('/api/v1/tags/:id');
    expect(routes.createCategory.body.safeParse({ names: { 'pt-BR': 'Anime', en: 'Anime' } }).success).toBe(true);
    expect(routes.createCategory.body.safeParse({ names: {} }).success).toBe(false);
    expect(routes.createCategory.body.safeParse({ names: { pt_BR: 'Anime' } }).success).toBe(false);
    expect(routes.updateGenre.body.safeParse({ parentId: null, categoryId: 1 }).success).toBe(true);
    expect(routes.listTitles.query.parse({ category: 'anime', genre: '3', tag: '4' })).toMatchObject({ category: 'anime', genre: 3, tag: 4 });
    expect(routes.listTitles.query.safeParse({ kind: 'anime' }).success).toBe(false);
    expect(routes.listCollections.query.parse({ kind: 'universe', root: '1' })).toMatchObject({ kind: 'universe', root: '1' });
  });
  it('limite dos nomes: 100 em categoria, gênero e tag; 255 em coleção', () => {
    const n101 = { names: { 'pt-BR': 'x'.repeat(101) } };
    const n100 = { names: { 'pt-BR': 'x'.repeat(100) } };
    expect(routes.createGenre.body.safeParse(n101).success).toBe(false);
    expect(routes.createGenre.body.safeParse(n100).success).toBe(true);
    expect(routes.createCategory.body.safeParse(n101).success).toBe(false);
    expect(routes.updateCategory.body.safeParse(n101).success).toBe(false);
    expect(routes.updateGenre.body.safeParse(n101).success).toBe(false);
    expect(routes.updateTag.body.safeParse(n101).success).toBe(false);
    expect(routes.createCollection.body.safeParse(n101).success).toBe(true);
    expect(routes.updateCollection.body.safeParse(n101).success).toBe(true);
    expect(routes.createCollection.body.safeParse({ names: { 'pt-BR': 'x'.repeat(256) } }).success).toBe(false);
  });
  it('título: categorias, gêneros, tags e coleções nas formas aceitas', () => {
    const b = routes.updateTitle.body;
    expect(b.safeParse({ categories: [1], genres: [2, { name: 'Isekai' }] }).success).toBe(true);
    expect(b.safeParse({ tags: [{ id: 1 }, { name: 'distopia' }, { tmdbKeywordId: 4565, name: 'dystopia' }] }).success).toBe(true);
    expect(b.safeParse({ collections: [{ id: 1, role: 'prequel' }, { name: 'Cyberpunk', kind: 'franchise' }] }).success).toBe(true);
    expect(b.safeParse({ collections: [{ id: 1, role: 'prelúdio' }] }).success).toBe(false);
    expect(b.safeParse({ genres: ['Drama'] }).success).toBe(false);
    const u = routes.updateCollection.body;
    expect(u.safeParse({ items: [{ titleId: 1 }, { collectionId: 2, role: 'spinoff' }] }).success).toBe(true);
    expect(u.safeParse({ items: [{ role: 'main' }] }).success).toBe(false);
  });
  it('fonte do playable traz masterUrl, thumbsUrl e previewUrl', () => {
    const now = '2026-12-05T00:00:00.000Z';
    const src = { id: 1, playableId: 1, role: 'original', slot: null, size: 1, probe: null, duration: 1, videoCodec: null,
      width: null, height: null, pixFmt: null, hdr: false, createdAt: now, updatedAt: now,
      masterUrl: '/api/v1/playables/1/master.m3u8', thumbsUrl: '/media/1/thumbs.vtt', previewUrl: '/media/1/preview.mp4' };
    const item = PlayableDetailSchema.shape.sources.element;
    expect(item.safeParse(src).success).toBe(true);
    expect(item.safeParse({ ...src, thumbsUrl: null, previewUrl: null }).success).toBe(true);
    expect(item.safeParse({ ...src, thumbsUrl: undefined }).success).toBe(false);
    // sem versão pronta usando a fonte, o master dela não existe
    expect(item.safeParse({ ...src, masterUrl: null }).success).toBe(true);
  });
});
