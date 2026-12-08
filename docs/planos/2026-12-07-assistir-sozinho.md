# Assistir sozinho: plano de implementação

Para quem executa: as tarefas vão na ordem, e os passos usam `- [ ]`.

**Objetivo:** assistir sozinho vira o caminho normal: a página do título tem "Assistir" (ou "Continuar") e, ao
lado, "Assistir junto"; a tela nova `/assistir/<vídeo>` toca o vídeo sem tempo real, lembra onde a pessoa parou,
vira sala a qualquer momento ("Abrir como sala") e, no fim, mostra o que vem a seguir com a contagem do próximo
episódio.

**Arquitetura:** o progresso vive no `localStorage` (um registro por título), num módulo puro mais um gravador
ligado ao adaptador do player. A rota `/assistir/[id]` usa o mesmo `Player` da sala, sem a sincronia. A página do
título e o cartão de episódio passam a levar a ela; o diálogo de sala que já existe (`WatchTogether`) continua
sendo o "Assistir junto" e, com `startAt`, o "Abrir como sala". `getPlayable` ganha o episódio (temporada,
número, nome) para a tela saber o rótulo sem outra consulta. As tarefas 1 a 7 não dependem do código da frente B;
as tarefas 8 a 11 consomem o que ela constrói (rota `next`, evento `ended`, tela do fim, `loadRoomVideo`,
janela de compartilhar ao chegar) e só começam com o ramo dela trazido para cá.

**Tecnologia:** SvelteKit (Svelte 5 runes), Vitest (jsdom nos testes que tocam `window`), MSW no modo simulado;
Fastify 5, Prisma e Zod nas tarefas 3 e 10.

**Spec:** `docs/design/2026-12-07-assistir-sozinho-e-sala-continua-design.md` (a "Frente A", mais o que ela
consome da "Peça comum"). Ele está na `main` e no ramo da frente B; este ramo ainda não o traz.

**Conferido em:** 941245a docs: desenho de episódios pelo TMDB com o que mudou ao implementar

## Global Constraints

- Código, documentos e mensagens de commit não citam as ferramentas usadas para escrevê-los; o repositório é
  público. Mensagens no estilo do `git log` (`feat(web): ...`, em português), sem linha de coautoria. Só entra
  no commit o que a tarefa lista em **Files:** (`git add` por caminho, nunca `git add -A`).
- Checkout em CRLF na árvore e LF no índice (`git ls-files --eol`): toda edição de arquivo existente preserva o
  fim de linha dele; arquivo novo em LF.
- Sem migração de banco e sem `db:migracao`; o schema Prisma não muda. Tudo o que é novo vive no `localStorage`,
  na memória da sala ou numa resposta de API.
- Testes de banco só no SQLite temporário (o padrão de `configTeste()` em `apps/api/test/db.helpers.ts`); MySQL só
  com `TEST_DB_DRIVER=mysql` e `DB_TEST_*`. **Nunca subir a API** (`npm run dev`, `npm start`): o `.env` do
  checkout aponta para a produção. O modo simulado da web (`web-mock`, porta 5174, e a fumaça na 5299) não sobe
  a API e pode rodar.
- Textos de tela em português. As telas novas seguem `docs/design/2026-12-05-web-sistema-visual.md` e se
  conferem no modo simulado em capturas de 1280 e de 390 px de largura, olhadas.
- Assistir sozinho nunca depende do servidor de tempo real nem cria sala por baixo: nenhuma tela da frente A
  chama `connectSocket` nem `createRoom` fora do "Abrir como sala".
- Senha da sala e chave de dono nunca em log, URL ou resposta. A senha do "Abrir como sala" vai só no corpo do
  `createRoom`, como já vai hoje.
- Esta frente fica nos arquivos dela até a parada na Tarefa 8: **não tocar** em `apps/api/src/rooms/`, em
  `apps/web/src/routes/sala/`, em `apps/web/src/lib/player/`, em `apps/web/src/lib/sync/`, em
  `apps/web/src/lib/sala/`, em `apps/web/src/lib/titulo/WatchTogether.svelte` (frente B), nem em Entrada, editor,
  `tus` e fila (frente do torrent). As tarefas 8 a 11 mexem em alguns desses arquivos depois do merge.
- `npm run check` inteiro verde antes de cada commit.

### Por onde mais este dado aparece

Tirado de busca por `localStorage`, `friend-cine:` e `startAt` em `apps/web/src` e `apps/api/src`.

| Dado | Onde é gravado ou derivado | Forma | Quem pode ler |
|---|---|---|---|
| progresso (vídeo, posição, duração, visto) | `localStorage`, chave `friend-cine:progresso:<titleId>` | JSON | só este navegador; nada vai ao servidor, à URL nem à Atividade |
| posição inicial da sala (`startAt`) | corpo do `createRoom` (Tarefa 10) → estado da sala em memória | número em segundos | todos na sala (já é a posição da sala) |
| rótulo do episódio | resposta do `getPlayable` (`episode`, Tarefa 3) | texto/número | todos (o catálogo é aberto) |
| senha e chave de dono do "Abrir como sala" | as mesmas de hoje (`WatchTogether`): corpo do `createRoom`, `owner.ts` | texto | como hoje; esta frente não cria saída nova |

"Nunca sai por aqui", cada uma com teste nomeado: o progresso não vai ao servidor — nenhuma tela da frente A
chama a API para gravá-lo (conferência por leitura: o único acesso é `progress.ts`, e o teste `sem localStorage
nada quebra` cobre a falha do armazenamento); `startAt` não aparece na URL da sala nem na Atividade (Tarefa 10,
`startAt não vai para a Atividade`).

## Review Focus

- `localStorage` ausente, que lança ou com valor corrompido: tudo funciona sem lembrar, nada quebra — Tarefa 1,
  `registro corrompido...` e `sem localStorage nada quebra`.
- Vídeo sem duração conhecida (`duration` nulo): nunca marca "visto" só pela posição — Tarefa 1, `isFinished`.
- Abrir só o vídeo e sair em segundos (clique errado) não apaga o ponto de onde a pessoa parou em outro
  episódio — Tarefa 1, `menos de 5 s não grava`.
- Ir de `/assistir/1` para `/assistir/2` na mesma página (próximo episódio): a posição do 1 fica no 1, e o
  player remonta para o 2 com a retomada do 2 — Tarefa 2 (`parar grava uma última vez`) e Tarefa 4 (`{#key}`).
- Vídeo apagado ou reclassificado com progresso salvo: "Continuar" não aparece e a página não quebra — Tarefa 5.
- Navegador que bloqueia o autoplay: a tela não trava e o player fica parado no play — Tarefa 4, regra do
  `play()` com `.catch` (sem teste: depende do navegador; conferido por leitura).
- "Abrir como sala" de um vídeo na posição X, com a posição maior que a duração (registro velho): a sala nasce
  no fim, não além dele — Tarefa 10, `startAt maior que a duração...`.

## Decisões do plano (onde o desenho deixou escolha ou se afasta)

- **O desenho diz que `getPlayable` não muda; este plano o muda, só com um campo novo.** A tela de assistir
  precisa do rótulo do episódio ("T1:E3", nome) para o cabeçalho, o "Abrir como sala" e o "Continuar, T1:E3", e
  hoje o `getPlayable` só traz `episodeId`. Sem o campo, a tela teria de percorrer as temporadas da série. A
  Tarefa 3 acrescenta `episode: { seasonNumber, number, name } | null` (resposta nova, sem migração).
- **Intervalos que o desenho deixou:** o progresso grava a cada 5 s tocando (`SAVE_EVERY_MS`); "Começar do
  início" fica à vista por 8 s. Posição abaixo de 5 s (`MIN_SAVE_S`) não grava.
- **Série vista até o fim, antes da frente B:** a página do título trata esse registro como "sem progresso" e o
  botão diz "Assistir, T1:E1" (o primeiro que dá para assistir). Os casos do desenho (próximo episódio, "de novo")
  entram na Tarefa 9, que precisa da rota `next`. Filme visto até o fim já vira "Assistir de novo" na Tarefa 5.
- **Data de estreia do próximo episódio (Tarefa 9):** `NextEpisode` não traz `airDate`; o texto "Estreia em ..."
  só aparece quando o episódio está na temporada aberta da página, senão "Ainda não está no acervo".
- **Registro por título:** a chave leva o id do título, e o registro guarda o último vídeo visto dele
  (`{ playableId, position, duration, updatedAt, finished }`, como o desenho).
- **Autoplay:** a tela tenta tocar ao ficar pronta (a pessoa acabou de clicar em "Assistir"); se o navegador
  bloqueia, o player fica parado no play.

## Antes de começar

Medido em 941245a, na raiz, nesta worktree: `npx vitest run apps/web/src/lib/titulo/playable-state.test.ts
apps/web/src/lib/ui/format.test.ts` dá 2 arquivos e 24 testes passando (20 e 4). `npm run check`: `tsc -b`,
`svelte-check` (833 arquivos, 0 erros, 0 avisos) e `eslint` passam; o `vitest run` dá 82 arquivos, 4 falhando, 77
passando, 1 pulado, e 879 testes passando e 5 pulados. Os 4 arquivos que falham são
`apps/api/test/copiar-banco.test.ts`, `db.copiar.test.ts`, `db.migracao-0003.test.ts` e `db.migracao-0004.test.ts`,
todos com `Cannot find package 'better-sqlite3'` (pacote que esta worktree não resolve; nada a ver com o código),
e por isso o `npm run check` sai com código 1 antes e depois das tarefas: o critério é nenhum arquivo vermelho
além desses quatro. As contagens de RED e de GREEN abaixo são previsão.

Duas preparações do ambiente (nada instalado): o cliente Prisma gerado (`apps/api/src/generated/`, ignorado pelo
git) foi copiado de outra worktree no mesmo commit, e `node_modules/@friend-cine/{api,shared,web}` são junções
para as pastas desta worktree; sem elas o `tsc -b` resolve o `shared` de outra cópia do repositório e falha.

---

## Parte 1: não depende da frente B

### Task 1: Progresso no navegador (módulo puro)

**Files:**
- Create: `apps/web/src/lib/assistir/progress.ts`, `apps/web/src/lib/assistir/progress.test.ts`
- Modify: `apps/web/src/lib/ui/format.ts` (CRLF), `apps/web/src/lib/ui/format.test.ts` (CRLF)

**Interfaces:**
- Produces:

```ts
// apps/web/src/lib/ui/format.ts
/** 4360 vira "1:12:40"; 125 vira "2:05". */
export function formatClock(seconds: number): string;

// apps/web/src/lib/assistir/progress.ts
export interface Progress { playableId: number; position: number; duration: number | null; updatedAt: number; finished: boolean }
export const FINISHED_RATIO = 0.95;
export const MIN_SAVE_S = 5;
/** Visto: a partir de 95% da duração; sem duração (nula ou 0), nunca pela posição. */
export function isFinished(position: number, duration: number | null): boolean;
/** Valida com Zod; ausente, corrompido, fora da faixa ou armazenamento que lança: null. */
export function readProgress(titleId: number): Progress | null;
/** Não grava abaixo de MIN_SAVE_S (salvo `finished: true`); `finished` omitido vale `isFinished(position, duration)`; nunca lança. */
export function saveProgress(titleId: number, p: { playableId: number; position: number; duration: number | null; finished?: boolean }, now?: number): void;
/** Posição em que `playableId` retoma: a salva se o registro é desse vídeo e não está visto; senão 0. */
export function resumeFrom(progress: Progress | null, playableId: number): number;
```

- [ ] **Step 1: Write the failing tests.** Em `apps/web/src/lib/ui/format.test.ts`, dentro do `describe('format', ...)`:

```ts
  it('formata o relógio (posição de vídeo)', () => {
    expect([0, 5, 125, 3599, 4360, 36_000].map(formatClock)).toEqual(['0:00', '0:05', '2:05', '59:59', '1:12:40', '10:00:00']);
  });
```

e acrescente `formatClock` à importação. Crie `apps/web/src/lib/assistir/progress.test.ts`:

```ts
import { afterEach, describe, expect, it, vi } from 'vitest';
import { FINISHED_RATIO, MIN_SAVE_S, isFinished, readProgress, resumeFrom, saveProgress } from './progress';

function store(initial: Record<string, string> = {}) {
  const m = new Map(Object.entries(initial));
  vi.stubGlobal('localStorage', { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) });
  return m;
}
afterEach(() => vi.unstubAllGlobals());

const KEY = 'friend-cine:progresso:7';
const rec = { playableId: 12, position: 4360, duration: 7200, updatedAt: 1000, finished: false };

describe('progresso no navegador', () => {
  it('grava e lê um registro por título', () => {
    const m = store();
    saveProgress(7, { playableId: 12, position: 4360, duration: 7200 }, 1000);
    expect(JSON.parse(m.get(KEY)!)).toEqual(rec);
    expect(readProgress(7)).toEqual(rec);
    expect(readProgress(8)).toBeNull();
  });

  it('a partir de 95% da duração conta como visto; sem duração, nunca pela posição', () => {
    expect(FINISHED_RATIO).toBe(0.95);
    expect([isFinished(94, 100), isFinished(95, 100), isFinished(100, 100)]).toEqual([false, true, true]);
    expect([isFinished(5000, null), isFinished(10, 0)]).toEqual([false, false]);
    store();
    saveProgress(7, { playableId: 12, position: 96, duration: 100 }, 1);
    expect(readProgress(7)?.finished).toBe(true);
  });

  it('menos de 5 s não grava e não apaga o registro de outro episódio', () => {
    expect(MIN_SAVE_S).toBe(5);
    const m = store({ [KEY]: JSON.stringify(rec) });
    saveProgress(7, { playableId: 13, position: 4.9, duration: 100 });
    expect(JSON.parse(m.get(KEY)!)).toEqual(rec);
    saveProgress(7, { playableId: 13, position: 5, duration: 100 }, 2000);
    expect(readProgress(7)).toMatchObject({ playableId: 13, position: 5 });
    saveProgress(7, { playableId: 14, position: 3, duration: 3, finished: true }, 3000);
    expect(readProgress(7)).toMatchObject({ playableId: 14, finished: true });
  });

  it('registro corrompido, de outro formato ou fora da faixa vale como sem registro', () => {
    const bad = [
      '{',
      '[]',
      JSON.stringify({ ...rec, playableId: 0 }),
      JSON.stringify({ ...rec, position: -1 }),
      JSON.stringify({ ...rec, finished: 'sim' }),
    ];
    for (const raw of bad) {
      store({ [KEY]: raw });
      expect(readProgress(7)).toBeNull();
    }
  });

  it('sem localStorage nada quebra', () => {
    const boom = () => {
      throw new DOMException('bloqueado', 'SecurityError');
    };
    vi.stubGlobal('localStorage', { getItem: boom, setItem: boom });
    expect(readProgress(7)).toBeNull();
    expect(() => saveProgress(7, { playableId: 12, position: 60, duration: 100 })).not.toThrow();
  });

  it('resumeFrom: só o vídeo do registro e só se não foi visto', () => {
    expect(resumeFrom(rec, 12)).toBe(4360);
    expect(resumeFrom(rec, 13)).toBe(0);
    expect(resumeFrom({ ...rec, finished: true }, 12)).toBe(0);
    expect(resumeFrom(null, 12)).toBe(0);
  });
});
```

- [ ] **Step 2: Run to verify it fails.**
  Run: `npx vitest run apps/web/src/lib/assistir/progress.test.ts apps/web/src/lib/ui/format.test.ts`
  Expected: FAIL — previsão: `progress.test.ts` cai no import (`./progress` não existe) e `format.test.ts` falha em `formatClock`.
- [ ] **Step 3: Implement** `formatClock` em `format.ts` e o módulo `progress.ts` com as assinaturas acima: a chave é
  `friend-cine:progresso:${titleId}`; o registro é lido com um `z.object` (Zod, já dependência do web) com
  `playableId` inteiro positivo, `position` finito e ≥ 0, `duration` número > 0 ou nulo, `updatedAt` número e
  `finished` booleano; toda leitura e gravação do `localStorage` fica num `try`/`catch` (como `nickname.ts`).
- [ ] **Step 4: Run to verify it passes.**
  Run: `npx vitest run apps/web/src/lib/assistir/progress.test.ts apps/web/src/lib/ui/format.test.ts`
  Expected: PASS, 2 arquivos, 11 testes (6 de `progress.test.ts` e 5 de `format.test.ts`, um deles o novo de `formatClock`).
- [ ] **Step 5:** `npm run check` verde; commit `feat(web): progresso de cada título no navegador (posição, visto a partir de 95%)`.

---

### Task 2: Gravar a posição enquanto o vídeo toca

**Files:**
- Create: `apps/web/src/lib/assistir/track.ts`, `apps/web/src/lib/assistir/track.test.ts`

**Interfaces:**
- Consumes: `saveProgress` (Tarefa 1); `PlayerAdapter` de `apps/web/src/lib/sala/sync.ts` (só `getTime`, `isPaused`
  e `on`).
- Produces:

```ts
import type { PlayerAdapter } from '../sala/sync';
export const SAVE_EVERY_MS = 5000;
/** Grava a cada 5 s tocando, na pausa, ao esconder a aba ou sair da página, e ao parar (a função devolvida). */
export function trackProgress(
  player: Pick<PlayerAdapter, 'getTime' | 'isPaused' | 'on'>,
  o: { titleId: number; playableId: number; duration: number | null },
): () => void;
```

Regras: o relógio de 5 s liga com `play`/`playing` (e já na chamada, se `!isPaused()`) e desliga com `pause`; cada
gravação lê `getTime()` na hora e chama `saveProgress(titleId, { playableId, position, duration })`; tempo que não
é número finito não grava; `pagehide` (em `window`) e `visibilitychange` com `document.visibilityState ===
'hidden'` gravam; a função devolvida grava uma última vez, desliga o relógio e solta todos os ouvintes (os do
player e os de `window`/`document`).

- [ ] **Step 1: Write the failing tests.** Crie `apps/web/src/lib/assistir/track.test.ts`:

```ts
// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readProgress } from './progress';
import { SAVE_EVERY_MS, trackProgress } from './track';

function fakePlayer() {
  const on = new Map<string, Set<() => void>>();
  const s = { time: 0, paused: true };
  const emit = (e: string) => on.get(e)?.forEach((cb) => cb());
  const player = {
    getTime: () => s.time,
    isPaused: () => s.paused,
    on: (e: string, cb: () => void) => {
      const set = on.get(e) ?? new Set();
      on.set(e, set.add(cb));
      return () => set.delete(cb);
    },
  };
  return { s, player, emit, listeners: () => [...on.values()].reduce((n, set) => n + set.size, 0) };
}

const O = { titleId: 7, playableId: 12, duration: 100 };
beforeEach(() => {
  const m = new Map<string, string>();
  vi.stubGlobal('localStorage', { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) });
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('gravar o progresso enquanto assiste', () => {
  it('tocando grava a cada 5 s com a posição do momento; parado não grava sozinho', () => {
    const f = fakePlayer();
    trackProgress(f.player, O);
    vi.advanceTimersByTime(SAVE_EVERY_MS * 2);
    expect(readProgress(7)).toBeNull();
    f.s.paused = false;
    f.s.time = 20;
    f.emit('play');
    vi.advanceTimersByTime(SAVE_EVERY_MS);
    expect(readProgress(7)?.position).toBe(20);
    f.s.time = 30;
    vi.advanceTimersByTime(SAVE_EVERY_MS);
    expect(readProgress(7)?.position).toBe(30);
  });

  it('a pausa grava na hora e para o relógio', () => {
    const f = fakePlayer();
    trackProgress(f.player, O);
    f.s.paused = false;
    f.emit('play');
    f.s.time = 40;
    f.s.paused = true;
    f.emit('pause');
    expect(readProgress(7)?.position).toBe(40);
    f.s.time = 50;
    vi.advanceTimersByTime(SAVE_EVERY_MS * 3);
    expect(readProgress(7)?.position).toBe(40);
  });

  it('pausar a 96% da duração marca como visto', () => {
    const f = fakePlayer();
    trackProgress(f.player, O);
    f.s.time = 96;
    f.emit('pause');
    expect(readProgress(7)).toMatchObject({ position: 96, finished: true });
  });

  it('sair da página (pagehide) e esconder a aba gravam', () => {
    const f = fakePlayer();
    trackProgress(f.player, O);
    f.s.time = 33;
    window.dispatchEvent(new Event('pagehide'));
    expect(readProgress(7)?.position).toBe(33);
    f.s.time = 44;
    Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true });
    document.dispatchEvent(new Event('visibilitychange'));
    expect(readProgress(7)?.position).toBe(44);
    Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true });
  });

  it('parar grava uma última vez, solta tudo e não grava mais', () => {
    const f = fakePlayer();
    const stop = trackProgress(f.player, O);
    f.s.paused = false;
    f.emit('play');
    f.s.time = 77;
    stop();
    expect(readProgress(7)?.position).toBe(77);
    expect(f.listeners()).toBe(0);
    expect(vi.getTimerCount()).toBe(0);
    f.s.time = 99;
    window.dispatchEvent(new Event('pagehide'));
    expect(readProgress(7)?.position).toBe(77);
  });

  it('tempo inválido não grava', () => {
    const f = fakePlayer();
    trackProgress(f.player, O);
    f.s.time = Number.NaN;
    f.emit('pause');
    expect(readProgress(7)).toBeNull();
  });
});
```

- [ ] **Step 2: Run to verify it fails.**
  Run: `npx vitest run apps/web/src/lib/assistir/track.test.ts`
  Expected: FAIL — previsão: o arquivo cai no import (`./track` não existe).
- [ ] **Step 3: Implement** `trackProgress` em `track.ts` pelas regras acima.
- [ ] **Step 4: Run to verify it passes.**
  Run: `npx vitest run apps/web/src/lib/assistir/track.test.ts`
  Expected: PASS, 6 testes.
- [ ] **Step 5:** `npm run check` verde; commit `feat(web): gravar a posição enquanto o vídeo toca, na pausa e ao sair da página`.

---

### Task 3: `getPlayable` traz o episódio

**Files:**
- Modify: `packages/shared/src/api/routes.ts` (CRLF, `PlayableDetailSchema`, linha 139), `apps/api/src/media/service.ts`
  (CRLF, `getPlayable`, linha 368), `apps/web/src/mocks/fixtures.ts` (CRLF, `buildPlayable`),
  `apps/web/src/lib/titulo/playable-state.ts` (CRLF), `apps/web/src/lib/titulo/playable-state.test.ts` (CRLF),
  `apps/api/test/media/playable.test.ts`
- Docs: o parágrafo de `getPlayable` em `docs/features/web-telas.md` fica para a Tarefa 7.

**Interfaces:**
- Produces:

```ts
// packages/shared/src/api/routes.ts, dentro de PlayableDetailSchema (depois de `title`)
episode: z.object({ seasonNumber: z.number().int().nonnegative(), number: z.number().int().nonnegative(), name: z.string().nullable() }).nullable(),
// apps/web/src/lib/titulo/playable-state.ts
/** "T2:E3" */
export const episodeLabel = (seasonNumber: number, number: number): string => `T${seasonNumber}:E${number}`;
```

Regras: `episode` é `null` quando o `Playable` não tem `episodeId`; senão vem do episódio e da temporada dele. A
consulta nova roda dentro do `Promise.all` que o `getPlayable` já tem (nada de ida e volta extra em série). O
mock monta `episode` a partir de `episodes` e `seasons` de `fixtures.ts` (nome `Episódio N (SIMULADO)`).

- [ ] **Step 1: Write the failing tests.** Em `apps/api/test/media/playable.test.ts`, no estilo do teste que já
  existe nele (`setupMedia`, `seed`, `cleanup`), acrescente:

```ts
it('getPlayable de episódio traz temporada, número e nome; o de filme traz episode nulo', async () => {
  const t = await setupMedia();
  cleanup.push(t.close);
  const movie = await seed(t.db, 'originals/1/1.mkv');
  const now = new Date();
  const { titleId } = await t.db.playable.findUniqueOrThrow({ where: { id: movie.playableId } });
  const { id: seasonId } = await t.db.season.create({ data: { titleId, number: 2, createdAt: now, updatedAt: now } });
  const { id: episodeId } = await t.db.episode.create({ data: { seasonId, number: 3, name: 'O Farol', createdAt: now, updatedAt: now } });
  const { id: epPlayable } = await t.db.playable.create({ data: { titleId, episodeId, createdAt: now, updatedAt: now } });

  const ep = (await t.app.inject(`/api/v1/playables/${epPlayable}`)).json();
  expect(ep.episode).toEqual({ seasonNumber: 2, number: 3, name: 'O Farol' });
  const filme = (await t.app.inject(`/api/v1/playables/${movie.playableId}`)).json();
  expect(filme.episode).toBeNull();
});
```

  e em `playable-state.test.ts`, um teste `episodeLabel`: `expect(episodeLabel(2, 3)).toBe('T2:E3'); expect(episodeLabel(0, 1)).toBe('T0:E1');`.
- [ ] **Step 2: Run to verify it fails.**
  Run: `npx vitest run apps/api/test/media/playable.test.ts apps/web/src/lib/titulo/playable-state.test.ts`
  Expected: FAIL — previsão: o do episódio recebe `undefined` em `episode` (a resposta ainda não tem o campo) e
  o de `episodeLabel` cai no import (`episodeLabel` não existe).
- [ ] **Step 3: Implement** o campo no `PlayableDetailSchema`, a consulta em `getPlayable`, o `episodeLabel` e o
  `episode` em `buildPlayable` (o mock) pelas regras acima; o `PlayableDetailSchema.parse` do mock é o teste de
  que o contrato fechou.
- [ ] **Step 4: Run to verify it passes.**
  Run: `npx vitest run apps/api/test/media/playable.test.ts apps/web/src/lib/titulo/playable-state.test.ts apps/web/src/mocks/handlers.test.ts apps/web/src/mocks/fixtures.test.ts`
  Expected: PASS, 4 arquivos, sem teste vermelho (2 testes novos).
- [ ] **Step 5:** `npm run check` verde; commit `feat: getPlayable traz a temporada, o número e o nome do episódio`.

---

### Task 4: Tela de assistir sozinho (`/assistir/[id]`) com retomada

**Files:**
- Create: `apps/web/src/routes/assistir/[id]/+page.ts`, `apps/web/src/routes/assistir/[id]/+page.svelte`
- Consome: `pickRoomSource`, `episodeLabel` (`lib/titulo/playable-state.ts`); `readProgress`, `resumeFrom` (Tarefa 1);
  `trackProgress` (Tarefa 2); `episode` do `getPlayable` (Tarefa 3); `Player.svelte` (props `src`, `thumbs`,
  `poster`, `title`, `onready`), nunca editando-o.

**Interfaces:**
- Produces: a rota `/assistir/<playableId>` (id inválido na URL: a página mostra "Vídeo não encontrado", como a do
  título faz).

Regras:
- `+page.ts` igual ao do título: `load = ({ params }) => ({ id: /^[1-9]\d*$/.test(params.id) ? Number(params.id) : null })`.
- A página carrega `getPlayable(id)` (contador `seq` contra respostas fora de ordem, como as outras páginas).
  Estados: carregando (`Spinner`, "Abrindo o vídeo"), não encontrado (`NOT_FOUND` ou id inválido: `EmptyState`
  com volta ao catálogo), erro (`ErrorState` com "Tentar de novo") e **sem versão pronta**
  (`pickRoomSource(detail.sources)` nulo): `EmptyState` "Este vídeo ainda não tem uma versão pronta" com
  "Abrir o título" (`/titulo/<titleId>`), o mesmo aviso da sala.
- Cabeçalho: link de volta para `/titulo/<detail.title.id>` ("‹ <nome do título>"), `h1` com o nome do título e,
  quando `detail.episode`, a linha `episodeLabel(...)` e o nome do episódio (sem nome, só o rótulo). Sem chat, sem
  pessoas, sem `connectSocket`. O botão "Abrir como sala" é da Tarefa 10 e ainda não existe aqui.
- O `Player` vai dentro de `{#key detail.playable.id}`: ir de `/assistir/1` para `/assistir/2` remonta o player,
  e o `onready` (uma vez por montagem) roda de novo para o vídeo novo. `src={source.masterUrl}`,
  `thumbs={source.thumbsUrl}`, `poster` do fundo ou do pôster do título, `title` o nome do título.
- `onready(adapter)`: `startAt = resumeFrom(readProgress(detail.title.id), detail.playable.id)`; com `startAt > 0`,
  `adapter.seek(startAt)` e a faixa "Retomando de {formatClock(startAt)}" com o botão "Começar do início" por 8 s
  (`role="status"`; o botão faz `adapter.seek(0)` e some; some sozinha depois dos 8 s); depois `adapter.play()`
  dentro de `Promise.resolve(...).catch(() => {})` (autoplay bloqueado: o player fica parado no play). Liga
  `stop = trackProgress(adapter, { titleId: detail.title.id, playableId: detail.playable.id, duration: source.duration })`.
  O `stop` roda ao sair da página e ao trocar de vídeo (efeito com limpeza), nunca duas vezes para o mesmo
  adaptador.
- Visual: o quadro do player de borda a borda no celular, como o da sala (`.frame` com margem negativa); título
  e link de volta acima ou abaixo dele sem competir com os controles; a faixa de retomada sobre o canto do
  quadro, longe da barra de posição, com alvo de toque de 44 px; sem `tab` extra no teclado fora dela. Segue o
  sistema visual; nenhum token novo.
- `<title>`: `{nome do título} | Friend Cine`.

- [ ] **Step 1: Implement** pelas regras acima.
- [ ] **Step 2: Conferir no modo simulado** (`web-mock`, 5174; mídia gerada com `npm -w @friend-cine/web run
  mock:media`). Abra `/titulo/1`, entre em `/assistir/1` pela barra de endereço: o vídeo carrega, o cabeçalho traz
  "Rua das Acácias (SIMULADO)" e o link de volta; toque 7 s, pause, confira em `localStorage` a chave
  `friend-cine:progresso:1` com `position` perto de 7; recarregue: a faixa "Retomando de 0:07" aparece, o vídeo
  recomeça dali, "Começar do início" leva a 0:00 e a faixa some; sem apertar nada ela some em 8 s. Um vídeo de
  série (`/assistir/<id de um episódio>`): o cabeçalho traz "T1:E1" e o nome. Um vídeo sem versão pronta (um
  episódio "em preparo" do título 3) mostra o aviso com "Abrir o título"; `/assistir/9999` mostra "Vídeo não
  encontrado". Com o `localStorage` bloqueado (`Object.defineProperty(window, 'localStorage', { get() { throw
  new DOMException('x', 'SecurityError') } })` antes da carga) a tela toca sem lembrar e o console não tem
  erro. Capturas a 1280 e a 390 px (com e sem a faixa de retomada), olhadas. Console sem erro.
- [ ] **Step 3:** `npm run check` verde; commit `feat(web): tela de assistir sozinho em /assistir/<vídeo>, com retomada de onde parou`.

---

### Task 5: Botão principal da página do título e "Assistir junto" ao lado

**Files:**
- Create: `apps/web/src/lib/assistir/main-action.ts`, `apps/web/src/lib/assistir/main-action.test.ts`
- Modify: `apps/web/src/routes/titulo/[id]/+page.svelte` (CRLF)

**Interfaces:**
- Consumes: `Progress`, `readProgress` (Tarefa 1); `formatClock` (Tarefa 1); `episodeLabel` e o `episode` do
  `getPlayable` (Tarefa 3).
- Produces:

```ts
export interface MainAction { kind: 'play' | 'resume' | 'again'; playableId: number; label: string; code: string | null }
/**
 * O botão principal. Filme: `start.code` é nulo. Série: `start` é o primeiro episódio que dá para assistir
 * (code "T1:E1") e `progressCode` o rótulo do episódio do registro. `null`: nada para tocar (a página mostra o motivo).
 */
export function mainAction(i: {
  kind: 'movie' | 'series';
  progress: Progress | null;
  start: { playableId: number; code: string | null } | null;
  progressCode: string | null;
}): MainAction | null;
```

Regras de `mainAction` (`code` é o rótulo que o "Assistir junto" usa junto do nome do título):
- Filme, registro do mesmo vídeo: não visto → `{ kind: 'resume', label: 'Continuar (1:12:40)' }` (com `formatClock`
  da posição); visto → `{ kind: 'again', label: 'Assistir de novo' }`; sem registro, ou de outro vídeo →
  `{ kind: 'play', label: 'Assistir' }`. `start` nulo → `null`.
- Série, registro não visto e `progressCode` presente → `{ kind: 'resume', label: 'Continuar, T1:E3', playableId:
  progress.playableId, code: 'T1:E3' }`; senão `start` → `{ kind: 'play', label: 'Assistir, T1:E1' }`. Registro
  visto: igual a sem registro (o caso do desenho entra na Tarefa 9). Sem `start` nem retomada → `null`.

Regras da página:
- Valem os mesmos motivos de botão desligado de hoje (`movieWatch.reason`, `serieWhy`): sem `mainAction`, o botão
  principal fica desligado (`aria-disabled`, `aria-describedby` no motivo), como o "Assistir junto" de hoje.
- Com a ação, o botão principal é um link (`Button` com `href`) para `/assistir/<playableId>` com ícone de play;
  ao lado, "Assistir junto" (secundário): abre o `WatchTogether` para o **mesmo vídeo** da ação, do início
  (`label` do alvo: o nome do título, e na série `${título}, ${code}`); desligado quando o principal está.
- O registro só vale se o vídeo dele ainda existe no título (`title.playables.some((p) => p.id ===
  progress.playableId)`); senão a página o ignora, sem apagar nada. Na série com registro válido e não visto, a
  página chama `getPlayable(progress.playableId)` e monta `progressCode` com `episodeLabel`; falha ou sem
  `episode` → sem `progressCode` (o botão cai para "Assistir, T1:E1"). O registro é lido uma vez por título
  aberto (`readProgress(title.id)`), nunca a cada renderização.
- Série: `start` é o `firstWatchable` de hoje (primeiro episódio da temporada aberta que dá para assistir).
- O `EpisodeCard` continua abrindo a sala nesta tarefa (a Tarefa 6 o troca); `watchEpisode` e `startEpisode`
  ficam até lá.

- [ ] **Step 1: Write the failing tests.** Crie `apps/web/src/lib/assistir/main-action.test.ts`:

```ts
import { describe, expect, it } from 'vitest';
import type { Progress } from './progress';
import { mainAction } from './main-action';

const prog = (o: Partial<Progress> = {}): Progress => ({ playableId: 5, position: 4360, duration: 7200, updatedAt: 1, finished: false, ...o });
const movie = { kind: 'movie', start: { playableId: 5, code: null }, progressCode: null } as const;
const series = { kind: 'series', start: { playableId: 21, code: 'T1:E1' } } as const;

describe('botão principal da página do título', () => {
  it('filme: Assistir, Continuar (posição) e Assistir de novo', () => {
    expect(mainAction({ ...movie, progress: null })).toEqual({ kind: 'play', playableId: 5, label: 'Assistir', code: null });
    expect(mainAction({ ...movie, progress: prog() })).toEqual({ kind: 'resume', playableId: 5, label: 'Continuar (1:12:40)', code: null });
    expect(mainAction({ ...movie, progress: prog({ finished: true }) })).toEqual({ kind: 'again', playableId: 5, label: 'Assistir de novo', code: null });
  });

  it('filme: registro de outro vídeo é ignorado; sem vídeo para tocar não há ação', () => {
    expect(mainAction({ ...movie, progress: prog({ playableId: 9 }) })?.label).toBe('Assistir');
    expect(mainAction({ ...movie, start: null, progress: prog() })).toBeNull();
  });

  it('série: Assistir, T1:E1 sem registro; Continuar, T1:E3 com registro não visto', () => {
    expect(mainAction({ ...series, progress: null, progressCode: null })).toEqual({ kind: 'play', playableId: 21, label: 'Assistir, T1:E1', code: 'T1:E1' });
    expect(mainAction({ ...series, progress: prog({ playableId: 23 }), progressCode: 'T1:E3' })).toEqual({ kind: 'resume', playableId: 23, label: 'Continuar, T1:E3', code: 'T1:E3' });
  });

  it('série: sem o rótulo do registro, ou com o registro visto, volta ao primeiro episódio', () => {
    expect(mainAction({ ...series, progress: prog({ playableId: 23 }), progressCode: null })?.label).toBe('Assistir, T1:E1');
    expect(mainAction({ ...series, progress: prog({ playableId: 23, finished: true }), progressCode: 'T1:E3' })?.label).toBe('Assistir, T1:E1');
    expect(mainAction({ ...series, start: null, progress: null, progressCode: null })).toBeNull();
  });
});
```

- [ ] **Step 2: Run to verify it fails.**
  Run: `npx vitest run apps/web/src/lib/assistir/main-action.test.ts`
  Expected: FAIL — previsão: o arquivo cai no import (`./main-action` não existe).
- [ ] **Step 3: Implement** `mainAction` em `main-action.ts` e as regras da página.
- [ ] **Step 4: Run to verify it passes.**
  Run: `npx vitest run apps/web/src/lib/assistir/main-action.test.ts`
  Expected: PASS, 4 testes.
- [ ] **Step 5: Conferir no modo simulado** (`web-mock`, 5174). `/titulo/1` (filme pronto): "Assistir" leva a
  `/assistir/1` e "Assistir junto" abre o diálogo de sala para o mesmo vídeo; depois de ver 7 s e voltar:
  "Continuar (0:07)"; título 3 (série): "Assistir, T1:E1" ou o primeiro pronto; depois de ver 7 s do T1:E2,
  "Continuar, T1:E2"; sem versão pronta: o botão desligado com o motivo de hoje e "Assistir junto" desligado;
  registro de um vídeo que não existe (grave à mão `friend-cine:progresso:1` com `playableId: 999`): a página
  mostra "Assistir". Um vídeo visto até o fim (registro com `finished: true`): "Assistir de novo". Capturas a
  1280 e a 390 px com os dois botões lado a lado (a 390 px podem quebrar em duas linhas sem estourar), olhadas.
  Console sem erro.
- [ ] **Step 6:** `npm run check` verde; commit `feat(web): botão principal do título assiste sozinho (Assistir, Continuar, Assistir de novo) e Assistir junto ao lado`.

---

### Task 6: Clique no cartão de episódio assiste sozinho

**Files:**
- Modify: `apps/web/src/lib/titulo/EpisodeCard.svelte` (CRLF), `apps/web/src/lib/titulo/EpisodeList.svelte` (CRLF),
  `apps/web/src/routes/titulo/[id]/+page.svelte` (CRLF)

**Interfaces:**
- Produces: `EpisodeCard` e `EpisodeList` sem a prop `onwatch`.

Regras:
- Episódio que dá para assistir (`watch.canWatch`): o cartão inteiro é um link `<a href="/assistir/<playableId>">`
  com `aria-label="Assistir: episódio N, nome"` (o texto de hoje, trocando "Assistir junto" por "Assistir"). A
  lógica da prévia (`HoverPreview`) fica como está: o clique que a prévia suprime (`preview.takeClick`, depois de
  segurar o dedo) não navega (`preventDefault`). Sem segundo botão no cartão.
- Episódio que não dá (sem arquivo, em preparo, falhou): o cartão fica sem link, com `aria-disabled="true"`, fora
  da ordem de tabulação, com o `aria-describedby` de hoje (o texto do `missing` ou o motivo), a mesma aparência de
  desligado e sem prévia. Nada de `<a>` sem `href`.
- A página deixa de passar `onwatch` e apaga `watchEpisode` e `startEpisode`: o botão principal (Tarefa 5) já é
  o caminho para a série.

- [ ] **Step 1: Implement** pelas regras acima.
- [ ] **Step 2: Conferir no modo simulado** (`web-mock`, 5174). Em `/titulo/3`: clicar num cartão pronto leva a
  `/assistir/<id>` (a barra de endereço e o cabeçalho conferem); o leitor de tela diz "Assistir: episódio 2,
  Episódio 2 (SIMULADO)" (`read_page` mostra o nome do link); Tab passa só pelos cartões prontos; cartão em
  preparo, sem versão e "Estreia em..." do título 5 continuam desligados com o texto ligado por
  `aria-describedby`; parar o mouse sobre um cartão pronto ainda toca a prévia; clique com o botão do meio abre
  em outra aba. Capturas a 1280 e a 390 px, olhadas. Console sem erro.
- [ ] **Step 3:** `npm run check` verde; commit `feat(web): clique no cartão de episódio assiste sozinho`.

---

### Task 7: "Assistir" no destaque da home, documentação e fumaça da parte 1

**Files:**
- Modify: `apps/web/src/lib/catalogo/Hero.svelte` (CRLF), `apps/web/src/lib/titulo/playable-state.ts` (CRLF, só o
  comentário de `seasonWhy`), `apps/web/scripts/fumaca.py` (CRLF), `docs/features/web-telas.md` (CRLF),
  `CHANGELOG.md` (CRLF)

Regras:
- `Hero.svelte`: o texto "Assistir junto" vira "Assistir" nos dois botões (o ligado e o `aria-disabled`); o link
  continua indo para `/titulo/<id>`.
- Comentário de `seasonWhy` em `playable-state.ts`: "Por que o botão principal está desligado na temporada
  aberta...", sem citar "Assistir junto".
- `fumaca.py`: depois do passo "mensagem aparece no chat" e antes de `nav.close()`, o roteiro de assistir
  sozinho: voltar ao título (`pg.goto(f"{BASE}/titulo/1")`), clicar no link "Assistir"
  (`pg.get_by_role("link", name="Assistir", exact=True)`), `pg.wait_for_url("**/assistir/**")`, esperar o
  `video` e dar o play (mesmo gesto do passo da sala), esperar o `currentTime` passar de 6, pausar
  (`document.querySelector('video').pause()`), `passo("assistir sozinho: vídeo tocando e posição gravada")`;
  recarregar (`pg.reload()`), esperar o texto "Retomando de" e `passo("retoma de onde parou")`. Atualize o
  resumo do topo do arquivo (assistir sozinho e retomada).
- `docs/features/web-telas.md`: no fluxo principal, `T -->|"Assistir"| A["Assistir /assistir/id"]` e
  `A -->|"Abrir como sala"| S` fica para a Tarefa 11 (só o `Assistir` entra agora); seção "Título": botão
  principal e "Assistir junto" ao lado, os rótulos (Assistir, Assistir, T1:E1, Continuar (m:ss), Continuar,
  T1:E3, Assistir de novo), o cartão de episódio como link; nova seção "Assistir (`/assistir/[id]`)" com
  problema, requisitos (player sem sincronia, cabeçalho com título e episódio, progresso no navegador a cada 5 s,
  visto a partir de 95%, "Começar do início" por 8 s, o que acontece sem `localStorage`), estados, acessibilidade
  e as rotas da API (`getPlayable`); "Início": o destaque diz "Assistir". `CHANGELOG.md`, em "## [Não lançado]" /
  "### Adicionado", um item no topo: assistir sozinho (`/assistir/<vídeo>`, "Continuar de onde parou" no
  navegador, botão "Assistir" na página do título e no destaque, cartão de episódio que assiste) e o campo
  `episode` do `getPlayable`.
- [ ] **Step 1: Implement** pelas regras acima.
- [ ] **Step 2: Fumaça.**
  Run: `python apps/web/scripts/fumaca.py`
  Expected: todos os passos impressos, inclusive os dois novos, e `FUMAÇA PASSOU`, saída 0 (sobe só o modo
  simulado na porta 5299).
- [ ] **Step 3: Conferir** o destaque da home no modo simulado (`/`): "Assistir" leva ao título; captura a 1280 e a
  390 px, olhada.
- [ ] **Step 4:** `npm run check` e `npx vitest run` sem vermelho além dos 4 arquivos da linha de base (ver "Antes
  de começar"); contagem esperada: 879 + 19 = 898 passam e 5 pulados, em 82 + 3 = 85 arquivos (os 19 testes novos
  das tarefas 1 a 5: 7 de `progress` e `format`, 6 de `track`, 2 da Tarefa 3, 4 de `main-action`; os 3 arquivos
  novos: `progress.test.ts`, `track.test.ts`, `main-action.test.ts`); commit
  `feat(web): destaque da home diz Assistir; docs e fumaça de assistir sozinho`.

**Parada:** terminada a Tarefa 7, a execução para e relata (ramo, commits, resultados de `npm run check` e
`npx vitest run`, capturas, o que falta). As tarefas 8 a 11 dependem do ramo da frente B.

---

## Parte 2: depende da frente B

Cada tarefa abaixo só começa depois que o ramo da frente B for trazido para cá. Antes de cada uma, confira os
nomes que ela consome contra o código trazido (`git grep -n` pelo nome): o plano os tirou do plano da frente B
(`docs/planos/2026-12-07-sala-continua.md`), não do código dela.

### Task 8: Tela do fim ao assistir sozinho, com a contagem do próximo episódio (depende da frente B)

**Files:**
- Modify: `apps/web/src/routes/assistir/[id]/+page.svelte`
- Consome (da frente B): `Player.svelte` com a prop `layer?: Snippet`; o evento `ended` do `PlayerAdapter`
  (`on('ended', cb)`); `apps/web/src/lib/a-seguir/EndScreen.svelte` (props `data`, `secondsLeft`, `suggestions?`,
  `pickLabel`, `onpick`, `onpicktitle`, `onreplay?`, `oncancel?`, `onstartnow?`, `onbrowse`, `onclose`);
  `loadUpNext(playableId, title)`, `secondsLeft(at, serverNow)`, `UpNextData`, `playableChoice`
  (`apps/web/src/lib/a-seguir/up-next.ts`); `getNextEpisode` (`GET /api/v1/playables/:id/next`).

Regras:
- A página carrega `loadUpNext(detail.playable.id, detail.title)` ao ficar pronta (em paralelo com o vídeo, para a
  tela do fim abrir de uma vez); falha vira vazio, a tela do fim abre sem o próximo episódio.
- No `ended` do adaptador: `saveProgress(titleId, { playableId, position: duração, duration, finished: true })` e
  a tela do fim abre pelo `layer` do `Player`, sem sugestões (`suggestions` não é passado), com
  `pickLabel="Assistir"`.
- Contagem de 10 s só quando `data.next` existe, está pronto e tem `playableId`: um instante local `at =
  Date.now() + 10_000`, `secondsLeft(at, Date.now())` recalculado a cada 250 ms só enquanto há contagem; ao
  chegar a 0, `goto('/assistir/<next.playableId>')`. `oncancel` desliga a contagem e a tela fica; `onstartnow`
  navega na hora; `onclose` (fechar a tela do fim) também desliga a contagem e mostra o player parado no fim.
- `onpick(playableId)` → `goto('/assistir/<playableId>')`. `onpicktitle(título)`: filme (um playable, via
  `getTitle` e `playableChoice`) → `/assistir/<playableId>`; série ou sem vídeo pronto → `/titulo/<id>`.
  `onreplay`: `adapter.seek(0)`, `adapter.play()` e fecha a tela. `onbrowse` → `goto('/catalogo')`.
- Os timers somem ao sair da página e ao trocar de vídeo; um segundo `ended` (depois de "Assistir de novo")
  abre a tela de novo; `ended` com a tela já aberta não reinicia a contagem.
- O botão "Abrir como sala" ainda não existe aqui (Tarefa 10).

- [ ] **Step 1: Implement** pelas regras acima.
- [ ] **Step 2: Conferir no modo simulado** (`web-mock`, 5174). Em `/assistir/<T1:E1 de "Noites de Cobre">`,
  arraste a barra para perto do fim (o vídeo simulado dura 120 s) e deixe acabar: a tela do fim aparece sobre o
  player com "Começa em 10 s", conta e leva sozinha a `/assistir/<T1:E2>`, que retoma do 0:00 (o registro do E1
  ficou como visto); em T1:E2, o fim mostra "T1:E3 ainda não está pronto", sem contagem; "Cancelar" (no E1)
  para a contagem e a tela fica; "Fechar" mostra o player parado no fim; "Assistir de novo" recomeça do 0:00;
  "Procurar no catálogo" leva a `/catalogo`; um item de "Parecidos" que é filme abre `/assistir/...` e uma série
  abre `/titulo/...`. Em tela cheia a tela do fim aparece. Capturas a 1280 e a 390 px (a 390 px rola dentro do
  player), olhadas. Console sem erro.
- [ ] **Step 3:** `npm run check` verde; commit `feat(web): tela do fim ao assistir sozinho, com a contagem do próximo episódio`.

---

### Task 9: Botão do título segue o próximo episódio quando o último foi visto até o fim (depende da frente B)

**Files:**
- Modify: `apps/web/src/lib/assistir/main-action.ts`, `apps/web/src/lib/assistir/main-action.test.ts`,
  `apps/web/src/routes/titulo/[id]/+page.svelte` (CRLF)
- Consome (da frente B): `getNextEpisode` e o tipo `NextEpisode` (`{ episodeId, label, name, playableId, ready }`);
  `missingEpisodeLabel(airDate, today)` e `localToday()` (já existem).

**Interfaces:**
- Produces (muda a assinatura da Tarefa 5, de forma compatível):

```ts
export interface MainAction {
  kind: 'play' | 'resume' | 'again' | 'blocked';
  playableId: number | null;        // nulo só em 'blocked'
  label: string;
  code: string | null;
  reason?: string;                  // só em 'blocked'
}
// i ganha, todos opcionais e só lidos em série com registro visto:
//   next?: NextEpisode | null;  airDateOf?: (episodeId: number) => string | null;  today?: string  (padrão: localToday())
```

Regras (série com registro válido e **visto**; `next` é o resultado de `getNextEpisode(progress.playableId)`):
- `next` com `playableId` e `ready` → `{ kind: 'play', label: 'Assistir, T1:E4', playableId: next.playableId }`.
- `next` com `playableId` e não pronto → `{ kind: 'blocked', label: 'Assistir, T1:E4', reason: 'Versões em preparo' }`.
- `next` sem `playableId` → `{ kind: 'blocked', label: 'Assistir, T1:E4', reason: missingEpisodeLabel(airDateOf(next.episodeId), today) }`
  (`airDateOf` nulo ou sem a data: "Ainda não está no acervo").
- `next` nulo (era o último episódio) → `{ kind: 'again', label: 'Assistir de novo, T1:E1', playableId: start.playableId }`.
- `next` ainda não carregado (`undefined`) → como hoje (cai no `start`).
- Filme e série com registro não visto: nada muda.

Regras da página: ao abrir uma série cujo registro válido está visto, chama `getNextEpisode(progress.playableId)`
(falha: `next` indefinido, cai no `start`); `airDateOf` procura em `episodes` da temporada aberta (limite
conhecido: o próximo episódio em outra temporada mostra "Ainda não está no acervo"). `blocked` desliga o botão
principal e o "Assistir junto" com o motivo ligado por `aria-describedby`; a lista de episódios continua clicável.

- [ ] **Step 1: Write the failing tests.** Em `main-action.test.ts`, acrescente (mesmos `prog` e `series`):

```ts
describe('série vista até o fim: segue o próximo episódio', () => {
  const visto = prog({ playableId: 23, finished: true });
  const next = { episodeId: 4, label: 'T1:E4', name: null, playableId: 24, ready: true };
  const base = { ...series, progress: visto, progressCode: 'T1:E3', today: '2026-12-07' };

  it('próximo pronto: Assistir, T1:E4', () => {
    expect(mainAction({ ...base, next })).toMatchObject({ kind: 'play', playableId: 24, label: 'Assistir, T1:E4' });
  });
  it('próximo sem versão pronta ou fora do acervo: desligado, com o motivo', () => {
    expect(mainAction({ ...base, next: { ...next, ready: false } })).toMatchObject({ kind: 'blocked', playableId: null, label: 'Assistir, T1:E4', reason: 'Versões em preparo' });
    expect(mainAction({ ...base, next: { ...next, playableId: null, ready: false }, airDateOf: () => '2027-01-12' })).toMatchObject({ kind: 'blocked', reason: 'Estreia em 12 de janeiro de 2027' });
    expect(mainAction({ ...base, next: { ...next, playableId: null, ready: false }, airDateOf: () => null })).toMatchObject({ reason: 'Ainda não está no acervo' });
  });
  it('sem próximo: Assistir de novo, T1:E1; sem a resposta ainda: o primeiro episódio', () => {
    expect(mainAction({ ...base, next: null })).toMatchObject({ kind: 'again', playableId: 21, label: 'Assistir de novo, T1:E1' });
    expect(mainAction(base)).toMatchObject({ kind: 'play', label: 'Assistir, T1:E1' });
  });
});
```

- [ ] **Step 2: Run to verify it fails.**
  Run: `npx vitest run apps/web/src/lib/assistir/main-action.test.ts`
  Expected: FAIL — previsão: os 3 novos (a assinatura ainda não aceita `next`); os 4 da Tarefa 5 seguem verdes.
- [ ] **Step 3: Implement** as regras em `main-action.ts` e na página.
- [ ] **Step 4: Run to verify it passes.**
  Run: `npx vitest run apps/web/src/lib/assistir/main-action.test.ts`
  Expected: PASS, 7 testes.
- [ ] **Step 5: Conferir no modo simulado** (`web-mock`, 5174), com registros gravados à mão em
  `friend-cine:progresso:3` (`finished: true`): no T1:E1 com o E2 pronto, "Assistir, T1:E2"; no T1:E2, o botão
  "Assistir, T1:E3" desligado com "Versões em preparo"; no último episódio, "Assistir de novo, T1:E1"; o
  "Assistir junto" segue o mesmo estado. Capturas a 1280 e a 390 px do botão desligado com o motivo, olhadas.
  Console sem erro.
- [ ] **Step 6:** `npm run check` verde; commit `feat(web): botão do título segue o próximo episódio quando o último foi visto até o fim`.

---

### Task 10: "Abrir como sala" na tela de assistir, na posição atual (depende da frente B)

**Files:**
- Modify: `packages/shared/src/api/routes.ts` (CRLF, `createRoom`, linha 398), `packages/shared/test/contracts.test.ts`,
  `apps/api/src/rooms/routes.ts` e `apps/api/src/rooms/registry.ts` (CRLF), `apps/api/test/rooms.routes.test.ts`
  (CRLF), `apps/web/src/lib/titulo/WatchTogether.svelte` (CRLF), `apps/web/src/lib/sala/arrival.ts` e
  `arrival.test.ts` (da frente B), `apps/web/src/routes/sala/[id]/+page.svelte` (CRLF),
  `apps/web/src/mocks/handlers.ts` e `apps/web/src/lib/sala/sync-stub.ts` (CRLF), `apps/web/src/routes/assistir/[id]/+page.svelte`
- Consome (da frente B): `loadRoomVideo` em `apps/api/src/rooms/video.ts` (o `createRoom` passa a usá-la; devolve
  `duration`); `shareOnArrival(roomId)` e `takeShareOnArrival(roomId)` em `lib/sala/arrival.ts`; `sharing`
  `$bindable` do `RoomHeader.svelte`.

**Interfaces:**
- Produces:

```ts
// packages/shared/src/api/routes.ts, no body do createRoom
startAt: z.number().min(0).optional(),   // segundos; omitido = 0
// apps/web/src/lib/sala/arrival.ts
/** Marca que, ao fechar a janela de compartilhar da chegada, a sala volta a tocar (sala aberta com startAt). */
export function playAfterShare(roomId: string): void;
/** true uma vez para a sala marcada; depois, e para outras salas, false. */
export function takePlayAfterShare(roomId: string): boolean;
// WatchTogether.svelte: a prop opcional `startAt?: number` e `heading?: string` ("Assistir junto" por padrão)
```

Regras:
- **API:** `createRoom` aceita `startAt`; a sala nasce **pausada** (o relógio já nasce pausado) com a posição em
  `startAt`; `startAt` maior que a duração conhecida do vídeo (`loadRoomVideo`) vira a duração; sem duração
  conhecida, vale como veio. Negativo ou não numérico: 400 pela validação do corpo. `startAt` não entra na
  Atividade nem em nenhuma resposta além da posição da sala (`room:welcome` e `room:state` já a trazem).
- **Web, sala:** `WatchTogether` com `startAt` define o corpo do `createRoom` com `startAt`, o título do diálogo
  vira `heading` ("Abrir como sala") e, depois de `shareOnArrival(id)`, chama `playAfterShare(id)`. A página da
  sala, quando a janela de compartilhar da chegada fecha (`sharing` passa a falso depois de `takeShareOnArrival`
  ter dado verdadeiro) e `takePlayAfterShare(id)` dá verdadeiro, chama `sync.play()`. Salas criadas sem
  `startAt` ficam como a frente B as deixa (a janela abre; o play é de quem apertar).
- **Web, tela de assistir:** botão "Abrir como sala" (secundário, no cabeçalho) abre o `WatchTogether` com
  `target = { playableId, label: nome do título (+ ", T1:E3"), opener }`, `startAt = Math.floor(adapter.getTime())`
  e `heading="Abrir como sala"`. Ao abrir, pausa o player (a posição fica estável); se estava tocando e a pessoa
  cancela, volta a tocar. O progresso já gravado vale (a Tarefa 2 grava na pausa).
- **Mock:** `handlers.ts` aceita `startAt` no `createRoom` e o guarda num mapa em memória
  `apps/web/src/mocks/room-start.ts` (como `room-passwords.ts`); `sync-stub.ts` começa a sala dali, pausada.

- [ ] **Step 1: Write the failing tests.** Em `packages/shared/test/contracts.test.ts`, acrescente ao teste do
  `createRoom` (ou um teste novo no mesmo `describe`): `startAt: 90` e `startAt: 0` passam; `startAt: -1` e
  `startAt: 'x'` falham. Em `apps/api/test/rooms.routes.test.ts`, no estilo dos testes vizinhos do `createRoom`:

```ts
it('startAt: a sala nasce pausada na posição pedida', async () => {
  const res = await ctx.app.inject({ method: 'POST', url: '/api/v1/rooms', payload: { playableId: ctx.playableId, name: 'Sala', startAt: 90 } });
  expect(res.statusCode).toBe(200);
  const welcome = await joinAndWelcome(ctx, res.json().id); // o auxiliar do arquivo que entra na sala e devolve o room:welcome
  expect(welcome.state).toMatchObject({ playing: false, position: 90 });
});
it('startAt maior que a duração do vídeo vira a duração; negativo é recusado', async () => {
  // o vídeo do teste tem `duration` 120 (seedVideo da frente B)
  const alto = await ctx.app.inject({ method: 'POST', url: '/api/v1/rooms', payload: { playableId: ctx.playableId, name: 'Sala', startAt: 9999 } });
  expect((await joinAndWelcome(ctx, alto.json().id)).state.position).toBe(120);
  const neg = await ctx.app.inject({ method: 'POST', url: '/api/v1/rooms', payload: { playableId: ctx.playableId, name: 'Sala', startAt: -1 } });
  expect(neg.statusCode).toBe(400);
});
it('startAt não vai para a Atividade', async () => {
  await ctx.app.inject({ method: 'POST', url: '/api/v1/rooms', payload: { playableId: ctx.playableId, name: 'Sala', startAt: 90 } });
  const rows = await ctx.db.activity.findMany({ where: { entity: 'room' } });
  expect(JSON.stringify(rows)).not.toContain('startAt');
});
```

  (os nomes `ctx`, `joinAndWelcome` e o vídeo com `duration` são os do arquivo e do `rooms.helpers.ts` já
  trazidos pela frente B; o executor os adapta ao que existe lá). Em `apps/web/src/lib/sala/arrival.test.ts`:
  `playAfterShare('r1')` → `takePlayAfterShare('r2')` falso, `takePlayAfterShare('r1')` verdadeiro, depois falso.
  Em `apps/web/src/mocks/handlers.test.ts` (ou o teste de `sync-stub`): a sala criada com `startAt: 90` abre
  pausada em 90.
- [ ] **Step 2: Run to verify it fails.**
  Run: `npx vitest run packages/shared/test/contracts.test.ts apps/api/test/rooms.routes.test.ts apps/web/src/lib/sala/arrival.test.ts apps/web/src/mocks/handlers.test.ts apps/web/src/lib/sala/sync-stub.test.ts`
  Expected: FAIL — previsão: os testes novos (o corpo ainda recusa/ignora `startAt`; as funções novas de
  `arrival.ts` não existem); os de antes seguem verdes.
- [ ] **Step 3: Implement** contrato, API, `WatchTogether`, `arrival.ts`, página da sala, mock e a tela de
  assistir pelas regras acima.
- [ ] **Step 4: Run to verify it passes.**
  Run: o mesmo comando do Step 2.
  Expected: PASS, sem teste vermelho (cinco arquivos).
- [ ] **Step 5: Conferir no modo simulado** (`web-mock`, 5174). Em `/assistir/<id>`, tocando perto de 0:20,
  "Abrir como sala": o vídeo pausa, o diálogo diz "Abrir como sala" com o nome e a senha opcional; "Criar sala"
  leva a `/sala/<id>` com a janela "Compartilhar a sala" aberta, o vídeo parado perto de 0:20; "Fechar" a janela
  e o vídeo volta a tocar dali; com senha de 6 números, a janela traz o link com `#senha=` e a URL da sala não
  tem a senha nem `startAt`. "Cancelar" o diálogo com o vídeo que estava tocando: ele volta a tocar. O
  "Assistir junto" da página do título continua abrindo o diálogo com o título "Assistir junto" e a sala nasce
  em 0:00. Capturas a 1280 e a 390 px do diálogo e da sala recém-aberta, olhadas. Console sem erro.
- [ ] **Step 6:** `npm run check` verde; commit `feat: abrir como sala a partir da tela de assistir, na posição atual (startAt)`.

---

### Task 11: Documentação e fumaça do que depende da frente B (depende da frente B)

**Files:**
- Modify: `apps/web/scripts/fumaca.py` (CRLF), `docs/features/web-telas.md` (CRLF), `docs/features/api-servidor.md`
  (CRLF, o `createRoom` com `startAt`), `CHANGELOG.md` (CRLF)

Regras:
- `docs/features/web-telas.md`: o fluxo principal ganha `A -->|"Abrir como sala"| S`; a seção "Assistir" ganha a
  tela do fim ao assistir sozinho (próximo episódio com contagem de 10 s cancelável, "Assistir de novo",
  "Procurar no catálogo", sem sugestões), "Abrir como sala" (pausa, posição atual, janela de compartilhar ao
  chegar, volta a tocar ao fechar), e a seção "Título" ganha os casos do próximo episódio (Assistir, T1:E4,
  desligado com o motivo, Assistir de novo, T1:E1) com o limite da data de estreia. `api-servidor.md`: `startAt`
  do `createRoom` (segundos, ≥ 0, pausada, limitado à duração). `CHANGELOG.md`: acrescente ao item de assistir
  sozinho o "Abrir como sala" e a tela do fim.
- `fumaca.py`: ao fim do roteiro de assistir sozinho, depois de "retoma de onde parou": clicar em "Abrir como
  sala" (`pg.get_by_role("button", name="Abrir como sala")`), "Criar sala", `pg.wait_for_url("**/sala/**")`, ver a
  janela "Compartilhar a sala" (`get_by_role("dialog", name="Compartilhar a sala")`),
  `passo("abrir como sala")`.
- [ ] **Step 1: Implement** pelas regras acima.
- [ ] **Step 2: Fumaça.**
  Run: `python apps/web/scripts/fumaca.py`
  Expected: todos os passos impressos e `FUMAÇA PASSOU`, saída 0.
- [ ] **Step 3:** `npm run check` verde e `npx vitest run` sem vermelho; commit `docs: assistir sozinho com a tela do fim e Abrir como sala; fumaça`.

---

## Self-review

**Cobertura do desenho (Frente A):**
- página do título com "Assistir", "Continuar" e "Assistir junto" → tarefas 5 e 9; os rótulos, "Assistir, T1:E1"
  e os motivos de desligado → 5 e 9;
- rota `/assistir/<playableId>` sem tempo real, aviso sem versão pronta, cabeçalho, "Abrir como sala" → 4 e 10;
- continuar de onde parou, `localStorage`, 95%, "Começar do início", falha do armazenamento → 1, 2 e 4;
- `startAt` no `createRoom`, sala pausada na posição, janela de compartilhar aberta, volta a tocar → 10;
- clique do `EpisodeCard` e rótulo acessível → 6; "Assistir" no `Hero` → 7;
- tela do fim sozinho (próximo com contagem de 10 s cancelável, "Assistir de novo", "Procurar no catálogo",
  sem sugestões) → 8; textos de `/salas` e da faixa da home continuam certos (o botão segue existindo): nada a fazer.
- Fora: o desenho pede que a página do título "continue com todos os trilhos de coleção": não muda.

**Tipos entre tarefas:** `Progress`/`readProgress`/`saveProgress`/`resumeFrom` (1) são os usados em 2, 4, 5, 8;
`trackProgress` (2) em 4; `episodeLabel` e `episode` (3) em 4 e 5; `MainAction` (5) é estendido em 9 com
`'blocked'` e `playableId` nulo (a página da 5 só lê `playableId` quando `kind !== 'blocked'`, e a 9 a ajusta);
`playAfterShare`/`takePlayAfterShare` (10) estendem o `arrival.ts` da frente B.

**Proporção:** os blocos de código são os testes (inteiros, como o passo "Write the failing test" pede) e as
assinaturas; as tarefas de tela vão em regras e conferência no simulado.

**Pontos que o plano não pode fechar sem o código da frente B** (anotados nas tarefas 8 a 10): os nomes exatos
de `loadUpNext`, das props do `EndScreen`, do auxiliar de teste de sala (`joinAndWelcome`) e do `seedVideo`
com duração; o `RoomHeader` com `sharing` `$bindable`.
