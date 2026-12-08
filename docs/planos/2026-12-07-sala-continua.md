# Sala que continua: plano de implementação

Para quem executa: as tarefas vão na ordem, e os passos usam `- [ ]`.

**Objetivo:** a sala segue de vídeo em vídeo sem ninguém sair: quem controla troca o vídeo a qualquer momento,
qualquer membro sugere (cartão no chat), o fim do vídeo mostra o que vem a seguir e, em série, conta 10 s e
começa o próximo episódio; quem cria a sala chega com a janela de compartilhar aberta.

**Arquitetura:** o contrato (`packages/shared`) ganha os eventos `room:switch`, `room:suggest`, `room:ended`,
`room:upnext-cancel` e `room:switched`, os campos `finished` e `upNext` no estado, `suggestion` na mensagem e
`suggestions` no `room:welcome`, e a rota `getNextEpisode`. Na API, um módulo novo (`rooms/video.ts`) lê do
banco os dados de um vídeo para a sala e o próximo episódio; o socket consulta e passa o resultado ao registro,
que continua sem banco e guarda troca, sugestões, fim e contagem na memória da sala. Na web, a sincronia trata
o fim e a troca sem eco, a página da sala troca a fonte do player sem desmontá-lo, e três peças novas (aba "A
seguir", tela do fim, cartão de sugestão) leem o que um módulo puro (`lib/a-seguir/up-next.ts`) monta.

**Tecnologia:** Fastify 5, Socket.io, Prisma, Zod, SvelteKit (Svelte 5 runes), Vitest, MSW no modo simulado.

**Spec:** `docs/design/2026-12-07-assistir-sozinho-e-sala-continua-design.md` (só a "Peça comum" e a "Frente B").

**Conferido em:** 0df2522 docs: desenho de assistir sozinho e sala que continua (aprovado)

## Global Constraints

- Código, documentos e mensagens de commit não citam as ferramentas usadas para escrevê-los; o repositório é
  público. Mensagens de commit no estilo do `git log` (`feat(api): ...`, em português), sem
  linha de coautoria.
- Checkout em CRLF na árvore e LF no índice (`git ls-files --eol`): toda edição de arquivo existente preserva o
  fim de linha dele; arquivo novo em LF.
- Sem migração de banco e sem `db:migracao`; o schema Prisma não muda.
- Testes de banco só no banco de teste que o projeto configura: sem `TEST_DB_DRIVER`, `configTeste()` em
  `apps/api/test/db.helpers.ts:29-30` usa uma cópia temporária do SQLite modelo; com `TEST_DB_DRIVER=mysql`, o
  `DB_TEST_*` (nunca o `DB_NAME`). **Nunca subir a API** (`npm run dev`, `npm start`): o `.env` deste checkout
  aponta para a produção. O modo simulado da web (`web-mock`, porta 5174, e a fumaça na 5299) não sobe a API e
  pode rodar.
- Textos de tela em português. As telas novas seguem `docs/design/2026-12-05-web-sistema-visual.md` e se
  conferem no modo simulado em capturas de 1280 e 390 px de largura.
- Senha da sala e chave de dono nunca em log, URL, Atividade ou resposta. Troca e sugestão não vão para a
  Atividade (só criar e encerrar sala continuam indo).
- Não tocar em `apps/web/src/routes/titulo/[id]/+page.svelte` nem em `apps/web/src/lib/titulo/EpisodeCard.svelte`
  (outra execução mexe neles). Rota `/assistir`, progresso no navegador, botões da página do título, `startAt`
  no `createRoom` e `Hero.svelte` são da frente A e ficam fora.
- `npm run check` inteiro verde antes de cada commit.

### Por onde mais este dado aparece

Tirado de busca por `this.view(` (4 chamadas em `registry.ts`: `create`, `list`, `get`, `join`),
`recordActivity(` (2, em `rooms/routes.ts:50` e `:64`), `app.log` (2, em `rooms/socket.ts:43` e `:78`) e
`ownerKey`/`password` em `apps/api/src/rooms`.

| Dado | Onde é gravado ou derivado | Forma | Quem pode ler |
|---|---|---|---|
| senha da sala | `RoomRec.password` (fora de `info`) | texto em memória | só o registro; `view()` expõe só `hasPassword` |
| chave de dono | `RoomRec.ownerKey`; resposta do `createRoom` | texto | só quem cria |
| sala pública | `view()` → `listRooms`, `getRoom`, `createRoom`, `room:welcome.room` e, novo, `room:switched.room` | `Room` | todos na sala ou na lista |
| duração e "pronto" do vídeo | `RoomVideo` de `loadRoomVideo`; a duração fica em `RoomRec.duration`, fora de `info` | número em memória | só o registro |
| sugestão | `RoomRec.suggestions`, `ChatMessage.suggestion`, `room:welcome.suggestions` | `RoomSuggestion` + apelido | todos na sala |
| erro de banco num evento | `app.log.error({ err, event })` | log | o dono do servidor; a carga do evento não vai junto |

"Nunca sai por aqui", com teste nomeado: `room:switched`, `room:state` e `room:welcome` depois da troca não
levam a senha nem a chave (Tarefa 3, `troca e sugestão não vão para a Atividade nem levam senha ou chave`);
`room:switched.room` tem só as chaves do `Room`, sem `duration` nem `ready` (Tarefa 3, `quem controla troca:
todos esperam carregar e a sala recomeça do 0:00 junta`); Atividade sem linha nova por troca ou sugestão
(Tarefa 3, o mesmo teste da senha). Log: sem teste, porque o `buildApp` não aceita destino de log; a
conferência é por leitura — o único `app.log` novo é o do `on()` assíncrono, com `{ err, event }` como o
síncrono de hoje, sem a carga.

## Review Focus

Cada linha vem de "Pontos de atenção para quem constrói" do desenho e tem teste na tarefa dona do código.

- A pausa do fim (`pause` antes de `ended`) não vira `room:pause`; com os controles travados, quem não é dono
  não vê "Só o dono da sala controla o vídeo agora" — Tarefa 5, `a pausa do fim não vira room:pause...`.
- Depois da troca, cada um avisa que carregou: o servidor põe todos na espera coletiva (15 s por pessoa) e a
  sincronia manda `room:ready` no `canplay` do vídeo novo (ou na hora, se o vídeo é o mesmo) — Tarefa 3
  (`quem controla troca...`, `troca: quem não avisa sai da espera em 15 s`) e Tarefa 5 (`troca: room:switched
  atualiza a sala...`, `troca para o mesmo vídeo...`).
- Dois `room:ended` juntos: um fim só, uma contagem só — Tarefa 4, `dois avisos de fim: um fim só, uma contagem
  só`.
- A sala fecha no meio da contagem (encerrada, vídeo apagado, `app.close()`), ou o vídeo da contagem é apagado:
  o timer some — Tarefa 4, `a sala fecha no meio da contagem...`.
- Quem entra durante a tela do fim vê a mesma contagem e as mesmas sugestões — Tarefa 4, `quem entra na tela do
  fim...`; o número de segundos sai de `secondsLeft`, Tarefa 7.
- Sugestão de um vídeo apagado depois: "Começar" falha com "Vídeo não encontrado" e a sala segue — Tarefa 3,
  `sugestão de vídeo apagado: Começar falha e a sala segue`.
- O modo simulado simula troca, sugestão, fim e contagem — Tarefa 2 (`mockNextEpisode`, `mockRoomVideo`) e
  Tarefa 5 (testes da sincronia local).
- Somados pelo plano: toque acidental no play de um vídeo terminado não recomeça para todos (Tarefa 4,
  `room:play no fim não muda nada...`, e Tarefa 5, `com a sala no fim, o recomeço do navegador...`); trocar
  durante a contagem desarma a contagem (Tarefa 4).
- `apps/web/src/mocks/handlers.ts` também muda na execução dos episódios: conflito ali é de linhas somadas,
  resolvido no merge (sem teste).

## Decisões do plano (onde o desenho deixou escolha)

- **Aviso de carregado depois da troca** ("Fica para quem constrói"): o servidor põe todos os membros na espera
  (`waiting`, com `WAIT_TIMEOUT_MS` por pessoa) e liga `autoResume`; a sala volta a tocar do 0:00 quando o
  último avisa ou estoura os 15 s. O cliente, depois de `room:switched`, ignora `play`, `pause`, `seeked`,
  `waiting` e `ended` do player (a troca de fonte dispara esses eventos) até o `canplay` do vídeo novo
  (`getTime() < 0.5`), quando manda `room:ready` uma vez. Troca para o mesmo vídeo não recarrega a fonte:
  o cliente manda `room:ready` na hora.
- **Duração:** a da fonte `original` (`Source.duration`), lida ao criar a sala e a cada troca; sem fonte ou
  sem duração, `null` (fim aceito em qualquer posição). Folga de 10 s (`ENDED_SLACK_S`): aceito com
  `roomPosition >= duration - 10`. Ao aceitar, o relógio para em `duration` (ou na posição, se `null`).
- **Sugestão repetida:** a lista não duplica; a repetida vai para o fim da lista com o apelido de quem sugeriu
  por último, e o cartão sai de novo no chat (o chat é o registro do que foi dito). Sugestão de vídeo sem
  versão pronta é recusada como a troca (`VIDEO_NOT_READY`), como o desenho diz em "Erros novos".
- **Vídeo da contagem apagado:** `closeByPlayable` também desarma a contagem que aponta para o vídeo apagado
  (senão a troca automática usaria dados já carregados de um vídeo que não existe mais).
- **Erros `VIDEO_*`** ficam na faixa de erro da sala como os outros erros de evento, e somem no próximo
  `room:switched`.
- **Coleções da tela do fim e da aba:** como o desenho propôs (só `saga` e `franchise`; continuação em destaque,
  depois os outros na ordem da coleção, sem repetir). Rótulos: "Continua em" para a continuação e "Da coleção"
  para os outros.
- **Aba "A seguir" no desktop** ("Fica para quem constrói"): abaixo de 900 px, três abas (Pessoas, Chat, A
  seguir). A partir de 900 px, duas abas: "Pessoas e chat" (os dois painéis empilhados, como hoje) e "A seguir".
  Na TV o botão de abrir o painel passa a dizer "Pessoas, chat e a seguir"/"Fechar o painel".
- **Tela do fim em tela cheia:** o player hoje entra em tela cheia pela própria raiz (`Player.svelte:331`), então
  a tela do fim mora dentro do player: `Player.svelte` ganha a prop opcional `layer` (snippet desenhado sobre o
  vídeo e os controles), e as teclas do player não agem dentro dela.
- **Sincronia simulada:** os dados de vídeo e o próximo episódio vêm de um módulo novo em `apps/web/src/mocks/`
  (o mesmo que o MSW usa), como o stub já faz com `mocks/room-passwords`; o `sync.ts` escolhe o stub só com
  `MODE === 'mock'`, constante no build.
- **Janela de compartilhar ao chegar:** marcada em memória do módulo (`lib/sala/arrival.ts`) pelo
  `WatchTogether.svelte` antes do `goto`; nada na URL. Recarregar a sala não reabre.

## Antes de começar

Contagens medidas com `npx vitest run <arquivo>` na raiz, em 0df2522: `packages/shared/test/contracts.test.ts`
20, `packages/shared/test/room.test.ts` 3, `apps/api/test/rooms.socket.test.ts` 32,
`apps/api/test/rooms.routes.test.ts` 10, `apps/web/src/lib/sync/room-sync.test.ts` 27,
`apps/web/src/lib/sala/sync-stub.test.ts` 5, `apps/web/src/mocks/handlers.test.ts` 24,
`apps/web/src/mocks/fixtures.test.ts` 3; a suíte inteira (`npx vitest run`): 80 arquivos, 834 passam e 4 são
pulados. As contagens de RED abaixo são previsão; o `Expected:` de GREEN vale para o checkout de quem executa
se a árvore estiver em 0df2522 mais as tarefas anteriores. `npm run check` e a fumaça
(`python apps/web/scripts/fumaca.py`) vêm do projeto e não rodaram na escrita deste plano.

---

### Task 1: Contrato da sala que continua

**Files:**
- Modificar: `packages/shared/src/domain/room.ts` (CRLF), `packages/shared/src/socket/events.ts` (CRLF)
- Modificar (literais que o contrato novo quebra): `packages/shared/test/contracts.test.ts` (LF),
  `packages/shared/test/room.test.ts` (LF), `apps/api/src/rooms/registry.ts` (CRLF),
  `apps/api/test/rooms.socket.test.ts` (CRLF, linha 129), `apps/web/src/lib/sync/room-sync.ts` (CRLF, linha
  60), `apps/web/src/lib/sync/room-sync.test.ts` (CRLF, linhas 75, 97 e 424),
  `apps/web/src/lib/sala/sync-stub.ts` (CRLF, linha 49)

**Interfaces** (em `room.ts`, exportadas pelo `index.ts` que já faz `export *`):

```ts
export const RoomSuggestionSchema = RoomSchema.pick({ playableId: true, titleName: true, episodeLabel: true, posterUrl: true });
export type RoomSuggestion = z.infer<typeof RoomSuggestionSchema>;
export const OpenSuggestionSchema = RoomSuggestionSchema.extend({ nickname: z.string() });
export type OpenSuggestion = z.infer<typeof OpenSuggestionSchema>;
export const ROOM_SUGGESTIONS_MAX = 10;
/** Soma `s` ao fim; o mesmo `playableId` sai do lugar antigo; guarda as 10 últimas. Não muda `list`. */
export function mergeSuggestion<T extends { playableId: number }>(list: readonly T[], s: T): T[];
```

- `ChatMessageSchema` ganha `suggestion: RoomSuggestionSchema.optional()`.
- `RoomStateSchema` ganha `finished: z.boolean()` e
  `upNext: z.object({ playableId: z.number().int().positive(), label: z.string(), at: z.number() }).nullable()`
  (`at` em ms no relógio do servidor).
- `RoomClientEvents`: `'room:switch'` e `'room:suggest'` com `{ playableId: z.number().int().positive() }`;
  `'room:ended'` e `'room:upnext-cancel'` com `z.object({})`.
- `RoomServerEvents`: `'room:switched': z.object({ room: RoomSchema })`; `'room:welcome'` ganha
  `suggestions: z.array(OpenSuggestionSchema).max(ROOM_SUGGESTIONS_MAX)` (obrigatório); `'room:error'` ganha os
  códigos `VIDEO_NOT_FOUND` e `VIDEO_NOT_READY`.
- Registro: `RoomRec` ganha `finished: boolean` (`false`), `upNext` (`null`; o tipo guarda também o `timer`
  que a Tarefa 4 usa) e `suggestions: OpenSuggestion[]` (`[]`); `state()` passa a levar `finished` e `upNext`
  (sem o `timer`); `Welcome` e o retorno de `join()` levam `suggestions`.

- [ ] **Passo 1: testes que falham.** Em `packages/shared/test/contracts.test.ts`, some `ChatMessageSchema` e
  `RoomStateSchema` ao import e acrescente, depois do `it('eventos de socket', ...)`:

```ts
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
```

  Em `packages/shared/test/room.test.ts`, some `mergeSuggestion` ao import e acrescente:

```ts
describe('mergeSuggestion', () => {
  const s = (playableId: number, nickname = 'Ana') => ({ playableId, nickname });

  it('soma ao fim sem mudar a lista recebida', () => {
    const list = [s(1)];
    expect(mergeSuggestion(list, s(2))).toEqual([s(1), s(2)]);
    expect(list).toEqual([s(1)]);
  });

  it('a mesma sugestão não duplica: sai do lugar antigo e vai para o fim com o apelido novo', () => {
    expect(mergeSuggestion([s(1), s(2), s(3)], s(1, 'Bia'))).toEqual([s(2), s(3), s(1, 'Bia')]);
  });

  it('guarda no máximo 10: sai a mais antiga', () => {
    const ten = Array.from({ length: 10 }, (_, i) => s(i + 1));
    expect(mergeSuggestion(ten, s(11)).map((x) => x.playableId)).toEqual([2, 3, 4, 5, 6, 7, 8, 9, 10, 11]);
    expect(mergeSuggestion(ten, s(3))).toHaveLength(10);
  });
});
```

- [ ] **Passo 2: rodar e ver falhar.**
  Run: `npx vitest run packages/shared/test/contracts.test.ts packages/shared/test/room.test.ts`
  Expected: FAIL — previsão: o teste novo do contrato e os 3 de `mergeSuggestion` falham (os eventos e a
  função não existem); os 20 + 3 antigos passam.
- [ ] **Passo 3: implementar o contrato** pelas interfaces acima.
- [ ] **Passo 4: acertar os literais que o contrato novo quebra**, cada um com `finished: false, upNext: null`
  no estado e `suggestions: []` no welcome:
  - `contracts.test.ts:94`, o `state` do `it('eventos de socket')`; e os dois `room:welcome` das linhas 104-105
    ganham `suggestions: []` (o de 21 mensagens continua recusado pelo histórico);
  - `registry.ts`: os campos novos de `RoomRec` no `create()`, `state()` e o retorno de `join()`;
  - `rooms.socket.test.ts:129`: `{ playing: false, position: 0, at: ctx.clock.now(), rate: 1, waitingFor: [], controlsOpen: true, finished: false, upNext: null }`;
  - `room-sync.ts:60`, o `cur` inicial; `room-sync.test.ts:75` (`state()`), `:97` (`welcome()`) e `:424`
    (`enter()`);
  - `sync-stub.ts:49`, o `snapshot()`.
- [ ] **Passo 5: rodar e ver passar.**
  Run: `npx vitest run packages/shared/test/contracts.test.ts packages/shared/test/room.test.ts apps/api/test/rooms.socket.test.ts apps/web/src/lib/sync/room-sync.test.ts apps/web/src/lib/sala/sync-stub.test.ts`
  Expected: PASS, 21 + 6 + 32 + 27 + 5 = 91 testes.
- [ ] **Passo 6:** `npm run check` verde; commit `feat(shared): contrato da sala que continua (troca, sugestão, fim e contagem)`.

---

### Task 2: Dados do vídeo da sala, próximo episódio e rota `next`

**Files:**
- Criar: `apps/api/src/rooms/video.ts`, `apps/api/test/rooms.next.test.ts`,
  `apps/web/src/mocks/room-video.ts`, `apps/web/src/mocks/room-video.test.ts`
- Modificar: `packages/shared/src/domain/entities.ts` (CRLF), `packages/shared/src/api/routes.ts` (CRLF),
  `apps/api/src/rooms/routes.ts` (CRLF), `apps/api/src/rooms/registry.ts` (CRLF),
  `apps/api/test/rooms.helpers.ts` (CRLF), `packages/shared/test/contracts.test.ts` (LF, linha 22),
  `apps/web/src/mocks/handlers.ts` (LF), `apps/web/src/mocks/handlers.test.ts` (LF),
  `docs/features/api-catalogo.md` (CRLF)

**Interfaces:**

```ts
// packages/shared/src/domain/entities.ts
export const NextEpisodeSchema = z.object({ episodeId: id, label: z.string(), name: z.string().nullable(), playableId: id.nullable(), ready: z.boolean() });
export type NextEpisode = z.infer<typeof NextEpisodeSchema>;
// packages/shared/src/api/routes.ts, logo depois de getPlayable (linha 323)
getNextEpisode: { method: 'GET', path: `${V1}/playables/:id/next`, params: idParams, response: z.object({ next: NextEpisodeSchema.nullable() }) },

// apps/api/src/rooms/video.ts
export type RoomVideo = Pick<Room, 'playableId' | 'titleName' | 'episodeLabel' | 'posterUrl'> & { duration: number | null; ready: boolean };
export function episodeLabel(season: number, episode: number): string; // "T2:E1"
export async function loadRoomVideo(db: Db, playableId: number): Promise<RoomVideo | null>;
export async function nextEpisode(db: Db, playableId: number): Promise<NextEpisode | null>;

// apps/api/test/rooms.helpers.ts
export async function seedVideo(db: Db, playableId: number, o?: { duration?: number | null; state?: string; hlsDir?: string | null }): Promise<void>;
export async function addEpisode(db: Db, titleId: number, season: number, episode: number, o?: { video?: boolean }): Promise<{ episodeId: number; playableId: number | null }>;
// RoomsApp ganha seriesId: number

// apps/web/src/mocks/room-video.ts
export function mockRoomVideo(playableId: number): (Pick<Room, 'playableId' | 'titleName' | 'episodeLabel' | 'posterUrl'> & { ready: boolean }) | null;
export function mockNextEpisode(playableId: number): NextEpisode | null;
```

Regras:
- `loadRoomVideo`: a primeira leitura é `db.playable.findUnique` (o teste de erro de banco da Tarefa 3 a
  substitui); `titleName`, `episodeLabel` e `posterUrl` como o `createRoom` monta hoje
  (`rooms/routes.ts:36-47`, cartaz em `${IMAGES_PREFIX}/${posterPath}`); `duration` da fonte `role:
  'original'`; `ready` = existe versão com `state: 'ready'` e `hlsDir` não nulo (a condição de
  `media/service.ts:377`). Playable inexistente: `null`.
- `nextEpisode`: o episódio seguinte do mesmo título na ordem (número da temporada, número do episódio), o
  imediatamente seguinte, nunca pulando. Temporada 0 fica fora, salvo quando o atual é da temporada 0: aí só
  dentro dela. `playableId` é o do primeiro playable do episódio (`null` sem vídeo); `ready` pela mesma
  condição de `loadRoomVideo` (`false` sem playable); `name` do episódio. Filme, playable inexistente ou último
  episódio: `null`.
- `createRoom` passa a usar `loadRoomVideo` (continua sem exigir versão pronta) e chama
  `registry.create(info, password, video.duration)`; `create` ganha o 3º parâmetro
  `duration: number | null = null`, guardado em `RoomRec.duration`, fora de `info`.
- A rota `getNextEpisode` fica no `roomsPlugin`: playable inexistente → 404 `NOT_FOUND` "Vídeo não encontrado";
  senão `{ next: await nextEpisode(...) }`.
- `seedVideo`: fonte `original` (`duration` padrão 100) e a versão `original` com `state` (padrão `'ready'`) e
  `hlsDir` (padrão `'hls/original'`; `null` aceito), ligada à fonte. `addEpisode`: cria a temporada se faltar,
  o episódio e, com `video` (padrão `true`), o playable sem fonte nem versão.
- `mockRoomVideo`: dos `fixtures.playables`, rótulo pela temporada e número do episódio (como o `createRoom`
  do `handlers.ts` faz), `ready` = versão `original` com `state === 'ready'`. `mockNextEpisode`: a mesma regra de
  `nextEpisode` sobre `fixtures.seasons` e `fixtures.episodes`, `ready` = `episode.state === 'ready'`.
  `handlers.ts` ganha `getNextEpisode` no `impl` (o `Record<keyof typeof routes, ...>` da linha 190 exige),
  com 404 "Vídeo não encontrado" para playable inexistente.

- [ ] **Passo 1: testes que falham.** Crie `apps/api/test/rooms.next.test.ts`:

```ts
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { loadRoomVideo, nextEpisode } from '../src/rooms/video.js';
import { addEpisode, makeRoomsApp, seedVideo } from './rooms.helpers.js';

let ctx: Awaited<ReturnType<typeof makeRoomsApp>>;
beforeEach(async () => {
  ctx = await makeRoomsApp();
});
afterEach(() => ctx.app.close());

// a série do makeRoomsApp tem só T1:E3 (ctx.episodePlayable)
describe('nextEpisode', () => {
  it('dentro da temporada: o seguinte pelo número', async () => {
    const e4 = await addEpisode(ctx.db, ctx.seriesId, 1, 4);
    await addEpisode(ctx.db, ctx.seriesId, 1, 6);
    await seedVideo(ctx.db, e4.playableId!);
    expect(await nextEpisode(ctx.db, ctx.episodePlayable)).toEqual({ episodeId: e4.episodeId, label: 'T1:E4', name: null, playableId: e4.playableId, ready: true });
  });

  it('vira a temporada pela ordem numérica (2 antes de 10)', async () => {
    await addEpisode(ctx.db, ctx.seriesId, 10, 1);
    const t2 = await addEpisode(ctx.db, ctx.seriesId, 2, 1);
    expect(await nextEpisode(ctx.db, ctx.episodePlayable)).toMatchObject({ episodeId: t2.episodeId, label: 'T2:E1' });
  });

  it('nunca pula: o seguinte sem vídeo volta sem playable e não pronto', async () => {
    const e4 = await addEpisode(ctx.db, ctx.seriesId, 1, 4, { video: false });
    const e5 = await addEpisode(ctx.db, ctx.seriesId, 1, 5);
    await seedVideo(ctx.db, e5.playableId!);
    expect(await nextEpisode(ctx.db, ctx.episodePlayable)).toEqual({ episodeId: e4.episodeId, label: 'T1:E4', name: null, playableId: null, ready: false });
  });

  it('pronto é a condição do master: versão ready com hlsDir', async () => {
    const e4 = await addEpisode(ctx.db, ctx.seriesId, 1, 4);
    expect((await nextEpisode(ctx.db, ctx.episodePlayable))?.ready).toBe(false); // sem versão
    await seedVideo(ctx.db, e4.playableId!, { state: 'processing' });
    expect((await nextEpisode(ctx.db, ctx.episodePlayable))?.ready).toBe(false);
    await ctx.db.version.updateMany({ where: { playableId: e4.playableId! }, data: { state: 'ready', hlsDir: null } });
    expect((await nextEpisode(ctx.db, ctx.episodePlayable))?.ready).toBe(false);
    await ctx.db.version.updateMany({ where: { playableId: e4.playableId! }, data: { hlsDir: 'hls/original' } });
    expect((await nextEpisode(ctx.db, ctx.episodePlayable))?.ready).toBe(true);
  });

  it('especiais (temporada 0): ficam fora da ordem; dentro deles, segue neles e para no último', async () => {
    const s1 = await addEpisode(ctx.db, ctx.seriesId, 0, 1);
    const s2 = await addEpisode(ctx.db, ctx.seriesId, 0, 2);
    expect(await nextEpisode(ctx.db, ctx.episodePlayable)).toBeNull(); // T1:E3 é o último fora dos especiais
    expect(await nextEpisode(ctx.db, s1.playableId!)).toMatchObject({ episodeId: s2.episodeId, label: 'T0:E2' });
    expect(await nextEpisode(ctx.db, s2.playableId!)).toBeNull(); // não volta para T1:E3
  });

  it('filme, playable inexistente e último episódio: nada', async () => {
    expect(await nextEpisode(ctx.db, ctx.moviePlayable)).toBeNull();
    expect(await nextEpisode(ctx.db, 999_999)).toBeNull();
    expect(await nextEpisode(ctx.db, ctx.episodePlayable)).toBeNull();
  });
});

describe('loadRoomVideo', () => {
  it('filme pronto, episódio sem versão e playable inexistente', async () => {
    await seedVideo(ctx.db, ctx.moviePlayable, { duration: 5400 });
    expect(await loadRoomVideo(ctx.db, ctx.moviePlayable)).toEqual({
      playableId: ctx.moviePlayable, titleName: 'Filme', episodeLabel: null, posterUrl: '/images/p/f.jpg', duration: 5400, ready: true,
    });
    expect(await loadRoomVideo(ctx.db, ctx.episodePlayable)).toEqual({
      playableId: ctx.episodePlayable, titleName: 'Série', episodeLabel: 'T1:E3', posterUrl: null, duration: null, ready: false,
    });
    expect(await loadRoomVideo(ctx.db, 999_999)).toBeNull();
  });
});

describe('GET /api/v1/playables/:id/next', () => {
  it('responde o próximo, nada para filme e 404 para playable inexistente', async () => {
    const e4 = await addEpisode(ctx.db, ctx.seriesId, 1, 4);
    const ok = await ctx.app.inject({ url: `/api/v1/playables/${ctx.episodePlayable}/next` });
    expect(ok.statusCode).toBe(200);
    expect(ok.json()).toEqual({ next: { episodeId: e4.episodeId, label: 'T1:E4', name: null, playableId: e4.playableId, ready: false } });
    expect((await ctx.app.inject({ url: `/api/v1/playables/${ctx.moviePlayable}/next` })).json()).toEqual({ next: null });
    const missing = await ctx.app.inject({ url: '/api/v1/playables/999999/next' });
    expect(missing.statusCode).toBe(404);
    expect(missing.json().error.message).toBe('Vídeo não encontrado');
  });
});
```

  Crie `apps/web/src/mocks/room-video.test.ts` (ids dos dublês: playables 1 a 8 são filmes; 9 a 12 são T1:E1–E4
  de "Noites de Cobre" com estados ready, ready, processing, queued; 13 e 14 são T2:E1–E2, ready e failed; o
  T2:E3 (episódio 7) não tem vídeo; 15 a 17 são "Delegacia 7" T1:E1–E3):

```ts
import { describe, expect, it } from 'vitest';
import { mockNextEpisode, mockRoomVideo } from './room-video';

describe('vídeo da sala no simulado', () => {
  it('dados do vídeo como a API monta', () => {
    expect(mockRoomVideo(13)).toEqual({ playableId: 13, titleName: 'Noites de Cobre (SIMULADO)', episodeLabel: 'T2:E1', posterUrl: '/images/poster-03.jpg', ready: true });
    expect(mockRoomVideo(1)).toEqual({ playableId: 1, titleName: 'Rua das Acácias (SIMULADO)', episodeLabel: null, posterUrl: '/images/poster-01.jpg', ready: true });
    expect(mockRoomVideo(11)?.ready).toBe(false);
    expect(mockRoomVideo(999)).toBeNull();
  });

  it('próximo episódio: pronto, não pronto, sem vídeo, virando a temporada e o último', () => {
    expect(mockNextEpisode(9)).toEqual({ episodeId: 2, label: 'T1:E2', name: 'Episódio 2 (SIMULADO)', playableId: 10, ready: true });
    expect(mockNextEpisode(10)).toMatchObject({ label: 'T1:E3', playableId: 11, ready: false });
    expect(mockNextEpisode(12)).toMatchObject({ label: 'T2:E1', playableId: 13, ready: true });
    expect(mockNextEpisode(14)).toEqual({ episodeId: 7, label: 'T2:E3', name: 'Episódio 3 (SIMULADO)', playableId: null, ready: false });
    expect(mockNextEpisode(17)).toBeNull();
    expect(mockNextEpisode(1)).toBeNull();
  });
});
```

  Em `handlers.test.ts`, acrescente ao `describe('handlers simulados')`:

```ts
  it('getNextEpisode: próximo do simulado e 404 para vídeo inexistente', async () => {
    expect(await ok('getNextEpisode', { params: { id: 12 } })).toMatchObject({ next: { label: 'T2:E1', playableId: 13, ready: true } });
    expect(await ok('getNextEpisode', { params: { id: 1 } })).toEqual({ next: null });
    expect((await call('getNextEpisode', { params: { id: 999 } })).status).toBe(404);
  });
```

  E em `contracts.test.ts:22`, `toHaveLength(51)` passa a `toHaveLength(52)`; se o plano dos episódios já
  estiver na main com a rota dele, é o número de lá mais 1.

- [ ] **Passo 2: rodar e ver falhar.**
  Run: `npx vitest run apps/api/test/rooms.next.test.ts apps/web/src/mocks/room-video.test.ts apps/web/src/mocks/handlers.test.ts packages/shared/test/contracts.test.ts`
  Expected: FAIL — previsão: os dois arquivos novos caem no import; `getNextEpisode` e a contagem de rotas
  falham; o resto de `handlers.test.ts` e `contracts.test.ts` nasce verde.
- [ ] **Passo 3: implementar** pelas interfaces e regras acima (o `createRoom` troca a busca inline por
  `loadRoomVideo`; 404 "Vídeo não encontrado" igual). Em `docs/features/api-catalogo.md`, na tabela "Rotas",
  uma linha: `GET /api/v1/playables/:id/next` — próximo episódio do mesmo título (temporada 0 só dentro dela,
  nunca pula; `ready` como o master), `{ next: null }` para filme ou último episódio.
- [ ] **Passo 4: rodar e ver passar.**
  Run: `npx vitest run apps/api/test/rooms.next.test.ts apps/web/src/mocks/room-video.test.ts apps/web/src/mocks/handlers.test.ts packages/shared/test/contracts.test.ts apps/api/test/rooms.routes.test.ts apps/api/test/rooms.socket.test.ts`
  Expected: PASS, 8 + 2 + 25 + 21 + 10 + 32 = 98 testes (os 10 de `rooms.routes.test.ts` cobrem o
  `createRoom` sem versão pronta).
- [ ] **Passo 5:** `npm run check` verde; commit `feat(api): próximo episódio (GET /api/v1/playables/:id/next) e dados do vídeo da sala num lugar só`.

---

### Task 3: Trocar e sugerir (registro e socket)

**Files:**
- Modificar: `apps/api/src/rooms/registry.ts` (CRLF), `apps/api/src/rooms/socket.ts` (CRLF),
  `apps/api/test/rooms.socket.test.ts` (CRLF)

**Interfaces** (registro; `RoomVideo` importado como tipo de `./video.js`):

```ts
/** INVALID fora da sala, FORBIDDEN sem o controle (canControl); o socket chama antes de ir ao banco. */
controls(memberId: string): true | ActionError;
switchTo(memberId: string, video: RoomVideo): true | ActionError;
suggest(memberId: string, video: RoomVideo): true | ActionError;
```

Regras:
- `switchTo` (só quem controla, de novo conferido depois do banco): troca em `info` só `playableId`,
  `titleName`, `episodeLabel` e `posterUrl` (nunca espalhe o `RoomVideo`); `duration` vai para
  `RoomRec.duration`; `finished = false`, `upNext = null` (com o timer limpo, que a Tarefa 4 arma),
  `suggestions = []`; tira todas as esperas; relógio `{ playing: false, position: 0, at: now, rate: 1 }`; cada
  membro fica `buffering: true` e entra na espera com um timer `WAIT_TIMEOUT_MS` (o mesmo `waitTimedOut`);
  `autoResume = waiting.size > 0`; emite `room:switched { room: view(rec) }`, depois `room:members` e
  `room:state`. Trocar para o mesmo vídeo vale.
- `suggest` (qualquer membro): o limite do chat vale junto (`member.chatAt`, 5 em 10 s; tire o trecho de
  `chat()` que confere e grava a mensagem para uma função privada usada pelos dois); a mensagem tem
  `text: \`sugeriu ${titleName}${episodeLabel ? \`, ${episodeLabel}\` : ''}\`` e `suggestion` com os 4 campos;
  `suggestions = mergeSuggestion(suggestions, { ...suggestion, nickname })`.
- Socket: `on()` aceita handler `void | Promise<void>`; a promessa rejeitada passa pelo mesmo caminho do erro
  síncrono (`app.log.error({ err, event }, 'erro no evento da sala')` e `INTERNAL`). `MESSAGES` ganha
  `VIDEO_NOT_FOUND: 'Vídeo não encontrado'` e `VIDEO_NOT_READY: 'Este vídeo ainda não tem uma versão pronta'`.
  `room:switch`: `rooms.controls()` → falha com o código; `loadRoomVideo` → `null` dá `VIDEO_NOT_FOUND`,
  `ready: false` dá `VIDEO_NOT_READY`; senão `run(rooms.switchTo(...))`. `room:suggest`: fora da sala
  (`rooms.roomOf`) dá `INVALID`; depois o mesmo banco e os mesmos erros; `run(rooms.suggest(...))`.

- [ ] **Passo 1: testes que falham.** Em `rooms.socket.test.ts`: some `vi` ao import do vitest,
  `WAIT_TIMEOUT_MS` ao import de `../src/rooms/registry.js` e `addEpisode, seedVideo` ao de
  `./rooms.helpers.js`. Acrescente no fim do arquivo:

```ts
describe('sala que continua: trocar e sugerir', () => {
  let pronto: number; // T1:E4 da série, pronto, 50 s
  beforeEach(async () => {
    await seedVideo(ctx.db, ctx.moviePlayable, { duration: 100 });
    await seedVideo(ctx.db, ctx.episodePlayable, { duration: 100 });
    pronto = (await addEpisode(ctx.db, ctx.seriesId, 1, 4)).playableId!;
    await seedVideo(ctx.db, pronto, { duration: 50 });
  });

  const create = async (playableId = ctx.moviePlayable, password?: string) =>
    (await ctx.app.inject({
      method: 'POST', url: '/api/v1/rooms', headers: { [ACTOR_HEADER]: encodeActor('Ana') },
      payload: { playableId, name: 'Sessão', ...(password && { password }) },
    })).json() as { id: string; ownerKey: string };

  async function enter(roomId: string, nickname: string, extra: Record<string, string> = {}) {
    const c = await client();
    c.socket.emit('room:join', { roomId, nickname, ...extra });
    const w = await c.take('room:welcome');
    await c.sync();
    return { c, w };
  }

  it('quem controla troca: todos esperam carregar e a sala recomeça do 0:00 junta', async () => {
    const { id } = await create();
    const { c: a } = await enter(id, 'Ana');
    const { c: b } = await enter(id, 'Beto');
    a.socket.emit('room:seek', { position: 40 });
    a.socket.emit('room:play');
    await a.sync();
    await b.sync();
    a.clear();
    b.clear();
    a.socket.emit('room:switch', { playableId: pronto });
    const { room } = await b.take('room:switched');
    expect(room).toEqual({
      id, name: 'Sessão', playableId: pronto, titleName: 'Série', episodeLabel: 'T1:E4', posterUrl: null,
      memberCount: 2, createdAt: expect.any(String), hasPassword: false,
    });
    expect(await b.take('room:state')).toMatchObject({ playing: false, position: 0, finished: false, upNext: null, waitingFor: [a.socket.id, b.socket.id] });
    a.socket.emit('room:ready');
    expect(await b.take('room:state')).toMatchObject({ playing: false, waitingFor: [b.socket.id] });
    b.socket.emit('room:ready');
    expect(await b.take('room:state')).toMatchObject({ playing: true, position: 0, waitingFor: [] });
  });

  it('troca: quem não avisa sai da espera em 15 s e a sala toca', async () => {
    const { id } = await create();
    const { c: a } = await enter(id, 'Ana');
    const { c: b } = await enter(id, 'Beto');
    b.clear();
    a.socket.emit('room:switch', { playableId: pronto });
    await b.take('room:state');
    a.socket.emit('room:ready');
    await b.take('room:state');
    ctx.clock.advance(WAIT_TIMEOUT_MS);
    expect(await b.take('room:state')).toMatchObject({ playing: true, position: 0, waitingFor: [] });
  });

  it('controles travados: só o dono troca; quem sugere não precisa do controle', async () => {
    const { id, ownerKey } = await create();
    const { c: dono } = await enter(id, 'Ana', { ownerKey });
    const { c: beto } = await enter(id, 'Beto');
    dono.socket.emit('room:controls', { open: false });
    await beto.take('room:state');
    beto.socket.emit('room:switch', { playableId: pronto });
    expect((await beto.take('room:error')).code).toBe('FORBIDDEN');
    beto.socket.emit('room:suggest', { playableId: pronto });
    expect((await dono.take('room:chat')).suggestion.playableId).toBe(pronto);
    dono.socket.emit('room:switch', { playableId: pronto });
    expect((await beto.take('room:switched')).room.playableId).toBe(pronto);
  });

  it('vídeo inexistente ou sem versão pronta: troca e sugestão recusadas com a mensagem', async () => {
    const semVersao = (await addEpisode(ctx.db, ctx.seriesId, 1, 5)).playableId!;
    const { id } = await create();
    const { c: a } = await enter(id, 'Ana');
    for (const ev of ['room:switch', 'room:suggest'] as const) {
      a.socket.emit(ev, { playableId: 999_999 });
      expect(await a.take('room:error')).toEqual({ code: 'VIDEO_NOT_FOUND', message: 'Vídeo não encontrado' });
      a.socket.emit(ev, { playableId: semVersao });
      expect(await a.take('room:error')).toEqual({ code: 'VIDEO_NOT_READY', message: 'Este vídeo ainda não tem uma versão pronta' });
    }
    expect(a.seen('room:switched')).toBe(0);
    expect(a.seen('room:chat')).toBe(0);
  });

  it('trocar para o mesmo vídeo recomeça do 0:00', async () => {
    const { id } = await create();
    const { c: a } = await enter(id, 'Ana');
    a.socket.emit('room:seek', { position: 40 });
    await a.take('room:state');
    a.socket.emit('room:switch', { playableId: ctx.moviePlayable });
    expect((await a.take('room:switched')).room.playableId).toBe(ctx.moviePlayable);
    expect(await a.take('room:state')).toMatchObject({ playing: false, position: 0, waitingFor: [a.socket.id] });
  });

  it('troca e sugestão não vão para a Atividade nem levam senha ou chave', async () => {
    const { id, ownerKey } = await create(ctx.moviePlayable, '482915');
    const { c: dono } = await enter(id, 'Ana', { ownerKey });
    const before = await ctx.db.activity.count();
    dono.socket.emit('room:suggest', { playableId: pronto });
    await dono.take('room:chat');
    dono.socket.emit('room:switch', { playableId: pronto });
    const switched = await dono.take('room:switched');
    const state = await dono.take('room:state');
    const late = await enter(id, 'Caio', { password: '482915' });
    expect(await ctx.db.activity.count()).toBe(before);
    expect(late.w.suggestions).toEqual([]); // a troca limpa as sugestões
    for (const body of [switched, state, late.w].map((x) => JSON.stringify(x))) {
      expect(body).not.toContain('482915');
      expect(body).not.toContain(ownerKey);
    }
  });

  it('depois da troca, apagar o vídeo novo fecha a sala; o antigo não', async () => {
    const { id } = await create();
    const { c: a } = await enter(id, 'Ana');
    a.socket.emit('room:switch', { playableId: pronto });
    await a.take('room:switched');
    expect(ctx.app.rooms.closeByPlayable(ctx.moviePlayable)).toBe(0);
    expect(ctx.app.rooms.closeByPlayable(pronto)).toBe(1);
    expect(await a.take('room:closed')).toEqual({ reason: 'video_deleted' });
  });

  it('erro de banco na troca vira INTERNAL e a sala segue', async () => {
    const { id } = await create();
    const { c: a } = await enter(id, 'Ana');
    const spy = vi.spyOn(ctx.db.playable, 'findUnique').mockRejectedValueOnce(new Error('banco fora'));
    a.socket.emit('room:switch', { playableId: pronto });
    expect(await a.take('room:error')).toEqual({ code: 'INTERNAL', message: 'Erro interno' });
    spy.mockRestore();
    a.socket.emit('room:play');
    expect(await a.take('room:state')).toMatchObject({ playing: true });
  });

  it('troca e sugestão de quem não está na sala: INVALID', async () => {
    const c = await client();
    for (const ev of ['room:switch', 'room:suggest'] as const) {
      c.socket.emit(ev, { playableId: pronto });
      expect((await c.take('room:error')).code).toBe('INVALID');
    }
  });

  it('sugestão vira cartão no chat para todos e entra na lista de quem chega', async () => {
    const { id } = await create();
    const { c: a } = await enter(id, 'Ana');
    const { c: b } = await enter(id, 'Beto');
    a.clear();
    b.socket.emit('room:suggest', { playableId: pronto });
    expect(await a.take('room:chat')).toMatchObject({
      memberId: b.socket.id, nickname: 'Beto', text: 'sugeriu Série, T1:E4',
      suggestion: { playableId: pronto, titleName: 'Série', episodeLabel: 'T1:E4', posterUrl: null },
    });
    expect(a.seen('room:switched')).toBe(0);
    const late = await enter(id, 'Caio');
    expect(late.w.suggestions).toEqual([{ playableId: pronto, titleName: 'Série', episodeLabel: 'T1:E4', posterUrl: null, nickname: 'Beto' }]);
    expect(late.w.history.at(-1).suggestion.playableId).toBe(pronto);
  });

  it('sugestão divide o limite do chat: 4 mensagens e 2 sugestões dão um RATE_LIMIT', async () => {
    const { id } = await create();
    const { c: a } = await enter(id, 'Ana');
    a.clear();
    for (let i = 0; i < 4; i++) a.socket.emit('room:chat', { text: `m${i}` });
    a.socket.emit('room:suggest', { playableId: pronto });
    a.socket.emit('room:suggest', { playableId: ctx.moviePlayable });
    expect((await a.take('room:error')).code).toBe('RATE_LIMIT');
    for (let i = 0; i < 5; i++) await a.take('room:chat');
  });

  it('a mesma sugestão não duplica; no máximo 10 abertas, sai a mais antiga', async () => {
    const ids: number[] = [];
    for (let n = 5; n <= 15; n++) {
      const pid = (await addEpisode(ctx.db, ctx.seriesId, 1, n)).playableId!;
      await seedVideo(ctx.db, pid);
      ids.push(pid);
    }
    const { id } = await create();
    const { c: a } = await enter(id, 'Ana');
    for (const [i, pid] of ids.entries()) {
      if (i > 0 && i % 5 === 0) ctx.clock.advance(10_000); // janela do limite do chat
      a.socket.emit('room:suggest', { playableId: pid });
      await a.take('room:chat');
    }
    ctx.clock.advance(10_000);
    a.socket.emit('room:suggest', { playableId: ids[5] }); // repetida: vai para o fim, sem duplicar
    await a.take('room:chat');
    const late = await enter(id, 'Caio');
    expect(late.w.suggestions.map((s: { playableId: number }) => s.playableId)).toEqual([...ids.slice(1, 5), ...ids.slice(6), ids[5]]);
  });

  it('sugestão de vídeo apagado: Começar falha e a sala segue', async () => {
    const { id } = await create();
    const { c: a } = await enter(id, 'Ana');
    const { c: b } = await enter(id, 'Beto');
    b.socket.emit('room:suggest', { playableId: pronto });
    await a.take('room:chat');
    await ctx.db.playable.delete({ where: { id: pronto } });
    a.socket.emit('room:switch', { playableId: pronto });
    expect(await a.take('room:error')).toEqual({ code: 'VIDEO_NOT_FOUND', message: 'Vídeo não encontrado' });
    await b.take('room:chat'); // o cartão da sugestão
    a.socket.emit('room:chat', { text: 'ainda aqui' });
    expect((await b.take('room:chat')).text).toBe('ainda aqui');
  });
});
```

- [ ] **Passo 2: rodar e ver falhar.**
  Run: `npx vitest run apps/api/test/rooms.socket.test.ts`
  Expected: FAIL — previsão: os 13 novos falham (sem handler, o evento não tem resposta e o `take` estoura os
  3 s; o de quem não está na sala também, porque hoje nada responde); os 32 antigos passam.
- [ ] **Passo 3: implementar** pelas interfaces e regras acima.
- [ ] **Passo 4: rodar e ver passar.**
  Run: `npx vitest run apps/api/test/rooms.socket.test.ts apps/api/test/rooms.routes.test.ts apps/api/test/rooms.next.test.ts`
  Expected: PASS, 45 + 10 + 8 = 63 testes.
- [ ] **Passo 5:** `npm run check` verde; commit `feat(api): trocar o vídeo da sala e sugerir, com espera coletiva e cartão no chat`.

---

### Task 4: Fim do vídeo e contagem do próximo episódio (registro e socket)

**Files:**
- Modificar: `apps/api/src/rooms/registry.ts` (CRLF), `apps/api/src/rooms/socket.ts` (CRLF),
  `apps/api/test/rooms.socket.test.ts` (CRLF)

**Interfaces:**

```ts
export const UPNEXT_MS = 10_000;
export const ENDED_SLACK_S = 10;
/** Primeiro aviso aceito marca o fim; `forPlayableId` é o vídeo que o socket leu antes do banco. */
ended(memberId: string, forPlayableId: number, upNext: { label: string; video: RoomVideo } | null): true | ActionError;
cancelUpNext(memberId: string): true | ActionError;
```

Regras:
- `ended` (qualquer membro): ignora em silêncio (devolve `true`, sem emitir) se a sala já está no fim, se o
  vídeo da sala não é mais `forPlayableId`, ou se `duration` existe e `roomPosition(clock, now) < duration -
  ENDED_SLACK_S` (a 89,999 s de 100 s recusa; a 90 s aceita — conta feita com a fórmula de `roomPosition`).
  Ao aceitar: `finished = true`, `autoResume = false`, tira as esperas, relógio
  `{ playing: false, position: duration ?? posição, at: now, rate: 1 }`; com `upNext`, arma um timer de
  `UPNEXT_MS` e guarda `{ playableId, label, at: now + UPNEXT_MS, timer }`; emite `room:state`. Ao estourar, o
  timer troca a sala para o vídeo guardado sem conferir controle (a mesma troca da Tarefa 3, numa função
  privada que `switchTo` também usa), só se a sala existe e o `upNext` ainda é o mesmo.
- `cancelUpNext`: só quem controla (`FORBIDDEN`); limpa timer e `upNext`, mantém `finished`, emite estado.
- `play` com a sala no fim: depois de conferir o controle, não muda nada e não emite. `seek`: desfaz `finished`
  e a contagem. `pause`, `buffering`, `ready`, `chat`, `setControls`: não mexem no fim.
- O timer da contagem é limpo em `close`, `dispose`, na troca e em `closeByPlayable`, que também desarma a
  contagem cujo `playableId` foi apagado (emite estado; a sala fica no fim).
- Socket `room:ended`: fora da sala → `INVALID`; lê o vídeo atual da sala, `nextEpisode`, e
  `loadRoomVideo(next.playableId)` só se `next?.ready`; chama `rooms.ended(...)` com `{ label, video }` ou
  `null`. `room:upnext-cancel`: `run(rooms.cancelUpNext(socket.id))`.

- [ ] **Passo 1: testes que falham.** Some `UPNEXT_MS` ao import de `../src/rooms/registry.js` e importe
  `loadRoomVideo` de `../src/rooms/video.js`. Acrescente no fim do arquivo:

```ts
describe('sala que continua: fim e contagem', () => {
  let pronto: number; // T1:E4, o seguinte do episódio da sala
  beforeEach(async () => {
    await seedVideo(ctx.db, ctx.moviePlayable, { duration: 100 });
    await seedVideo(ctx.db, ctx.episodePlayable, { duration: 100 });
    pronto = (await addEpisode(ctx.db, ctx.seriesId, 1, 4)).playableId!;
    await seedVideo(ctx.db, pronto, { duration: 50 });
  });

  const create = async (playableId = ctx.episodePlayable) =>
    (await ctx.app.inject({
      method: 'POST', url: '/api/v1/rooms', headers: { [ACTOR_HEADER]: encodeActor('Ana') },
      payload: { playableId, name: 'Sessão' },
    })).json() as { id: string; ownerKey: string };

  async function enter(roomId: string, nickname: string, extra: Record<string, string> = {}) {
    const c = await client();
    c.socket.emit('room:join', { roomId, nickname, ...extra });
    const w = await c.take('room:welcome');
    await c.sync();
    return { c, w };
  }

  /** Sala tocando há `ms`, com a (dono) e b; os logs dos dois ficam limpos. */
  async function playing(ms: number, playableId = ctx.episodePlayable) {
    const { id, ownerKey } = await create(playableId);
    const { c: a } = await enter(id, 'Ana', { ownerKey });
    const { c: b } = await enter(id, 'Beto');
    a.socket.emit('room:play');
    await b.take('room:state');
    ctx.clock.advance(ms);
    await a.sync();
    a.clear();
    b.clear();
    return { id, ownerKey, a, b };
  }

  it('fim aceito só a até 10 s da duração; o relógio para no fim e arma a contagem do próximo pronto', async () => {
    const { a, b } = await playing(89_999);
    expect(ctx.app.rooms.ended(a.socket.id!, ctx.episodePlayable, null)).toBe(true); // 89,999 s de 100: recusado
    await b.sync();
    expect(b.seen('room:state')).toBe(0);
    ctx.clock.advance(1);
    a.socket.emit('room:ended');
    expect(await b.take('room:state')).toMatchObject({
      playing: false, position: 100, finished: true, upNext: { playableId: pronto, label: 'T1:E4', at: ctx.clock.now() + UPNEXT_MS },
    });
    expect(ctx.clock.pendingCount()).toBe(1);
    ctx.clock.advance(UPNEXT_MS);
    expect((await b.take('room:switched')).room).toMatchObject({ playableId: pronto, episodeLabel: 'T1:E4' });
    expect(await b.take('room:state')).toMatchObject({ playing: false, position: 0, finished: false, upNext: null });
  });

  it('sem duração conhecida, aceita em qualquer posição; filme não arma contagem', async () => {
    await ctx.db.source.updateMany({ where: { playableId: ctx.moviePlayable }, data: { duration: null } });
    const { id } = await create(ctx.moviePlayable);
    const { c: a } = await enter(id, 'Ana');
    a.clear();
    a.socket.emit('room:ended');
    expect(await a.take('room:state')).toMatchObject({ playing: false, position: 0, finished: true, upNext: null });
    expect(ctx.clock.pendingCount()).toBe(0);
  });

  it('próximo episódio sem versão pronta: fim sem contagem', async () => {
    await addEpisode(ctx.db, ctx.seriesId, 1, 5); // T1:E5 sem versão
    const { a, b } = await playing(45_000, pronto);
    b.socket.emit('room:ended');
    expect(await a.take('room:state')).toMatchObject({ finished: true, position: 50, upNext: null });
    expect(ctx.clock.pendingCount()).toBe(0);
  });

  it('dois avisos de fim: um fim só, uma contagem só', async () => {
    const { a, b } = await playing(95_000);
    const video = (await loadRoomVideo(ctx.db, pronto))!;
    ctx.app.rooms.ended(a.socket.id!, ctx.episodePlayable, { label: 'T1:E4', video });
    ctx.app.rooms.ended(b.socket.id!, ctx.episodePlayable, { label: 'T1:E4', video });
    await b.sync();
    expect(b.seen('room:state')).toBe(1);
    expect(ctx.clock.pendingCount()).toBe(1);
  });

  it('aviso de fim de um vídeo que já foi trocado é ignorado', async () => {
    const { a, b } = await playing(95_000);
    a.socket.emit('room:switch', { playableId: pronto });
    await b.take('room:switched');
    await b.take('room:state');
    ctx.app.rooms.ended(b.socket.id!, ctx.episodePlayable, null);
    await b.sync();
    expect(b.seen('room:state')).toBe(0);
  });

  it('cancelar a contagem: só quem controla; o fim continua; quem não controla avisa o fim', async () => {
    const { id, ownerKey } = await create();
    const { c: dono } = await enter(id, 'Ana', { ownerKey });
    const { c: beto } = await enter(id, 'Beto');
    dono.socket.emit('room:controls', { open: false });
    dono.socket.emit('room:play');
    await beto.take('room:state');
    await beto.take('room:state');
    await dono.sync();
    dono.clear();
    beto.clear();
    ctx.clock.advance(95_000);
    beto.socket.emit('room:ended');
    expect(await dono.take('room:state')).toMatchObject({ finished: true, upNext: { playableId: pronto } });
    beto.socket.emit('room:upnext-cancel');
    expect((await beto.take('room:error')).code).toBe('FORBIDDEN');
    dono.socket.emit('room:upnext-cancel');
    expect(await beto.take('room:state')).toMatchObject({ finished: true, upNext: null });
    expect(ctx.clock.pendingCount()).toBe(0);
  });

  it('room:play no fim não muda nada; room:seek desfaz o fim e a contagem', async () => {
    const { a, b } = await playing(95_000);
    a.socket.emit('room:ended');
    await b.take('room:state');
    a.socket.emit('room:play');
    await a.sync();
    await b.sync();
    expect(b.seen('room:state')).toBe(0);
    a.socket.emit('room:seek', { position: 80 });
    expect(await b.take('room:state')).toMatchObject({ playing: false, position: 80, finished: false, upNext: null });
    expect(ctx.clock.pendingCount()).toBe(0);
  });

  it('pausa, espera, ready e chat não mexem no fim nem na contagem', async () => {
    const { a, b } = await playing(95_000);
    a.socket.emit('room:ended');
    await b.take('room:state');
    a.socket.emit('room:pause');
    expect(await b.take('room:state')).toMatchObject({ finished: true, upNext: { playableId: pronto } });
    b.socket.emit('room:buffering');
    b.socket.emit('room:ready');
    a.socket.emit('room:chat', { text: 'acabou' });
    await b.take('room:chat');
    await b.sync();
    expect(b.seen('room:state')).toBe(0);
    expect(ctx.clock.pendingCount()).toBe(1);
  });

  it('trocar durante a contagem desarma a contagem', async () => {
    const { a, b } = await playing(95_000);
    a.socket.emit('room:ended');
    await b.take('room:state');
    a.socket.emit('room:switch', { playableId: ctx.moviePlayable });
    await b.take('room:switched');
    expect(await b.take('room:state')).toMatchObject({ finished: false, upNext: null });
    expect(ctx.clock.pendingCount()).toBe(2); // só as duas esperas da troca
    ctx.clock.advance(UPNEXT_MS);
    await b.sync();
    expect(b.seen('room:switched')).toBe(0);
  });

  it('a sala fecha no meio da contagem, ou o vídeo da contagem é apagado: o timer some', async () => {
    const armar = async () => {
      const sala = await playing(95_000);
      sala.a.socket.emit('room:ended');
      await sala.b.take('room:state');
      expect(ctx.clock.pendingCount()).toBe(1);
      return sala;
    };
    const encerrada = await armar();
    await ctx.app.inject({ method: 'DELETE', url: `/api/v1/rooms/${encerrada.id}`, headers: { [ACTOR_HEADER]: encodeActor('Ana') }, payload: { ownerKey: encerrada.ownerKey } });
    expect(ctx.app.rooms.get(encerrada.id)).toBeUndefined();
    expect(ctx.clock.pendingCount()).toBe(0);
    await armar();
    expect(ctx.app.rooms.closeByPlayable(ctx.episodePlayable)).toBe(1);
    expect(ctx.clock.pendingCount()).toBe(0);
    const alvo = await armar();
    expect(ctx.app.rooms.closeByPlayable(pronto)).toBe(0); // a sala fica, no fim, sem contagem
    expect(await alvo.b.take('room:state')).toMatchObject({ finished: true, upNext: null });
    expect(ctx.clock.pendingCount()).toBe(0);
    await armar();
    ctx.app.rooms.dispose();
    expect(ctx.clock.pendingCount()).toBe(0);
  });

  it('quem entra na tela do fim recebe o fim, a mesma contagem e as sugestões', async () => {
    const { id, a, b } = await playing(95_000);
    b.socket.emit('room:suggest', { playableId: ctx.moviePlayable });
    await a.take('room:chat');
    a.socket.emit('room:ended');
    const { upNext } = await b.take('room:state');
    const late = await enter(id, 'Caio');
    expect(late.w.state).toMatchObject({ finished: true, upNext });
    expect(late.w.suggestions.map((s: { playableId: number }) => s.playableId)).toEqual([ctx.moviePlayable]);
  });

  it('fim e cancelar de quem não está na sala: INVALID', async () => {
    const c = await client();
    for (const ev of ['room:ended', 'room:upnext-cancel'] as const) {
      c.socket.emit(ev, {});
      expect((await c.take('room:error')).code).toBe('INVALID');
    }
  });
});
```

- [ ] **Passo 2: rodar e ver falhar.**
  Run: `npx vitest run apps/api/test/rooms.socket.test.ts`
  Expected: FAIL — previsão: os 12 novos falham (`ended` e `UPNEXT_MS` não existem; eventos sem handler); os 45
  anteriores passam.
- [ ] **Passo 3: implementar** pelas interfaces e regras acima.
- [ ] **Passo 4: rodar e ver passar.**
  Run: `npx vitest run apps/api/test/rooms.socket.test.ts apps/api/test/rooms.routes.test.ts apps/api/test/rooms.next.test.ts`
  Expected: PASS, 57 + 10 + 8 = 75 testes.
- [ ] **Passo 5:** `npm run check` verde; commit `feat(api): fim do vídeo conferido pela duração e contagem de 10 s para o próximo episódio`.

---

### Task 5: Sincronia da web: fim sem eco, troca, sugestão (e a versão simulada)

**Files:**
- Modificar: `apps/web/src/lib/player/adapter.ts` (CRLF), `apps/web/src/lib/sync/room-sync.ts` (CRLF),
  `apps/web/src/lib/sync/room-sync.test.ts` (CRLF), `apps/web/src/lib/sala/sync-stub.ts` (CRLF),
  `apps/web/src/lib/sala/sync-stub.test.ts` (CRLF)
- Consome: `mergeSuggestion`, `OpenSuggestion`, `Room` (Tarefa 1); `mockRoomVideo`, `mockNextEpisode`
  (Tarefa 2); `fixtures.rooms` de `apps/web/src/mocks/fixtures.ts`

**Interfaces:**

```ts
// PlayerAdapter (room-sync.ts)
isEnded(): boolean;
on(event: 'play' | 'pause' | 'seeked' | 'waiting' | 'playing' | 'ended' | 'canplay', cb: () => void): () => void;
// RoomSync ganha
room: Readable<Room | null>;
suggestions: Readable<OpenSuggestion[]>;
switchTo(playableId: number): void;   // sem o controle: FORBIDDEN local, nada sai
suggest(playableId: number): void;    // qualquer membro
cancelUpNext(): void;                 // sem o controle: FORBIDDEN local, nada sai
```

Regras da sincronia real:
- `pause` com `player.isEnded()`: não vai ao servidor (nem `refuse()`). `ended`: manda `room:ended` se não está
  trocando e a sala não está no fim; repetido não sai de novo.
- Com a sala no fim: `play` do player só chama `apply()` (sem `room:play`, sem FORBIDDEN); `seeked` com
  `getTime() < 0.5` (o recomeço do navegador) só chama `apply()`; `seeked` para outra posição segue a regra de
  hoje (quem controla manda `room:seek`, que desfaz o fim no servidor).
- `room:switched`: grava a sala, zera as sugestões, limpa erro `VIDEO_NOT_FOUND`/`VIDEO_NOT_READY`,
  `stalled = false`, `pendingSeek = null`. Vídeo novo: entra em "trocando" (ignora `play`, `pause`, `seeked`,
  `waiting` e `ended` do player; `apply()` não mexe no player enquanto a sala está parada) até o `canplay` com
  `getTime() < 0.5`, que manda `room:ready` uma vez; estado com `playing: true` também sai de "trocando". Mesmo
  vídeo: `room:ready` na hora, sem entrar em "trocando".
- `room:welcome` grava `room` e `suggestions`; `room:chat` com `suggestion` soma por `mergeSuggestion` com o
  apelido da mensagem.
- `adapter.ts`: `isEnded: () => video.ended`; o mapa de eventos ganha `ended` e `canplay`.

Regras da versão simulada (`sync-stub.ts`): os tipos vêm de `../sync/room-sync` (`import type`, re-exportando
`PlayerAdapter` para o teste); `room` nasce da sala de `fixtures.rooms` com o `roomId` (ou `null`).
`switchTo`/`suggest` usam `mockRoomVideo` (`null` → erro `VIDEO_NOT_FOUND`, `ready: false` →
`VIDEO_NOT_READY`, com as mensagens do servidor); a troca grava a sala com os 4 campos novos, zera sugestões,
pausa e fica "trocando" até o `canplay`, que dá `play()`. O fim (evento `ended` do player ou `/fim`) marca
`finished`, e com `mockNextEpisode` pronto arma `upNext` com `at = Date.now() + 10_000` e um `setTimeout`
que troca; `cancelUpNext` e `seek` desarmam (o `seek` desfaz o fim). Roteiro novo no chat: `/sugestao
<playableId> [apelido]` (sugestão de outra pessoa, apelido padrão "Bia"), `/fim`, e `/convidado` (alterna você
entre dono e convidado com os controles travados, para ver "Sugerir" no lugar de "Começar").

- [ ] **Passo 1: testes que falham.** Em `room-sync.test.ts`, o `fakePlayer()` ganha `ended: false` e
  `isEnded: () => p.ended`. Acrescente no fim:

```ts
describe('sala que continua', () => {
  const owned: Member[] = [
    { id: 'other', nickname: 'Bia', buffering: false, owner: true },
    { id: 'me', nickname: 'Ana', buffering: false, owner: false },
  ];
  const sug = { playableId: 7, titleName: 'Duna', episodeLabel: null, posterUrl: null };
  const enter = (list: Member[], st: Partial<RoomState>, suggestions: unknown[] = []) =>
    socket.fromServer('room:welcome', { room, members: list, history: [], suggestions, state: state({ at: serverNow(), ...st }) });

  it('a pausa do fim não vira room:pause, nem com os controles travados; o fim manda room:ended uma vez', async () => {
    const sync = await start(true, 99.9);
    enter(owned, { playing: true, position: 99.9, controlsOpen: false });
    player.ended = true;
    player.paused = true;
    player.fire('pause');
    player.fire('ended');
    expect(sentEvents(socket, 'room:pause')).toHaveLength(0);
    expect(get(sync.error)).toBeNull();
    expect(sentEvents(socket, 'room:ended')).toEqual([['room:ended', {}]]);
    socket.fromServer('room:state', state({ at: serverNow(), position: 100, finished: true, controlsOpen: false }));
    player.fire('ended');
    expect(sentEvents(socket, 'room:ended')).toHaveLength(1);
    sync.destroy();
  });

  it('com a sala no fim, o recomeço do navegador não vira room:play nem room:seek, e ninguém vê FORBIDDEN', async () => {
    const sync = await start(false, 100);
    enter(owned, { position: 100, finished: true, controlsOpen: false });
    // play num vídeo terminado: o navegador volta ao 0:00 e toca
    player.ended = false;
    player.time = 0;
    player.fire('seeked');
    player.paused = false;
    player.fire('play');
    expect(sentEvents(socket, 'room:play')).toHaveLength(0);
    expect(sentEvents(socket, 'room:seek')).toHaveLength(0);
    expect(get(sync.error)).toBeNull();
    expect(player.paused).toBe(true);
    expect(player.time).toBe(100);
    sync.destroy();
  });

  it('quem controla recua a barra no fim: room:seek normal', async () => {
    const sync = await start(false, 100);
    enter(members, { position: 100, finished: true });
    player.time = 80;
    player.fire('seeked');
    expect(sentEvents(socket, 'room:seek')).toEqual([['room:seek', { position: 80 }]]);
    sync.destroy();
  });

  it('troca: room:switched atualiza a sala, zera as sugestões e avisa room:ready no canplay do vídeo novo', async () => {
    const sync = await start(true, 40);
    enter(members, { playing: true, position: 40 }, [{ ...sug, nickname: 'Bia' }]);
    expect(get(sync.room)?.playableId).toBe(1);
    expect(get(sync.suggestions)).toHaveLength(1);
    socket.fromServer('room:error', { code: 'VIDEO_NOT_FOUND', message: 'Vídeo não encontrado' });
    socket.fromServer('room:switched', { room: { ...room, playableId: 2, titleName: 'Duna' } });
    expect(get(sync.room)).toMatchObject({ playableId: 2, titleName: 'Duna' });
    expect(get(sync.suggestions)).toEqual([]);
    expect(get(sync.error)).toBeNull();
    // a troca de fonte dispara eventos do player antes do estado novo chegar: nenhum vai ao servidor
    player.paused = true;
    player.fire('pause');
    player.fire('waiting');
    player.time = 0;
    player.fire('seeked');
    player.fire('ended');
    socket.fromServer('room:state', state({ at: serverNow(), position: 0, waitingFor: ['other', 'me'] }));
    for (const evt of ['room:pause', 'room:buffering', 'room:seek', 'room:ended', 'room:ready']) expect(sentEvents(socket, evt)).toHaveLength(0);
    player.fire('canplay');
    player.fire('canplay');
    expect(sentEvents(socket, 'room:ready')).toHaveLength(1);
    socket.fromServer('room:state', state({ at: serverNow(), playing: true, position: 0 }));
    expect(player.paused).toBe(false);
    sync.destroy();
  });

  it('troca para o mesmo vídeo: room:ready na hora, sem esperar canplay', async () => {
    const sync = await start(false, 100);
    enter(members, { position: 100, finished: true });
    socket.fromServer('room:switched', { room });
    expect(sentEvents(socket, 'room:ready')).toHaveLength(1);
    sync.destroy();
  });

  it('sugestão: o cartão do chat entra na lista aberta sem repetir', async () => {
    const sync = await start();
    enter(members, {});
    socket.fromServer('room:chat', { ...msg(3), text: 'sugeriu Duna', suggestion: sug });
    socket.fromServer('room:chat', { ...msg(4), nickname: 'Caio', text: 'sugeriu Duna', suggestion: sug });
    expect(get(sync.suggestions)).toEqual([{ ...sug, nickname: 'Caio' }]);
    expect(get(sync.chat)).toHaveLength(2);
    sync.destroy();
  });

  it('switchTo e cancelUpNext pedem o controle; suggest não', async () => {
    const sync = await start();
    enter(owned, { controlsOpen: false });
    sync.switchTo(5);
    sync.cancelUpNext();
    expect(sentEvents(socket, 'room:switch')).toHaveLength(0);
    expect(sentEvents(socket, 'room:upnext-cancel')).toHaveLength(0);
    expect(get(sync.error)?.code).toBe('FORBIDDEN');
    sync.suggest(5);
    expect(sentEvents(socket, 'room:suggest')).toEqual([['room:suggest', { playableId: 5 }]]);
    socket.fromServer('room:state', state({ at: serverNow(), controlsOpen: true }));
    sync.switchTo(5);
    sync.cancelUpNext();
    expect(sentEvents(socket, 'room:switch')).toEqual([['room:switch', { playableId: 5 }]]);
    expect(sentEvents(socket, 'room:upnext-cancel')).toEqual([['room:upnext-cancel', {}]]);
    sync.destroy();
  });
});
```

  Em `sync-stub.test.ts`, o `fakePlayer()` ganha `isEnded: () => false`, um `fire(e)` exposto (o `emit` de
  hoje) e passa a contar o tempo pelo `seek` (`time`, devolvido em `getTime`); some `afterEach, vi` ao import e
  acrescente:

```ts
describe('sala que continua no simulado', () => {
  afterEach(() => vi.useRealTimers());

  it('troca: a sala muda de vídeo, as sugestões zeram e o player toca quando o vídeo novo carrega', () => {
    const { player, fire } = fakePlayer();
    const sync = createRoomSync({ socket, roomId: 'sala-serie', nickname: 'Ana', player });
    expect(get(sync.room)?.playableId).toBe(10);
    sync.suggest(13);
    expect(get(sync.chat).at(-1)).toMatchObject({ nickname: 'Ana', suggestion: { playableId: 13, episodeLabel: 'T2:E1' } });
    expect(get(sync.suggestions)).toHaveLength(1);
    sync.switchTo(9999);
    expect(get(sync.error)).toEqual({ code: 'VIDEO_NOT_FOUND', message: 'Vídeo não encontrado' });
    sync.switchTo(11);
    expect(get(sync.error)?.code).toBe('VIDEO_NOT_READY');
    sync.switchTo(13);
    expect(get(sync.room)).toMatchObject({ playableId: 13, titleName: 'Noites de Cobre (SIMULADO)', episodeLabel: 'T2:E1' });
    expect(get(sync.suggestions)).toEqual([]);
    fire('canplay');
    expect(player.isPaused()).toBe(false);
  });

  it('fim: com o próximo pronto conta 10 s e troca sozinho; sem ele, só o fim', () => {
    vi.useFakeTimers();
    const { player, fire } = fakePlayer();
    const sync = createRoomSync({ socket, roomId: 'sala-serie', nickname: 'Ana', player });
    sync.switchTo(9);
    fire('canplay');
    fire('ended');
    expect(get(sync.state)).toMatchObject({ finished: true, upNext: { playableId: 10, label: 'T1:E2', at: Date.now() + 10_000 } });
    vi.advanceTimersByTime(10_000);
    expect(get(sync.room)?.playableId).toBe(10);
    expect(get(sync.state)).toMatchObject({ finished: false, upNext: null });
    sync.sendChat('/fim'); // T1:E3 está processando: sem contagem
    expect(get(sync.state)).toMatchObject({ finished: true, upNext: null });
  });

  it('cancelar desarma a contagem e mantém o fim; recuar a barra desfaz o fim', () => {
    vi.useFakeTimers();
    const { player } = fakePlayer();
    const sync = createRoomSync({ socket, roomId: 'sala-serie', nickname: 'Ana', player });
    sync.switchTo(9);
    sync.sendChat('/fim');
    sync.cancelUpNext();
    expect(get(sync.state)).toMatchObject({ finished: true, upNext: null });
    vi.advanceTimersByTime(10_000);
    expect(get(sync.room)?.playableId).toBe(9);
    sync.seek(30);
    expect(get(sync.state).finished).toBe(false);
  });

  it('/sugestao e /convidado simulam outra pessoa sugerindo e você sem o controle', () => {
    const { player } = fakePlayer();
    const sync = createRoomSync({ socket, roomId: 'sala-serie', nickname: 'Ana', player });
    sync.sendChat('/sugestao 2 Caio');
    expect(get(sync.suggestions)).toEqual([{ playableId: 2, titleName: 'Nave Mãe (SIMULADO)', episodeLabel: null, posterUrl: '/images/poster-02.jpg', nickname: 'Caio' }]);
    sync.sendChat('/convidado');
    expect(get(sync.me)?.owner).toBe(false);
    expect(get(sync.state).controlsOpen).toBe(false);
  });
});
```

- [ ] **Passo 2: rodar e ver falhar.**
  Run: `npx vitest run apps/web/src/lib/sync/room-sync.test.ts apps/web/src/lib/sala/sync-stub.test.ts`
  Expected: FAIL — previsão: dos 7 novos da sincronia real, `quem controla recua a barra no fim` nasce verde
  (é a regra de hoje, guarda contra uma regra larga demais) e os outros 6 falham; os 4 novos do simulado
  falham; os 27 + 5 antigos passam.
- [ ] **Passo 3: implementar** pelas interfaces e regras acima. O `me` do simulado precisa refletir o
  `/convidado` (hoje é um `writable(self)` fixo).
- [ ] **Passo 4: rodar e ver passar.**
  Run: `npx vitest run apps/web/src/lib/sync/room-sync.test.ts apps/web/src/lib/sala/sync-stub.test.ts apps/web/src/mocks/room-video.test.ts`
  Expected: PASS, 34 + 9 + 2 = 45 testes.
- [ ] **Passo 5:** `npm run check` verde; commit `feat(web): sincronia da sala com fim sem eco, troca de vídeo e sugestões`.

---

### Task 6: Página da sala troca o vídeo sem desmontar o player, e o cartão de sugestão

**Files:**
- Modificar: `apps/web/src/routes/sala/[id]/+page.svelte` (CRLF), `apps/web/src/lib/sala/Chat.svelte` (CRLF)
- Consome: `RoomSync.room`, `suggestions`, `switchTo`, `suggest` (Tarefa 5)

Regras:
- A página assina `sync.room` e `sync.suggestions` junto das outras stores. Quando `sync.room` chega com
  `playableId` diferente do da página: atualiza `room` (nome do título, rótulo e cartaz no cabeçalho) e busca
  `getPlayable` do vídeo novo; o `detail` novo troca `source` e o `Player` recarrega pela mudança de `src`
  (`Player.svelte:217-225`), sem desmontar (o `{#if source}` continua verdadeiro: a troca só chega com versão
  pronta). Respostas fora de ordem são descartadas (o mesmo contador `seq` de `load`). Falha: faixa "Não foi
  possível abrir o vídeo novo da sala." com "Tentar de novo".
- `Chat.svelte` ganha `canStart?: boolean` e `onstart?: (playableId: number) => void`. Mensagem com
  `suggestion`: cartão com o cartaz pequeno (ou o ícone sem imagem do sistema visual), "<apelido> sugeriu",
  nome do título e rótulo do episódio, e o botão "Começar" só com `canStart`. Sem `suggestion`, a mensagem de
  hoje.
- A página passa `canStart={!locked}` e `onstart={(id) => sync?.switchTo(id)}`.

- [ ] **Passo 1: implementar** pelas regras acima.
- [ ] **Passo 2: conferir no modo simulado.** Suba o modo simulado (configuração `web-mock`, porta
  5174), abra `/sala/sala-serie` e, no chat: `/sugestao 2 Caio` (o cartão aparece com "Começar"); "Começar"
  troca para "Nave Mãe (SIMULADO)" no cabeçalho e o vídeo recarrega no mesmo player, sem piscar a página;
  `/convidado` e um `/sugestao 13` novo: o cartão sai sem "Começar". Capturas a 1280 e a 390 px com o cartão
  no chat. Console sem erro.
- [ ] **Passo 3:** `npm run check` verde; commit `feat(web): sala troca o vídeo sem sair do player e mostra a sugestão como cartão no chat`.

---

### Task 7: Aba "A seguir": próximo episódio, sugestões, coleção, parecidos e busca

**Files:**
- Criar: `apps/web/src/lib/a-seguir/up-next.ts`, `apps/web/src/lib/a-seguir/up-next.test.ts`,
  `apps/web/src/lib/a-seguir/UpNextPanel.svelte`
- Modificar: `apps/web/src/routes/sala/[id]/+page.svelte` (CRLF)
- Consome: `getNextEpisode` (Tarefa 2), `getCollection`, `getSimilar`, `getTitle`, `listTitles` (`q`),
  `listSeasons`, `listEpisodes` (todas em `packages/shared/src/api/routes.ts`); `SeasonPicker.svelte` (props
  `seasons`, `selected`, `onselect`); nunca `EpisodeList`/`EpisodeCard`

**Interfaces** (`up-next.ts`, módulo puro mais o carregador):

```ts
export interface UpNextData { next: NextEpisode | null; sequel: TitleListItem | null; others: TitleListItem[]; similar: TitleListItem[] }
/** Só saga e franchise, na ordem de `refs`; continuação = título seguinte ao atual na primeira coleção que tem um; os outros sem repetir, sem o atual nem a continuação. */
export function collectionPicks(titleId: number, refs: TitleCollectionRef[], details: CollectionDetail[]): { sequel: TitleListItem | null; others: TitleListItem[] };
/** "T1:E4 ainda não está pronto" / "T1:E4 ainda não está no acervo" / null (pronto ou sem próximo). */
export function nextNotice(next: NextEpisode | null): string | null;
/** Filme: o playable sem episódio; sem vídeo ou sem versão pronta, o motivo. */
export function playableChoice(detail: TitleDetail): { playableId: number } | { reason: string };
export function episodeChoice(ep: EpisodeListItem): { playableId: number } | { reason: string };
/** Segundos inteiros que faltam, arredondados para cima, nunca negativos. */
export function secondsLeft(at: number, serverNow: number): number;
/** Busca tudo em paralelo; o que falhar vira vazio. */
export async function loadUpNext(playableId: number, title: Title): Promise<UpNextData>;
```

Textos dos motivos: `playableChoice` sem playable → "Este título ainda não tem vídeo"; `originalState` diferente
de `'ready'` → "Este vídeo ainda não tem uma versão pronta". `episodeChoice` sem `playableId` → "Ainda não está
no acervo"; `state` diferente de `'ready'` → "Ainda não está pronto".

`UpNextPanel.svelte` (props `data: UpNextData | null`, `suggestions: OpenSuggestion[]`, `canStart: boolean`,
`currentPlayableId: number`, `onpick: (playableId: number) => void`; exporta `openTitle(t: TitleListItem)` e
`focusSearch()` para a página e a tela do fim): seções na ordem "Próximo episódio" (com `nextNotice` quando não
pronto), "Sugestões", "Continua em", "Da coleção", "Parecidos" e "Procurar no catálogo" (campo rotulado, busca
por `listTitles` com `q`, 300 ms depois de parar de digitar). Filme: o botão diz "Começar" (`canStart`) ou
"Sugerir" e chama `onpick` com o playable de `playableChoice` (busca `getTitle` no clique; motivo vira texto
ao lado, botão desabilitado). Série: o botão diz "Ver episódios" e abre, no próprio painel, `SeasonPicker` e
uma lista simples de episódios (número, nome, o motivo de `episodeChoice` ou o botão "Começar"/"Sugerir"),
com "Voltar" para a lista. Quem não controla, ao sugerir, vê "Sugestão enviada ao chat" (`role="status"`).

Página: `tab` ganha `'a-seguir'`; abaixo de 900 px, três abas "Pessoas (N)", "Chat" e "A seguir"; a partir de
900 px, duas abas: "Pessoas e chat" (os dois painéis empilhados, como hoje) e "A seguir". O `aside` passa a ter
`aria-label="Painel da sala"`; o botão da TV diz "Pessoas, chat e a seguir"/"Fechar o painel". `loadUpNext` roda
ao entrar e a cada vídeo novo. `onpick` = `canControl ? sync.switchTo : sync.suggest`.

- [ ] **Passo 1: testes que falham.** Crie `apps/web/src/lib/a-seguir/up-next.test.ts`:

```ts
import type { CollectionDetail, EpisodeListItem, TitleCollectionRef, TitleDetail, TitleListItem } from '@friend-cine/shared';
import { describe, expect, it } from 'vitest';
import { collectionPicks, episodeChoice, nextNotice, playableChoice, secondsLeft } from './up-next';

const t = (id: number) => ({ id, name: `T${id}` }) as TitleListItem;
const col = (id: number, kind: TitleCollectionRef['kind'], items: (TitleListItem | 'sub')[]): CollectionDetail =>
  ({
    id, kind,
    items: items.map((x, position) =>
      x === 'sub' ? { type: 'collection', role: 'main', position, collection: { id: 99 } } : { type: 'title', role: 'main', position, title: x }),
  }) as CollectionDetail;
const ref = (c: CollectionDetail) => ({ id: c.id, name: `C${c.id}`, kind: c.kind, role: 'main', position: 0 }) as TitleCollectionRef;

describe('collectionPicks', () => {
  const saga = col(1, 'saga', [t(2), t(11)]);
  const franquia = col(3, 'franchise', [t(4), 'sub', t(7)]);
  const universo = col(2, 'universe', [t(4), t(1)]);

  it('continuação é o título seguinte na ordem da coleção; coleção filha não conta', () => {
    expect(collectionPicks(2, [ref(saga)], [saga])).toEqual({ sequel: t(11), others: [] });
    expect(collectionPicks(4, [ref(franquia)], [franquia])).toEqual({ sequel: t(7), others: [] });
  });

  it('só saga e franquia: universo, tema e estúdio ficam fora', () => {
    expect(collectionPicks(4, [ref(universo), ref(franquia)], [universo, franquia])).toEqual({ sequel: t(7), others: [] });
    expect(collectionPicks(1, [ref(universo)], [universo])).toEqual({ sequel: null, others: [] });
  });

  it('o último da coleção não tem continuação; os outros vêm na ordem, sem o atual', () => {
    expect(collectionPicks(11, [ref(saga)], [saga])).toEqual({ sequel: null, others: [t(2)] });
  });

  it('várias coleções: continuação da primeira que tem; os outros sem repetir', () => {
    const x = col(5, 'saga', [t(5), t(6), t(8)]);
    const y = col(6, 'franchise', [t(9), t(5), t(6)]);
    expect(collectionPicks(5, [ref(x), ref(y)], [x, y])).toEqual({ sequel: t(6), others: [t(8), t(9)] });
  });
});

describe('avisos e escolhas', () => {
  const next = { episodeId: 4, label: 'T1:E4', name: null, playableId: 12, ready: false };

  it('nextNotice: não pronto, fora do acervo e nada a dizer', () => {
    expect(nextNotice(next)).toBe('T1:E4 ainda não está pronto');
    expect(nextNotice({ ...next, playableId: null })).toBe('T1:E4 ainda não está no acervo');
    expect(nextNotice({ ...next, ready: true })).toBeNull();
    expect(nextNotice(null)).toBeNull();
  });

  it('playableChoice: filme pronto, sem vídeo e sem versão pronta', () => {
    const p = { id: 3, episodeId: null, originalState: 'ready' };
    const d = (playables: object[]) => ({ playables }) as TitleDetail;
    expect(playableChoice(d([p]))).toEqual({ playableId: 3 });
    expect(playableChoice(d([]))).toEqual({ reason: 'Este título ainda não tem vídeo' });
    expect(playableChoice(d([{ ...p, originalState: 'processing' }]))).toEqual({ reason: 'Este vídeo ainda não tem uma versão pronta' });
  });

  it('episodeChoice: pronto, sem vídeo e não pronto', () => {
    const e = (playableId: number | null, state: string | null) => ({ playableId, state }) as EpisodeListItem;
    expect(episodeChoice(e(9, 'ready'))).toEqual({ playableId: 9 });
    expect(episodeChoice(e(null, null))).toEqual({ reason: 'Ainda não está no acervo' });
    expect(episodeChoice(e(11, 'processing'))).toEqual({ reason: 'Ainda não está pronto' });
  });

  it('secondsLeft: arredonda para cima e para no zero (at = 10 000 ms)', () => {
    expect([0, 1, 9000, 9001, 10_000, 10_500].map((now) => secondsLeft(10_000, now))).toEqual([10, 10, 1, 1, 0, 0]);
  });
});
```

- [ ] **Passo 2: rodar e ver falhar.**
  Run: `npx vitest run apps/web/src/lib/a-seguir/up-next.test.ts`
  Expected: FAIL — previsão: o arquivo cai no import (`./up-next` não existe).
- [ ] **Passo 3: implementar** `up-next.ts`, depois o painel e as abas.
- [ ] **Passo 4: rodar e ver passar.**
  Run: `npx vitest run apps/web/src/lib/a-seguir/up-next.test.ts`
  Expected: PASS, 8 testes.
- [ ] **Passo 5: conferir no modo simulado** (`web-mock`, 5174). Em `/sala/sala-serie`: a aba "A seguir" mostra
  "T1:E3 ainda não está pronto" no próximo episódio; a busca por "nave" acha "Nave Mãe (SIMULADO)" e
  "Começar" troca a sala; numa série da busca, "Ver episódios" abre temporada e episódios com os motivos nos
  não prontos. Numa sala de "Nave Mãe" (troque para o playable 2 pelo `/sugestao 2` + "Começar"), "Continua
  em" mostra "Hoshi no Kakera (SIMULADO)". `/convidado`: os botões dizem "Sugerir" e o aviso "Sugestão enviada
  ao chat" aparece. Capturas a 1280 (duas abas) e a 390 px (três abas); com `?tv=1`, o painel abre pelo botão e
  as setas chegam à aba "A seguir". Console sem erro.
- [ ] **Passo 6:** `npm run check` verde; commit `feat(web): aba A seguir na sala com próximo episódio, sugestões, coleção, parecidos e busca`.

---

### Task 8: Tela do fim sobre o player, com a contagem

**Files:**
- Criar: `apps/web/src/lib/a-seguir/EndScreen.svelte`
- Modificar: `apps/web/src/lib/player/Player.svelte` (CRLF), `apps/web/src/routes/sala/[id]/+page.svelte` (CRLF)
- Consome: `UpNextData`, `secondsLeft`, `nextNotice` (Tarefa 7); `SyncState.finished`, `upNext`, `offsetMs`

**Interface do componente** (a frente A reaproveita; sugestões, "Assistir de novo", "Cancelar" e "Começar
agora" são opcionais e quem usa decide o que cada botão faz):

```ts
type Props = {
  data: UpNextData;
  secondsLeft: number | null;                 // null: sem contagem
  suggestions?: OpenSuggestion[];             // só na sala
  pickLabel: string;                          // "Começar", "Sugerir" (sala) ou "Assistir" (sozinho)
  onpick: (playableId: number) => void;
  onpicktitle: (title: TitleListItem) => void; // item de coleção ou parecido: quem usa resolve filme ou série
  onreplay?: () => void;
  oncancel?: () => void;
  onstartnow?: () => void;
  onbrowse: () => void;
  onclose: () => void;
};
```

Regras:
- `Player.svelte` ganha `layer?: Snippet`, desenhado dentro da raiz do player, sobre o vídeo e os controles
  (assim aparece também em tela cheia); o `onkeydown` do player volta cedo quando o alvo está dentro da camada.
- `EndScreen`: título "O que vem a seguir"; ordem do desenho: próximo episódio (com "Começa em N s" quando
  `secondsLeft` não é nulo, e "Cancelar"/"Começar agora" se vierem; sem contagem e pronto, o botão
  `pickLabel`; não pronto, o texto de `nextNotice`), sugestões, "Continua em", "Da coleção", "Parecidos",
  "Assistir de novo" (se `onreplay`), "Procurar no catálogo" e "Fechar". Fundo escurecido, rolagem própria
  (`overflow-y: auto`) em telas baixas; `data-nav-layer`, e o `nav:close` (Escape/Voltar) chama `onclose`. Ao
  abrir, o foco vai para a primeira ação. O número da contagem não é região viva (não repete para o leitor de
  tela a cada segundo).
- Página: mostra a tela do fim com `syncState.finished` e enquanto a pessoa não fechou (o "fechei" zera quando
  `finished` volta a falso ou o vídeo muda). `secondsLeft(upNext.at, Date.now() + offsetMs)` recalculado a cada
  250 ms só enquanto há `upNext`. Quem controla recebe `onreplay` (= `switchTo` do vídeo atual), `oncancel`
  (= `cancelUpNext`) e `onstartnow` (= `switchTo(upNext.playableId)`); quem não controla, nada disso.
  `onbrowse` abre a aba "A seguir" e chama `focusSearch()`; `onpicktitle` abre a aba e chama `openTitle()`.

- [ ] **Passo 1: implementar** pelas regras acima.
- [ ] **Passo 2: conferir no modo simulado** (`web-mock`, 5174). Em `/sala/sala-serie`, troque para T1:E1
  (`/sugestao 9` + "Começar") e mande `/fim`: a tela do fim aparece sobre o player com "Começa em 10 s",
  conta até trocar sozinha para T1:E2; de novo com `/fim` em T1:E2: "T1:E3 ainda não está pronto", sem
  contagem. "Cancelar" para a contagem e a tela fica; "Fechar" mostra o player parado; recuar a barra desfaz o
  fim. Em tela cheia a tela do fim aparece. `/convidado`: sem "Cancelar", "Começar agora" e "Assistir de
  novo". Capturas a 1280 e a 390 px (a 390 px a tela do fim rola dentro do player). Console sem erro.
- [ ] **Passo 3:** `npm run check` verde; commit `feat(web): tela do fim sobre o player com o que vem a seguir e a contagem do próximo episódio`.

---

### Task 9: Janela de compartilhar ao chegar, fumaça e documentação

**Files:**
- Criar: `apps/web/src/lib/sala/arrival.ts`, `apps/web/src/lib/sala/arrival.test.ts`
- Modificar: `apps/web/src/lib/titulo/WatchTogether.svelte` (CRLF), `apps/web/src/lib/sala/RoomHeader.svelte`
  (CRLF), `apps/web/src/routes/sala/[id]/+page.svelte` (CRLF), `apps/web/scripts/fumaca.py` (CRLF),
  `docs/features/web-telas.md` (CRLF), `CHANGELOG.md` (CRLF)

**Interfaces:**

```ts
// apps/web/src/lib/sala/arrival.ts — memória do módulo, nada na URL nem no armazenamento
export function shareOnArrival(roomId: string): void;
/** true uma vez para a sala marcada; depois, e para outras salas, false. */
export function takeShareOnArrival(roomId: string): boolean;
```

Regras: `WatchTogether.svelte` chama `shareOnArrival(id)` depois de guardar a chave de dono e antes do `goto`
(linha 70). `RoomHeader.svelte`: `sharing` deixa de ser estado interno (linha 26) e vira prop
`sharing = $bindable(false)`. A página guarda `sharing` e, quando a sala carrega (`status = 'ready'` em
`load`), faz `sharing = takeShareOnArrival(id)`.

- [ ] **Passo 1: teste que falha.** Crie `apps/web/src/lib/sala/arrival.test.ts`:

```ts
import { describe, expect, it } from 'vitest';
import { shareOnArrival, takeShareOnArrival } from './arrival';

describe('janela de compartilhar ao chegar', () => {
  it('abre uma vez, só na sala marcada', () => {
    expect(takeShareOnArrival('r1')).toBe(false);
    shareOnArrival('r1');
    expect(takeShareOnArrival('r2')).toBe(false);
    expect(takeShareOnArrival('r1')).toBe(true);
    expect(takeShareOnArrival('r1')).toBe(false);
  });
});
```

- [ ] **Passo 2: rodar e ver falhar.**
  Run: `npx vitest run apps/web/src/lib/sala/arrival.test.ts`
  Expected: FAIL — previsão: o arquivo cai no import.
- [ ] **Passo 3: implementar** pelas regras acima.
- [ ] **Passo 4: rodar e ver passar.**
  Run: `npx vitest run apps/web/src/lib/sala/arrival.test.ts`
  Expected: PASS, 1 teste.
- [ ] **Passo 5: fumaça.** Em `apps/web/scripts/fumaca.py`, logo depois de `passo("sala criada")`:
  `pg.get_by_role("dialog", name="Compartilhar a sala").get_by_role("button", name="Fechar").click()` e
  `passo("janela de compartilhar aberta ao chegar")`; atualize o resumo do topo do arquivo (a sala chega com a
  janela de compartilhar).
  Run: `python apps/web/scripts/fumaca.py`
  Expected: todos os passos impressos, saída 0 (sobe só o modo simulado na porta 5299).
- [ ] **Passo 6: documentação.** `docs/features/web-telas.md`, seção "Sala": um item "Sala que continua" —
  quem controla troca o vídeo a qualquer momento (todos recomeçam juntos do 0:00, esperando cada um carregar),
  qualquer membro sugere (cartão no chat com "Começar" para quem controla), aba "A seguir" (próximo episódio,
  sugestões, coleção, parecidos e busca; série abre a escolha de episódio), tela do fim sobre o player com a
  contagem de 10 s para o próximo episódio pronto ("Cancelar" e "Começar agora" para quem controla), e quem cria
  a sala chega com a janela de compartilhar aberta; o roteiro do simulado (`/sugestao`, `/fim`, `/convidado`);
  e "Rotas da API" passa a `getRoom`, `getPlayable`, `getNextEpisode`, `getTitle`, `getCollection`,
  `getSimilar`, `listTitles`, `listSeasons`, `listEpisodes`, `closeRoom`; socket `/rooms`. `CHANGELOG.md`, em
  "## [Não lançado]" / "### Adicionado", um item no topo resumindo a sala que continua e a rota
  `GET /api/v1/playables/:id/next`.
- [ ] **Passo 7:** `npm run check` verde e `npx vitest run` com 80 + 4 arquivos novos (`rooms.next.test.ts`,
  `room-video.test.ts`, `up-next.test.ts`, `arrival.test.ts`); commit
  `feat(web): sala nova chega com a janela de compartilhar aberta; docs da sala que continua`.
