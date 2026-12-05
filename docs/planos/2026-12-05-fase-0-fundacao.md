# Fase 0 — Fundação do monorepo · Plano de implementação

Para quem executa: as tarefas vão na ordem, e os passos usam `- [ ]`.

**Objetivo:** montar o monorepo (`apps/api`, `apps/web`, `packages/shared`) com os contratos tipados que liberam as sessões paralelas, mantendo o app atual rodando em `legacy/` até a integração.

**Arquitetura:** npm workspaces. `packages/shared` concentra schemas Zod, regras puras e contratos de API e socket; `apps/api` é um Fastify que já sobe, migra o banco e serve o front; `apps/web` é um SvelteKit SPA que já fala com a API pelo contrato. Nenhuma funcionalidade de produto nesta fase.

**Stack:** Node 24, TypeScript 6.0 (`~6.0.3`, teto imposto por typescript-eslint `<6.1.0` e piso do SvelteKit `^6.0.0`), Zod 4, Fastify 5 + fastify-type-provider-zod 7, better-sqlite3, Socket.io 4.8, SvelteKit 3 + Svelte 5 + adapter-static, Vite 8, Vitest 5, ESLint 10 + typescript-eslint 8, Prettier 3, pino.

**Spec:** `docs/design/2026-12-05-friend-cine-3-design.md`

**Conferido em:** 8e8b3cb Gera um MP4 por idioma para filmes com mais de um áudio

## Restrições globais

- ESM em tudo; TypeScript `strict`, `noUncheckedIndexedAccess`.
- Interface, logs, mensagens de erro e comentários em português; identificadores de código em inglês (padrão do mercado para o monorepo novo).
- Nenhum dado de usuário no repositório: tudo de runtime em `data/` (gitignored, caminho por `DATA_DIR`).
- Uma porta em produção (`PORT`, padrão 4000); a API serve `apps/web/build`.
- Nada nesta fase pode quebrar o app atual: `legacy/` precisa subir com `iniciar.bat` ao fim de cada tarefa.
- Arquivos de assistente de IA (`CLAUDE.md`, `.claude/`, `AGENTS.md`) ficam fora do git a partir da Tarefa 2.

## Foco de revisão

1. Nome de arquivo com acento, colchetes e vários números (anime, release) — o parser de episódio não pode confundir resolução (`1080p`) ou ano com episódio.
2. Fonte com resolução "quebrada" (1920×800, 1440×1080, 3840×1600) — a classificação de posição usa largura OU altura, nunca as duas.
3. Banco já migrado ao reiniciar — migração roda de novo sem erro e sem duplicar.
4. Rota inexistente no navegador (`/titulo/42` recarregado) — a API devolve o `index.html` do SPA, mas `/api/...` inexistente devolve erro JSON 404, nunca o HTML.
5. Erro de validação Zod — sai no formato único `{ error: { code, message, details } }` com status 400, não o formato padrão do Fastify.

---

### Tarefa 1: Mover o app atual para `legacy/`

**Arquivos:**
- Mover (`git mv`): `server/`, `src/`, `scripts/`, `dev/`, `public/`, `astro.config.mjs`, `tailwind.config.js`, `tsconfig.json`, `package.json`, `package-lock.json`, `iniciar.bat`, `instalar.bat` → `legacy/`
- Mover (sem git, são ignorados): `storage/`, `importar/` (exceto `importar/LEIA-ME.txt`, que é versionado e vai com `git mv`), `logs/`, `node_modules/`, `dist/`, `.env` → `legacy/`
- Criar: `iniciar.bat` e `instalar.bat` na raiz, que só fazem `cd /d "%~dp0legacy"` e chamam os de `legacy/` (provisórios até a sessão de instaladores).

- [ ] **Passo 1:** Fazer as movimentações. O arquivo do Jogos Vorazes na raiz **não** se move.
- [ ] **Passo 2:** Conferir que o legacy sobe: `cd legacy && npx astro build && node server/index.js` com `PORT=4011`; `curl -s localhost:4011/api/health` → `"status":"OK"`. Encerrar.
- [ ] **Passo 3:** Commit `chore: move app atual para legacy/`.

### Tarefa 2: Workspace e ferramentas na raiz

**Arquivos:**
- Criar: `package.json` (raiz, `private`, `"workspaces": ["apps/*", "packages/*"]`, `engines.node >=24`), `tsconfig.base.json`, `eslint.config.js` (flat, typescript-eslint + eslint-plugin-svelte), `.prettierrc`, `.editorconfig`, `vitest.workspace.ts`
- Modificar: `.gitignore` (acrescentar `data/`, `apps/*/build`, `apps/*/dist`, `.svelte-kit/`, `CLAUDE.md`, `.claude/`, `AGENTS.md`, `*.tsbuildinfo`)

- [ ] **Passo 1:** Criar os arquivos; scripts da raiz: `dev`, `build`, `start`, `check` (= `tsc -b && eslint . && vitest run`), `format`.
- [ ] **Passo 2:** `npm install` na raiz; `npm run check` termina com 0 (sem projetos ainda, só confere a cadeia).
- [ ] **Passo 3:** Commit `chore: workspace npm e ferramentas`.

### Tarefa 3: `packages/shared` — domínio

**Arquivos:**
- Criar: `packages/shared/package.json` (nome `@friend-cine/shared`, `exports` para `./src/index.ts` em dev e `dist` no build), `tsconfig.json`, `src/index.ts`, `src/domain/enums.ts`, `src/domain/entities.ts`
- Teste: `packages/shared/test/entities.test.ts`

**Interfaces — produz** (nomes exatos, usados por todas as sessões):
- Enums Zod (`z.enum`) e seus tipos: `TitleKind` = `movie | series | anime | other`; `Slot` = `original | 2160p | 1080p | 720p | 360p`; `SourceRole` = `original | custom`; `VersionState` = `off | queued | processing | ready | failed`; `VersionOrigin` = `passthrough | generated | custom`; `TrackState` = `queued | processing | ready | failed | unsupported`; `JobKind` = `probe | video | audio | subtitle | thumbnails | preview`; `JobResource` = `gpu | cpu | io`; `JobState` = `queued | running | done | failed | canceled`.
- Schemas de entidade (`TitleSchema`, `SeasonSchema`, `EpisodeSchema`, `PlayableSchema`, `SourceSchema`, `VersionSchema`, `AudioTrackSchema`, `SubtitleTrackSchema`, `JobSchema`, `ActivitySchema`) com exatamente os campos do §6 do desenho, em camelCase (`posterPath`, `isDefault`, `hlsDir`…), datas como string ISO, ids `number().int().positive()`.

- [ ] **Passo 1: teste que falha**

```ts
import { describe, it, expect } from 'vitest';
import { TitleSchema, VersionSchema, Slot } from '../src';

describe('entidades', () => {
  it('aceita um título de filme mínimo', () => {
    const t = TitleSchema.parse({ id: 1, kind: 'movie', name: 'Drácula', originalName: null, year: 2025,
      overview: null, posterPath: null, backdropPath: null, genres: [], tmdbId: null, tmdbKind: null,
      runtime: null, createdAt: '2026-12-05T00:00:00.000Z', updatedAt: '2026-12-05T00:00:00.000Z' });
    expect(t.kind).toBe('movie');
  });
  it('recusa posição desconhecida', () => {
    expect(Slot.safeParse('4k').success).toBe(false);
    expect(Slot.options).toEqual(['original', '2160p', '1080p', '720p', '360p']);
  });
  it('versão nasce com estado da lista', () => {
    expect(VersionSchema.shape.state.options).toEqual(['off', 'queued', 'processing', 'ready', 'failed']);
  });
});
```

- [ ] **Passo 2:** `npm -w @friend-cine/shared exec vitest run test/entities.test.ts` → falha por import (comando não conferido: o workspace nasce nesta tarefa).
- [ ] **Passo 3:** Implementar enums e entidades.
- [ ] **Passo 4:** Mesmo comando → passa.
- [ ] **Passo 5:** Commit `feat(shared): enums e entidades do domínio`.

### Tarefa 4: `packages/shared` — regras puras

**Arquivos:**
- Criar: `src/rules/slots.ts`, `src/rules/filename.ts`, `src/rules/language.ts`, `src/rules/sync.ts`
- Teste: `test/slots.test.ts`, `test/filename.test.ts`, `test/language.test.ts`, `test/sync.test.ts`

**Interfaces — produz:**
- `SLOT_BOX: Record<Exclude<Slot,'original'>, { width: number; height: number }>` = 2160p 3840×2160, 1080p 1920×1080, 720p 1280×720, 360p 640×360.
- `classifySource(width: number, height: number): Exclude<Slot,'original'>` — largura OU altura atinge a caixa (2160p se `w>=3840||h>=2160`, depois 1080p, 720p, senão 360p).
- `generatableSlots(width, height): Exclude<Slot,'original'>[]` — posições estritamente abaixo da classe da fonte, da maior para a menor. `uploadOnlySlots(width, height)` — as de cima, inclusive a própria classe.
- `parseMediaFilename(name: string): { title: string; year: number | null; season: number | null; episode: number | null }`.
- `normalizeLanguage(code: string | null | undefined): string` — 3 letras ISO 639-2: `pt`, `pt-br`, `pt_BR`, `por`, `pob` → `por`; `en`, `eng` → `eng`; `ja`, `jpn` → `jpn`; `es`, `spa` → `spa`; vazio/desconhecido → `und`.
- `decideCorrection(errorSeconds: number): { action: 'none' } | { action: 'rate'; rate: 0.95 | 1.05 } | { action: 'seek' }` — `|e| < 0.25` nada; `0.25 ≤ |e| ≤ 2` rate (adiantado → 0.95, atrasado → 1.05; `e = posição local − posição da sala`); `> 2` seek.
- `estimateClockOffset(samples: { sentAt: number; serverAt: number; receivedAt: number }[]): number` — usa a amostra de menor RTT; offset = `serverAt + rtt/2 − receivedAt` (ms).
- `roomPosition(state: { playing: boolean; position: number; at: number; rate: number }, serverNow: number): number`. Unidades: `position` em segundos; `at`, `serverNow` e os tempos de `estimateClockOffset` em milissegundos.

- [ ] **Passo 1: testes que falham** (valores do desenho §7.2, §7.8, §10)

```ts
// slots.test.ts
expect(classifySource(1920, 800)).toBe('1080p');
expect(classifySource(1440, 1080)).toBe('1080p');
expect(classifySource(3840, 1600)).toBe('2160p');
expect(classifySource(1280, 532)).toBe('720p');
expect(generatableSlots(1920, 800)).toEqual(['720p', '360p']);
expect(uploadOnlySlots(1920, 800)).toEqual(['2160p', '1080p']);
expect(generatableSlots(640, 272)).toEqual([]);

// filename.test.ts
expect(parseMediaFilename('Jogos Vorazes A Cantiga dos Pássaros e das Serpentes 2023 1080p WEB-DL DUAL 5.1.mkv'))
  .toEqual({ title: 'Jogos Vorazes A Cantiga dos Pássaros e das Serpentes', year: 2023, season: null, episode: null });
expect(parseMediaFilename('Show.Name.S01E03.1080p.WEB.mkv')).toEqual({ title: 'Show Name', year: null, season: 1, episode: 3 });
expect(parseMediaFilename('Show Name 2x11 720p.mp4')).toEqual({ title: 'Show Name', year: null, season: 2, episode: 11 });
expect(parseMediaFilename('[Grupo] Frieren - 07 [1080p][ABCD1234].mkv')).toEqual({ title: 'Frieren', year: null, season: 1, episode: 7 });
expect(parseMediaFilename('Filme (1999).avi')).toEqual({ title: 'Filme', year: 1999, season: null, episode: null });
expect(parseMediaFilename('Show.S02E05E06.mkv').episode).toBe(5); // episódio duplo: fica o primeiro

// language.test.ts
for (const c of ['pt', 'pt-br', 'pt_BR', 'por', 'pob']) expect(normalizeLanguage(c)).toBe('por');
expect(normalizeLanguage('en')).toBe('eng');
expect(normalizeLanguage(undefined)).toBe('und');

// sync.test.ts
expect(decideCorrection(0.1)).toEqual({ action: 'none' });
expect(decideCorrection(0.5)).toEqual({ action: 'rate', rate: 0.95 });
expect(decideCorrection(-1.2)).toEqual({ action: 'rate', rate: 1.05 });
expect(decideCorrection(2.5)).toEqual({ action: 'seek' });
expect(estimateClockOffset([
  { sentAt: 1000, serverAt: 5060, receivedAt: 1100 },
  { sentAt: 2000, serverAt: 6020, receivedAt: 2040 },
])).toBe(4000);
expect(roomPosition({ playing: true, position: 10, at: 1000, rate: 1 }, 4000)).toBe(13);
expect(roomPosition({ playing: false, position: 10, at: 1000, rate: 1 }, 4000)).toBe(10);
```

- [ ] **Passo 2:** `npm -w @friend-cine/shared exec vitest run` → falham.
- [ ] **Passo 3:** Implementar. `parseMediaFilename`: tira extensão e blocos entre colchetes; troca `.`/`_` por espaço; procura `S(\d+)E(\d+)`, depois `(\d+)x(\d+)`, depois ` - (\d{1,4})(?!\d)` (temporada 1); ano é `(19|20)\d{2}` isolado (com ou sem parênteses); título é o texto antes do primeiro marcador (episódio, ano, resolução `\d{3,4}p`, `WEB`, `BluRay`…), aparado.
- [ ] **Passo 4:** Mesmo comando → passam.
- [ ] **Passo 5:** Commit `feat(shared): regras de posição, nome de arquivo, idioma e sincronia`.

### Tarefa 5: `packages/shared` — contratos de API e socket

**Arquivos:**
- Criar: `src/api/errors.ts`, `src/api/routes.ts`, `src/socket/events.ts`
- Teste: `test/contracts.test.ts`

**Interfaces — produz:**
- `ErrorCode` = `VALIDATION | NOT_FOUND | CONFLICT | UNSUPPORTED_MEDIA | TMDB_UNAVAILABLE | INTERNAL`; `ApiErrorSchema` = `{ error: { code: ErrorCode; message: string; details?: unknown } }`.
- `routes`: objeto `as const` onde cada entrada é `{ method, path, params?, query?, body?, response }` com schemas Zod. Entradas obrigatórias (nomes exatos): `health`, `listTitles`, `getTitle`, `createTitle`, `updateTitle`, `deleteTitle`, `listSeasons`, `listEpisodes`, `tmdbSearch`, `tmdbDetails`, `listIncoming`, `classifyIncoming`, `getPlayable`, `activateVersion`, `deactivateVersion`, `updateAudioTrack`, `updateSubtitleTrack`, `listJobs`, `cancelJob`, `retryJob`, `listActivity`, `listRooms`, `createRoom`, `closeRoom`. Caminhos sob `/api/v1` conforme §9 do desenho; listas paginadas como `{ items: T[]; total: number }` com `page`/`pageSize` (padrão 1/50, máx. 200).
- Fora de `routes` (não são JSON): `GET /api/v1/playables/:id/master.m3u8` (texto HLS montado na hora) e uploads tus em `/uploads` (`metadata`: `playableId?`, `slot?`, `replaceOriginal?`). As sessões que os implementam usam esses caminhos exatos.
- Cabeçalho `ACTOR_HEADER = 'x-actor'` e `ActorSchema` (1–32 caracteres, aparado).
- Socket: `RoomClientEvents` (`room:join {roomId, nickname}`, `room:play`, `room:pause`, `room:seek {position}`, `room:buffering`, `room:ready`, `room:chat {text 1–500}`, `time:ping {sentAt}`), `RoomServerEvents` (`room:state {playing, position, at, rate, waitingFor: string[]}`, `room:members`, `room:chat`, `room:closed`, `time:pong {sentAt, serverAt}`, `room:error`), `JobServerEvents` (`jobs:progress {jobId, state, progress, fps, etaSeconds}`, `jobs:changed {jobId}`), cada um com schema Zod.

- [ ] **Passo 1: teste que falha**

```ts
expect(routes.getTitle.path).toBe('/api/v1/titles/:id');
expect(routes.activateVersion.method).toBe('POST');
expect(routes.activateVersion.path).toBe('/api/v1/playables/:id/versions/:slot/activate');
expect(ApiErrorSchema.safeParse({ error: { code: 'NOT_FOUND', message: 'Título não encontrado' } }).success).toBe(true);
expect(RoomClientEvents['room:chat'].safeParse({ text: '' }).success).toBe(false);
expect(Object.keys(routes)).toHaveLength(24);
```

- [ ] **Passo 2:** rodar → falha. **Passo 3:** implementar. **Passo 4:** rodar → passa.
- [ ] **Passo 5:** Commit `feat(shared): contratos de API e socket`.

### Tarefa 6: `apps/api` — configuração, banco e atividade

**Arquivos:**
- Criar: `apps/api/package.json` (`@friend-cine/api`), `tsconfig.json`, `src/config.ts`, `src/db/index.ts`, `src/db/migrate.ts`, `migrations/001_initial.sql`, `src/activity.ts`
- Teste: `apps/api/test/db.test.ts`

**Interfaces — produz:**
- `loadConfig(env = process.env): Config` — Zod: `PORT` (padrão 4000), `DATA_DIR` (padrão `./data`, resolvido absoluto), `TMDB_API_KEY` (opcional), `HW_ENCODER` (`auto|nvenc|qsv|amf|videotoolbox|vaapi|cpu`, padrão `auto`), `LOG_LEVEL` (padrão `info`).
- `openDb(file: string): Database` — better-sqlite3, `journal_mode=WAL`, `foreign_keys=ON`, roda `migrate(db)`.
- `migrate(db)` — aplica `migrations/*.sql` em ordem, registra em `schema_migrations(version, applied_at)`, idempotente.
- `recordActivity(db, { actor, entity, entityId, action, before, after, summary })` — insere em `activity` com `at` ISO.
- `001_initial.sql` com todas as tabelas do §6, chaves estrangeiras `ON DELETE CASCADE` de `seasons→titles`, `episodes→seasons`, `playables→titles`, `sources/versions→playables`, `*_tracks→sources`; únicos: `playables(title_id, episode_id)`, `versions(playable_id, slot)`, `seasons(title_id, number)`, `episodes(season_id, number)`; índices em `jobs(state, resource)` e `activity(entity, entity_id)`.

- [ ] **Passo 1: teste que falha**

```ts
const db = openDb(':memory:');
const tables = db.prepare("select name from sqlite_master where type='table'").all().map((r: any) => r.name);
for (const t of ['titles','seasons','episodes','playables','sources','versions','audio_tracks','subtitle_tracks','jobs','activity','schema_migrations'])
  expect(tables).toContain(t);
migrate(db); // segunda vez: sem erro, sem duplicar
expect(db.prepare('select count(*) c from schema_migrations').get()).toEqual({ c: 1 });
recordActivity(db, { actor: 'Bruno', entity: 'title', entityId: 1, action: 'create', before: null, after: { name: 'X' }, summary: 'Criou X' });
expect(db.prepare('select actor, action from activity').get()).toEqual({ actor: 'Bruno', action: 'create' });
```

- [ ] **Passo 2:** `npm -w @friend-cine/api exec vitest run test/db.test.ts` → falha. **Passo 3:** implementar. **Passo 4:** passa.
- [ ] **Passo 5:** Commit `feat(api): configuração, banco SQLite com migrações e atividade`.

### Tarefa 7: `apps/api` — servidor Fastify

**Arquivos:**
- Criar: `src/app.ts`, `src/index.ts`, `src/errors.ts`, `src/routes/health.ts`, `src/socket.ts`
- Teste: `apps/api/test/app.test.ts`

**Interfaces:**
- Consome: `loadConfig`, `openDb` (Tarefa 6); `routes`, `ApiErrorSchema`, `ErrorCode` (Tarefa 5).
- Produz: `buildApp({ config, db, webDir? }): Promise<FastifyInstance>` (com `validatorCompiler`/`serializerCompiler` do type provider, `setErrorHandler` no formato único, `setNotFoundHandler` que devolve `index.html` do `webDir` para GET fora de `/api` e `/media`, e JSON 404 para o resto; swagger em `/api/docs`); `attachSocket(server, app): Server` (Socket.io no mesmo servidor HTTP, namespaces `/rooms` e `/jobs` vazios por enquanto); `class AppError(code: ErrorCode, message: string, status: number, details?)`.

- [ ] **Passo 1: teste que falha** (com `app.inject`)

```ts
const app = await buildApp({ config: loadConfig({ DATA_DIR: tmp }), db: openDb(':memory:'), webDir: fixtureWeb });
expect((await app.inject('/api/v1/health')).json()).toMatchObject({ status: 'ok' });
const nf = await app.inject('/api/v1/nao-existe');
expect(nf.statusCode).toBe(404);
expect(nf.json()).toEqual({ error: { code: 'NOT_FOUND', message: expect.any(String) } });
const spa = await app.inject('/titulo/42');
expect(spa.statusCode).toBe(200);
expect(spa.headers['content-type']).toContain('text/html');
```

(`fixtureWeb` = pasta de teste com um `index.html` mínimo.) Acrescente uma rota de teste com body Zod e afirme que body inválido devolve 400 com `error.code === 'VALIDATION'`.

- [ ] **Passo 2:** rodar → falha. **Passo 3:** implementar; `index.ts` lê a config, abre `DATA_DIR/friend-cine.db`, sobe na `PORT` em `0.0.0.0` e imprime os endereços de rede local (comportamento do legado). **Passo 4:** passa.
- [ ] **Passo 5:** Commit `feat(api): servidor Fastify com erros padronizados, SPA e socket`.

### Tarefa 8: `apps/web` — esqueleto SvelteKit

**Arquivos:**
- Criar: `apps/web/package.json` (`@friend-cine/web`), `svelte.config.js` (adapter-static, `fallback: 'index.html'`), `vite.config.ts` (proxy de `/api`, `/media`, `/socket.io`, `/uploads` para `http://localhost:${PORT||4000}`, `ws: true` no socket), `src/app.html`, `src/routes/+layout.ts` (`ssr = false`, `prerender = false`), `src/routes/+page.svelte` (placeholder "Friend Cine"), `src/lib/api.ts`, `src/lib/socket.ts`, `src/lib/nickname.ts`
- Teste: `apps/web/src/lib/api.test.ts`

**Interfaces — produz:**
- `apiCall<K extends keyof typeof routes>(name: K, input: { params?; query?; body? }): Promise<z.infer<(typeof routes)[K]['response']>>` — monta o caminho, envia `x-actor` com o apelido, valida a resposta com o schema; erro vira `ApiClientError(code, message, status)`.
- `nickname` (store Svelte persistida em `localStorage` chave `friend-cine:nickname`).
- `connectSocket(namespace: '/rooms' | '/jobs'): Socket`.

- [ ] **Passo 1: teste que falha** — `apiCall('getTitle', { params: { id: 7 } })` com `fetch` simulado chama `/api/v1/titles/7` com cabeçalho `x-actor` igual ao apelido salvo; resposta 404 no formato único lança `ApiClientError` com `code === 'NOT_FOUND'`.
- [ ] **Passo 2:** `npm -w @friend-cine/web exec vitest run` → falha. **Passo 3:** implementar. **Passo 4:** passa; `npm -w @friend-cine/web run build` gera `apps/web/build/index.html`.
- [ ] **Passo 5:** Commit `feat(web): esqueleto SvelteKit SPA com cliente tipado`.

### Tarefa 9: Scripts da raiz e prova de porta única

**Arquivos:**
- Modificar: `package.json` da raiz — `dev` (concurrently: `api` com `tsx watch` + `web` com `vite dev`), `build` (shared → web → api), `start` (`node apps/api/dist/index.js` com `webDir = apps/web/build`).
- Criar: `apps/api/test/smoke.test.ts`

- [ ] **Passo 1: teste que falha** — sobe `buildApp` com `webDir` apontando para `apps/web/build` real (pula se não houver build) e afirma que `/` devolve HTML contendo `Friend Cine` e `/api/v1/health` devolve JSON.
- [ ] **Passo 2:** `npm run build && npm run check` → tudo verde.
- [ ] **Passo 3:** `PORT=4012 npm start` e `curl -s localhost:4012/api/v1/health` → `{"status":"ok",...}`; `curl -s localhost:4012/qualquer/rota` → HTML. Encerrar.
- [ ] **Passo 4:** Commit `chore: scripts de dev, build e start com porta única`.

---

## Depois desta fase

Com o contrato pronto, as sessões paralelas do §15 do desenho escrevem cada uma o seu plano (a partir do desenho e de `packages/shared`) e trabalham só na sua pasta: API catálogo (`apps/api/src/catalog`, `uploads`, `tmdb`), API mídia (`apps/api/src/media`, `jobs`), Sala (`apps/api/src/rooms` + `apps/web/src/lib/sync`), Web telas (`apps/web/src/routes`, `components`, player), Instaladores (scripts da raiz). Mudança no `packages/shared` durante o paralelo passa por esta sessão.
