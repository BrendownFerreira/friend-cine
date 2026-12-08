# Temporadas e episódios pelo TMDB: plano de implementação

Para quem executa: as tarefas vão na ordem, e os passos usam `- [ ]`.

**Objetivo:** a série puxa do TMDB todas as temporadas e episódios (nome, sinopse, imagem, data), pelo botão do
editor e sozinha depois de classificar; episódio sem arquivo aparece como "Estreia em…" ou "Ainda não está no
acervo"; a Entrada reconhece título e episódio que já existem.

**Arquitetura:** o cliente TMDB ganha a leitura de temporada; uma função `syncSeasons` no catálogo grava
temporadas e episódios numa transação; uma rota nova a expõe ao editor e o classify a dispara sem esperar. A
listagem da Entrada passa a dizer qual título do acervo bate com o TMDB da sugestão.

**Stack:** Fastify 5 + Prisma 7 (MariaDB e SQLite), Zod em `packages/shared`, SvelteKit (Svelte 5) com mocks MSW.

**Desenho:** `docs/design/2026-12-07-episodios-tmdb-design.md` (aprovado em 2026-12-07).

**Conferido em:** `0237c66 docs: desenho de temporadas e episódios pelo TMDB (aprovado)`.

## Regras comuns

- Tudo em português: mensagens, comentários, nomes de domínio. Commits sem nenhuma menção a IA.
- Checkout com CRLF: confira `git ls-files --eol <arquivo>` antes e depois de editar arquivo que já existe; ele
  continua `w/crlf`. Sem `sed -i` e sem regravar em modo texto.
- Sem migração: as colunas já existem (`seasons.name/overview/poster_path`, `episodes.name/overview/still_path/air_date`).
- Imagem do TMDB grava como caminho relativo pelo `imageRel(path, 'w500')` de `apps/api/src/catalog/titles.ts:25`.
- Testes de um arquivo: `npx vitest run <caminho>` na raiz. Antes de commitar: `npm run check` (tipos, lint, testes).
  A suíte no MariaDB local (`npm run test:mysql`) roda no fim, na tarefa 6; ela exige as chaves `DB_TEST_*` no `.env`.
- O token do TMDB nunca vai para log, resposta ou URL de cache (o cliente já cuida; não mude isso).
- Decisão do dono (2026-12-07): o TMDB **troca** o que foi escrito à mão em temporada e episódio.

## Pontos de atenção na revisão

1. Série com temporada no acervo que o TMDB não tem (numeração própria): a temporada e os episódios ficam como estão, sem erro.
2. Episódio com arquivo que o TMDB não lista: continua tocando; nada é apagado.
3. TMDB fora no meio da sincronização: nada é gravado (as leituras vêm antes da transação) e a rota devolve 503.
4. Classify com TMDB fora: o episódio entra normalmente (200); a falha da sincronização só vai para o log.
5. Episódio sem arquivo nunca abre sala: o card fica desligado e o editor mostra "sem arquivo".

Cada um tem teste na tarefa que é dona do código (1 e 2 e 3 na tarefa 2, 4 na tarefa 3, 5 na tarefa 5).

---

### Tarefa 1: leitura de temporada no cliente TMDB

**Arquivos:**
- Modificar: `apps/api/src/tmdb/client.ts`
- Teste: `apps/api/test/catalog/tmdb.test.ts`

**Interfaces (produz):**

```ts
export interface TmdbSeasonRef { number: number }
export interface TmdbEpisode { number: number; name: string | null; overview: string | null; stillPath: string | null; airDate: string | null }
export interface TmdbSeason { number: number; name: string | null; overview: string | null; posterPath: string | null; episodes: TmdbEpisode[] }
// em TmdbClient:
tvSeasons(id: number): Promise<TmdbSeasonRef[]>;              // de GET /tv/{id}, campo `seasons`
season(id: number, number: number, language?: 'pt-BR' | 'en-US'): Promise<TmdbSeason>; // GET /tv/{id}/season/{n}
```

- [ ] **Passo 1: testes que falham**, no `describe('tmdb')`, com o `make` e o `json` do arquivo:
  - `'temporada traz episódios com nome, sinopse, imagem e data'`: o fetch devolve
    `{ season_number: 1, name: 'Temporada 1', overview: 'S', poster_path: '/s.jpg', episodes: [{ episode_number: 1, name: 'Ep', overview: 'O', still_path: '/e.jpg', air_date: '2022-09-13' }, { episode_number: 'x' }] }`;
    `season(105248, 1)` dá `{ number: 1, name: 'Temporada 1', overview: 'S', posterPath: '/s.jpg', episodes: [{ number: 1, name: 'Ep', overview: 'O', stillPath: '/e.jpg', airDate: '2022-09-13' }] }`
    (o item sem número inteiro sai), a URL é `/3/tv/105248/season/1` com `language=pt-BR`.
  - `'temporada em inglês pede language=en-US'`: `season(105248, 1, 'en-US')` e a URL tem `language=en-US`.
  - `'temporada não usa o cache'`: duas chamadas iguais de `season` fazem duas chamadas ao fetch.
  - `'lista de temporadas da série'`: `/tv/{id}` com `seasons: [{ season_number: 0 }, { season_number: 1 }, { season_number: null }]`
    dá `[{ number: 0 }, { number: 1 }]`.
- [ ] **Passo 2:** `npx vitest run apps/api/test/catalog/tmdb.test.ts` falha nos quatro.
- [ ] **Passo 3: implementar.** `get` ganha um terceiro parâmetro `{ fresh?: boolean }` que pula a leitura e a
  escrita do cache; `season` usa `fresh: true` (série em lançamento muda no mesmo dia). O `language` vai em
  `params` e sobrepõe o pt-BR padrão (o laço de `params` já sobrescreve). `airDate` só aceita `AAAA-MM-DD`.
- [ ] **Passo 4:** o mesmo comando passa.
- [ ] **Passo 5: commit** `feat(api): cliente do TMDB lê temporadas e episódios`.

### Tarefa 2: `syncSeasons` e a rota do editor

**Arquivos:**
- Criar: `apps/api/src/catalog/tmdb-sync.ts`
- Modificar: `packages/shared/src/api/routes.ts` (rota nova), `apps/api/src/catalog/titles.ts` (registro da rota),
  `apps/api/src/catalog/plugin.ts` (passa `ctx.tmdb` a `titleRoutes`, como já faz em `collectionRoutes`),
  `docs/features/api-catalogo.md`
- Teste: criar `apps/api/test/catalog/tmdb-sync.test.ts`

**Interfaces:**
- Consome: `TmdbClient.tvSeasons` e `season` (tarefa 1).
- Produz:

```ts
// apps/api/src/catalog/tmdb-sync.ts
export interface SyncResult { seasonsCreated: number; seasonsUpdated: number; episodesCreated: number; episodesUpdated: number }
export async function syncSeasons(db: Db, tmdb: TmdbClient, titleId: number, actor: string): Promise<SyncResult>;
// packages/shared/src/api/routes.ts
syncTitleTmdb: { method: 'POST', path: `${V1}/titles/:id/tmdb-sync`, params: idParams,
  response: z.object({ seasonsCreated: z.number().int(), seasonsUpdated: z.number().int(), episodesCreated: z.number().int(), episodesUpdated: z.number().int() }) }
```

Regras de `syncSeasons`:
- Título inexistente: 404 "Título não encontrado". Título que não é `series` com `tmdbKind = 'tv'` e `tmdbId`:
  409 "Este título não tem série do TMDB".
- Lê `tvSeasons` e cada `season` **antes** da transação. A temporada 0 só entra se já existir aqui.
- Nome ou sinopse vazios em pt-BR: uma chamada `season(id, n, 'en-US')` por temporada que tenha algum vazio,
  e o vazio cai para o inglês.
- Numa transação: cria a temporada que falta e regrava nome, sinopse e pôster; cria o episódio que falta e
  regrava nome, sinopse, imagem e data (troca o que foi escrito à mão). Nunca apaga temporada nem episódio.
- Uma atividade: `entity: 'title'`, `action: 'update'`, `entityId: titleId`, `summary: 'Temporadas e episódios atualizados pelo TMDB'`.
- "Atualizado" conta linha que já existia, mesmo sem mudança de valor.

- [ ] **Passo 1: testes que falham** em `tmdb-sync.test.ts` (molde: `makeApp({ fetch }, { TMDB_API_TOKEN: 'k3y' })`
  de `apps/api/test/catalog/helpers.ts`, com um fetch falso que responde por caminho):
  - `'cria temporadas e episódios que faltam e regrava os que existem'`: série com tmdb 105248 e a T1E1 com
    arquivo e nome "meu nome"; TMDB com T1 (E1, E2) e T2 (E1). Resposta
    `{ seasonsCreated: 1, seasonsUpdated: 1, episodesCreated: 2, episodesUpdated: 1 }`; T1E1 passa a ter o nome do
    TMDB; T1E2 e T2E1 existem sem playable; `stillPath` é `tmdb/w500/e.jpg`; uma atividade com o resumo exato.
  - `'temporada e episódio que o TMDB não tem ficam como estão'` (ponto 1 e 2): T5E9 local continua, com arquivo.
  - `'temporada 0 só entra se já existe'`: TMDB com a 0 e a 1; sem T0 local, a 0 não é criada; com T0 local, ela é atualizada.
  - `'nome vazio em português cai para o inglês'`: pt-BR com `name: ''` e en-US com `name: 'Pilot'` dá `Pilot`.
  - `'TMDB fora no meio não grava nada'` (ponto 3): a segunda temporada responde 500; a rota dá 503 e as contagens de temporada e episódio não mudam.
  - `'409 em filme e em série sem TMDB; 404 em título inexistente; 400 sem ator'`.
- [ ] **Passo 2:** `npx vitest run apps/api/test/catalog/tmdb-sync.test.ts` falha.
- [ ] **Passo 3: implementar** `syncSeasons` e a rota (ator por `requireActor`), e a seção da rota em
  `docs/features/api-catalogo.md`.
- [ ] **Passo 4:** passa; `npm run check` passa.
- [ ] **Passo 5: commit** `feat(api): sincronizar temporadas e episódios da série pelo TMDB`.

### Tarefa 3: o classify dispara a sincronização

**Arquivos:**
- Modificar: `apps/api/src/catalog/incoming.ts` (depois do `onSourceCreated`, antes do `return playable`)
- Teste: `apps/api/test/catalog/incoming.test.ts`

**Interfaces:** consome `syncSeasons` (tarefa 2). O título vem de `playable.titleId`.

- [ ] **Passo 1: testes que falham**:
  - `'episódio numa série com TMDB puxa as temporadas sozinho'`: TMDB com T1 (E1, E2, E3); classificar T1E1
    responde 200 e, com `vi.waitFor`, a T1 fica com 3 episódios e o E1 com o nome do TMDB.
  - `'TMDB fora não atrapalha o classify'` (ponto 4): o fetch lança; o classify dá 200 e o episódio existe.
  - `'filme não chama o TMDB depois do classify'`: o fetch não é chamado com caminho `/tv/`.
- [ ] **Passo 2:** `npx vitest run apps/api/test/catalog/incoming.test.ts` falha nos dois primeiros.
- [ ] **Passo 3: implementar.** Só quando o título é `series` com `tmdbKind = 'tv'` e o TMDB está disponível:
  `void syncSeasons(...).catch((err) => req.log.warn({ err, titleId }, 'Sincronização com o TMDB falhou depois do classify'))`.
  A resposta não espera.
- [ ] **Passo 4:** passa.
- [ ] **Passo 5: commit** `feat(api): classificar episódio puxa as temporadas da série no TMDB`.

### Tarefa 4: a Entrada reconhece título e episódio que já existem

**Arquivos:**
- Modificar: `packages/shared/src/api/routes.ts` (`IncomingFileSchema`), `apps/api/src/catalog/incoming.ts`
  (listagem), `apps/web/src/lib/entrada/incoming-view.ts` (`matchExisting`, `validateRow`),
  `apps/web/src/lib/entrada/IncomingRow.svelte` (aviso), `apps/web/src/routes/entrada/+page.svelte`,
  `apps/web/src/mocks/fixtures.ts` e `apps/web/src/mocks/handlers.ts` (o campo novo nos dublês)
- Testes: `apps/api/test/catalog/incoming.test.ts`, `apps/web/src/lib/entrada/incoming-view.test.ts`,
  `apps/web/src/mocks/fixtures.test.ts`

**Interfaces (produz):**

```ts
// em IncomingFileSchema, ao lado de suggestion:
existing: z.object({ titleId: z.number().int(), name: z.string(), kind: TitleKind, episodeHasFile: z.boolean() }).nullable()
```

- `existing` é o título do acervo com o mesmo `tmdbId` e `tmdbKind` da `suggestion.tmdb` (o de menor id);
  `episodeHasFile` é verdadeiro quando a sugestão traz temporada e episódio e esse episódio tem fonte original.
  Calculado a cada listagem, não gravado.
- `matchExisting(row, titles)` usa `existing` primeiro e o nome depois (comportamento de hoje).
- `validateRow` devolve `'Esse episódio já tem arquivo; troque a original pelo editor.'` para a linha em modo
  existente cujo `existing.episodeHasFile` é verdadeiro e que manteve o título, a temporada e o episódio da sugestão.

- [ ] **Passo 1: testes que falham**:
  - API, `'listagem aponta o título do acervo com o mesmo TMDB e diz se o episódio já tem arquivo'`: série
    com tmdb 105248 e a T1E1 com arquivo; dois arquivos na entrada com sugestão tmdb 105248 (T1E1 e T1E2);
    `existing` é `{ titleId, name, kind: 'series', episodeHasFile: true }` no primeiro e `false` no segundo;
    sem tmdb na sugestão, `existing` é `null`.
  - Web, em `incoming-view.test.ts`: `'casa pelo TMDB antes do nome'` (nome diferente, `existing` presente: a
    linha fica `mode: 'existing'` com o `titleId` de `existing`) e `'episódio que já tem arquivo não passa na validação'`
    (mensagem exata acima).
- [ ] **Passo 2:** os dois arquivos falham.
- [ ] **Passo 3: implementar**; acrescente `existing` aos itens de entrada das fixtures e do handler simulado
  (`null` onde não houver par), e mostre o erro de `validateRow` na linha como os outros erros já aparecem.
- [ ] **Passo 4:** passam; `npm run check` passa.
- [ ] **Passo 5: commit** `feat: Entrada reconhece pelo TMDB o título e o episódio que já existem`.

### Tarefa 5: telas (botão no editor e episódio sem arquivo)

**Arquivos:**
- Modificar: `apps/web/src/routes/titulo/[id]/editar/+page.svelte`, `apps/web/src/lib/titulo/EpisodeCard.svelte`,
  `apps/web/src/mocks/handlers.ts` (handler de `syncTitleTmdb`), `docs/features/web-telas.md`, `CHANGELOG.md`
- Teste: `apps/web/src/mocks/handlers.test.ts` e o teste do card, se houver um (senão, a função de texto abaixo
  sai para `apps/web/src/lib/titulo/playable-state.ts` e ganha teste em `playable-state.test.ts`)

**Interfaces (produz):**

```ts
// apps/web/src/lib/titulo/playable-state.ts
export function missingEpisodeLabel(airDate: string | null, today: string): string; // today em AAAA-MM-DD
```

- `missingEpisodeLabel('2027-01-12', '2026-12-07')` → `'Estreia em 12 de janeiro de 2027'`;
  data passada, igual a hoje ou `null` → `'Ainda não está no acervo'`.
- Card com `playableId === null`: imagem do TMDB, nome, o texto de `missingEpisodeLabel` no lugar do estado,
  botão desligado (ponto 5) e sem prévia no hover.
- Editor, série com TMDB: seção "Temporadas e episódios do TMDB" com o texto "Troca nomes, sinopses e imagens
  dos episódios pelos do TMDB, inclusive o que foi escrito à mão." e o botão "Atualizar pelo TMDB"; enquanto
  roda, o botão fica ocupado; no fim, `"<n> episódios atualizados, <m> novos"` (`n` = `episodesUpdated`,
  `m` = `episodesCreated`) e as temporadas e episódios são relidos; erro mostra a mensagem da API.
- [ ] **Passo 1: testes que falham**: `missingEpisodeLabel` nos três casos; o handler simulado de
  `syncTitleTmdb` devolve as quatro contagens e recusa filme com 409.
- [ ] **Passo 2:** falham.
- [ ] **Passo 3: implementar** as telas e a documentação (`web-telas.md`: editor e página da série; CHANGELOG em "Adicionado").
- [ ] **Passo 4:** passam; `npm run check` passa; roteiro no navegador contra os mocks (`web-mock`, porta 5174)
  em 1280 e 390 px: botão do editor com o resultado, card de episódio futuro e de episódio sem arquivo desligados.
- [ ] **Passo 5: commit** `feat(web): atualizar episódios pelo TMDB no editor e episódio sem arquivo na série`.

### Tarefa 6: conferência final

- [ ] `npm run check` na raiz e `npm run test:mysql` no MariaDB local; os dois passam.
- [ ] O desenho continua verdadeiro: o que mudou no caminho entra em `docs/design/2026-12-07-episodios-tmdb-design.md`.
- [ ] Implantar só com o ok do dono (push da main e `friend-cine.sh update` no servidor).
