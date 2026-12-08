# Plano: forçar o título pelo id do IMDb na Entrada

Para quem executa: as tarefas vão na ordem, e os passos usam `- [ ]`.

**Objetivo:** um id do IMDb, opcional, no torrent (antes do "Baixar") e em cada card da fila, que identifica o título
pelo TMDB e preenche série, temporada e episódio.

**Arquitetura:** a leitura do id e as regras de temporada e episódio ficam em `packages/shared`; a API resolve o id
com `GET /3/find` do TMDB, grava o resultado na sugestão do item (card) ou numa coluna nova do torrent (aplicada na
entrega); a web ganha um campo no formulário de revisão do card e outro no card do torrent em escolha.

**Pilha:** Fastify, Prisma 7 (MySQL e SQLite), Zod, SvelteKit, Vitest.

**Desenho:** [2026-12-08-forcar-id-imdb-na-entrada-design.md](../design/2026-12-08-forcar-id-imdb-na-entrada-design.md)
(aprovado em 2026-12-08).

**Conferido em:** 5a0ca41 Merge: Entrada repensada como triagem

## Restrições globais

- Commits sem menção a ferramentas de IA nem linha de coautoria; nada de `.claude/`, `CLAUDE.md`, `AGENTS.md` no git.
- Árvore em CRLF (índice em LF): editar preservando o fim de linha; nada de `sed -i`.
- Textos de tela, mensagens, logs e comentários em português.
- Sem dependência nova.
- Testes em SQLite por padrão; nunca apontar para o banco da produção nem rodar `db:migracao`.
- Mensagens fixadas pelo desenho, letra por letra:
  - id inválido: `Cole um id do IMDb (tt…) ou o endereço da página do título`
  - id sem resultado: `O TMDB não conhece esse id`
- Id aceito: `tt` seguido de 7 a 10 dígitos, sozinho ou dentro de qualquer texto (endereço do IMDb em qualquer idioma).
- Com id forçado, `title` e `year` da sugestão são o nome e o ano do TMDB; o id do card vale sobre o do torrent; id de
  episódio no torrent vale pela série e pela temporada.

## Foco da revisão

1. Endereço do IMDb com subdomínio, idioma e parâmetros (`https://m.imdb.com/pt/title/tt1284388/?ref_=x`): lê
   `tt1284388` (teste na Tarefa 1).
2. Id de série num arquivo que já diz `S02E05` dentro de um torrent "1ª Temporada": vale o `S02E05` do arquivo (teste
   na Tarefa 4).
3. Card classificado ou descartado enquanto o `identify` esperava o TMDB: 404, nada gravado (teste na Tarefa 4).
4. "Baixar" com id quando o TMDB está fora: 503, o torrent continua em escolha e pode ser iniciado sem id (teste na
   Tarefa 5).
5. Id de filme num torrent: todos os vídeos chegam como o filme, sem temporada nem episódio (teste na Tarefa 5).

## Comando de teste

Da raiz: `npx vitest run <arquivo>` (conferido em 5a0ca41: `packages/shared/test/contracts.test.ts` roda 23 testes,
`apps/api/test/catalog/incoming.test.ts` roda 46). Mais de um arquivo da API juntos: acrescentar
`--no-file-parallelism`. Fim de cada tarefa: `npm run check` (em 5a0ca41: 123 arquivos, 1479 testes passando).

---

### Tarefa 1: regras compartilhadas (id, episódio do começo, temporada no texto)

**Arquivos:**
- Criar: `packages/shared/src/rules/imdb.ts`
- Modificar: `packages/shared/src/rules/filename.ts`, `packages/shared/src/index.ts`
- Teste: `packages/shared/test/imdb.test.ts`, `packages/shared/test/filename.test.ts`

**Interfaces (produz):**
- `parseImdbId(text: string): string | null` em `rules/imdb.ts`
- `IMDB_INVALID = 'Cole um id do IMDb (tt…) ou o endereço da página do título'` e
  `IMDB_UNKNOWN = 'O TMDB não conhece esse id'` em `rules/imdb.ts`
- `leadingEpisode(filename: string): number | null` e `seasonFromText(text: string): number | null` em `rules/filename.ts`

- [ ] **Passo 1: testes que falham**

```ts
it.each([
  ['tt1284388', 'tt1284388'],
  ['https://www.imdb.com/pt/title/tt1124373/', 'tt1124373'],
  ['https://m.imdb.com/pt/title/tt1284388/?ref_=x', 'tt1284388'],
  ['  TT1284388 ', 'tt1284388'],
  ['https://www.imdb.com/title/tt12345678901', null], // 11 dígitos
  ['tt123456', null],                                  // 6 dígitos
  ['Sons of Anarchy', null],
])('parseImdbId(%j) = %j', (t, id) => expect(parseImdbId(t)).toBe(id));

it.each([
  ['01 - Pilot.mp4', 1], ['13. The Revelator.mkv', 13], ['07 Old Bones.mp4', 7],
  ['Pilot.mp4', null], ['2008 - Filme.mkv', null],
])('leadingEpisode(%j) = %j', (n, e) => expect(leadingEpisode(n)).toBe(e));

it.each([
  ['Sons of Anarchy  1ª Temporada (2008) BDRip 720p', 1], ['Serie Temporada 3', 3], ['Show Season 2 1080p', 2],
  ['Show.S04.720p', 4], ['Filme (2008) 1080p', null],
])('seasonFromText(%j) = %j', (t, s) => expect(seasonFromText(t)).toBe(s));
```

- [ ] **Passo 2:** `npx vitest run packages/shared/test/imdb.test.ts packages/shared/test/filename.test.ts`; esperado:
  falha de importação dos três nomes.
- [ ] **Passo 3: implementar.** `parseImdbId`: primeira ocorrência de `tt\d{7,10}` sem dígito colado depois, sem
  diferenciar maiúsculas, devolvida em minúsculas. `leadingEpisode`: número de 1 a 3 dígitos no começo, seguido de
  ` - `, `. ` ou espaço, que não seja ano (`IS_YEAR` do mesmo arquivo). `seasonFromText`: `(\d+)ª Temporada`,
  `Temporada (\d+)`, `Season (\d+)`, `S(\d{1,2})` isolado, nessa ordem; exportar pelo `index.ts`.
- [ ] **Passo 4:** mesmo comando; esperado: passa.
- [ ] **Passo 5:** commit `feat(shared): leitura do id do IMDb e da temporada e do episódio para o id forçado`.

### Tarefa 2: contrato e dublês da web

**Arquivos:**
- Modificar: `packages/shared/src/api/routes.ts`, `packages/shared/test/contracts.test.ts`,
  `apps/web/src/mocks/handlers.ts` (o `impl` é `Record<keyof typeof routes, …>`: rota nova sem dublê quebra o tsc)

**Interfaces:**
- Consome: `parseImdbId`, `IMDB_INVALID` (Tarefa 1).
- Produz:
  - `ImdbRef = z.string().max(300).refine((s) => parseImdbId(s) !== null, { message: IMDB_INVALID })`
  - `ImdbMatchSchema = z.object({ imdbId: z.string(), tmdb: TmdbResultSchema, season: z.number().int().nullable(), episode: z.number().int().nullable(), episodeName: z.string().nullable() })`
  - `routes.tmdbFind`: `GET ${V1}/tmdb/find/:imdbId`, `params: z.object({ imdbId: ImdbRef })`, `response: ImdbMatchSchema`
  - `routes.identifyIncoming`: `POST ${V1}/incoming/:id/identify`, `params: idParams`, `body: z.object({ imdbId: ImdbRef })`,
    `response: IncomingFileSchema`
  - `routes.startTorrent.body`: `z.object({ fileIds: …, imdbId: ImdbRef.optional() })`

- [ ] **Passo 1:** em `contracts.test.ts`, `toHaveLength(64)` vira `toHaveLength(66)`, e um teste novo
  `'identifyIncoming recusa texto sem id com a mensagem do desenho'` faz `routes.identifyIncoming.body.safeParse({ imdbId: 'abc' })`
  e espera `success: false` com `issues[0].message === IMDB_INVALID`; outro aceita `{ imdbId: 'https://www.imdb.com/pt/title/tt1124373/' }`.
- [ ] **Passo 2:** `npx vitest run packages/shared/test/contracts.test.ts`; esperado: 2 falhas (contagem e o recusa).
- [ ] **Passo 3:** declarar as rotas e esquemas acima. Nos dublês: `tmdbFind` devolve "Filhos da Anarquia" (tmdbId
  1409, `tv`, 2008) para `tt1124373`, o mesmo com `season: 1, episode: 1, episodeName: 'Piloto'` para `tt1284388`, e
  `MockFail` 404 com `IMDB_UNKNOWN` para o resto; `identifyIncoming` aplica o mesmo resultado à sugestão do item da
  fixture e o devolve; `startTorrent` ignora `imdbId`.
- [ ] **Passo 4:** mesmo comando; esperado: passa. Depois `npm run check`.
- [ ] **Passo 5:** commit `feat(shared): rotas do id do IMDb (busca e identificar) e id opcional no início do torrent`.

### Tarefa 3: `find` no cliente do TMDB e a rota de busca

**Arquivos:**
- Modificar: `apps/api/src/tmdb/client.ts` (interface `TmdbClient` e implementação), `apps/api/src/tmdb/routes.ts`
- Teste: criar `apps/api/test/catalog/tmdb-find.test.ts` (molde: `make` e `json` de `apps/api/test/catalog/tmdb.test.ts`)

**Interfaces:**
- Consome: `parseImdbId`, `IMDB_UNKNOWN` (Tarefa 1); `routes.tmdbFind` (Tarefa 2).
- Produz: `TmdbClient.find(imdbId: string): Promise<ImdbMatch>`, com `ImdbMatch = z.infer<typeof ImdbMatchSchema>`;
  sem resultado lança `AppError('NOT_FOUND', IMDB_UNKNOWN, 404)`; sem credencial ou rede, o erro de indisponível que
  `get` já lança.

- [ ] **Passo 1: testes que falham** (respostas do TMDB medidas em 2026-12-08, no desenho):
  - `'série: tv_results vira o resultado da série'`: `find` responde `{ tv_results: [{ id: 1409, name: 'Filhos da Anarquia', first_air_date: '2008-09-03', … }] }`;
    `GET /api/v1/tmdb/find/tt1124373` devolve `tmdb.tmdbId === 1409`, `tmdb.tmdbKind === 'tv'`, `tmdb.year === 2008`,
    `season === null`, `episode === null`; a URL pedida tem caminho `/3/find/tt1124373` e `external_source=imdb_id`.
  - `'episódio: busca a série pelo show_id e traz temporada e episódio'`: primeiro pedido devolve
    `{ tv_episode_results: [{ id: 63924, name: 'Piloto', show_id: 1409, season_number: 1, episode_number: 1 }] }`,
    o segundo (caminho `/3/tv/1409`) devolve a série; resposta com `tmdb.tmdbId === 1409`, `season === 1`,
    `episode === 1`, `episodeName === 'Piloto'`.
  - `'filme: movie_results'`: `tmdb.tmdbKind === 'movie'`, temporada e episódio nulos.
  - `'endereço inteiro no parâmetro é lido'`: `GET /api/v1/tmdb/find/` + `encodeURIComponent('https://www.imdb.com/pt/title/tt1124373/')`
    pede `/3/find/tt1124373`.
  - `'nada encontrado: 404 com a mensagem do desenho'`: todas as listas vazias → status 404, `error.message === IMDB_UNKNOWN`.
  - `'sem credencial: 503'`: `make(f)` sem `apiKey` → 503 e `f` não chamado.
- [ ] **Passo 2:** `npx vitest run apps/api/test/catalog/tmdb-find.test.ts`; esperado: 404 da rota inexistente.
- [ ] **Passo 3:** `find` usa `get('/find/{id}', { external_source: 'imdb_id' })` (com cache, como `details`), escolhe
  `movie_results`, depois `tv_results`, depois `tv_episode_results`; o episódio monta `tmdb` com `details('tv', show_id)`
  reduzido aos campos de `TmdbResult`. A rota normaliza o parâmetro com `parseImdbId` antes de chamar.
- [ ] **Passo 4:** mesmo comando; esperado: passa.
- [ ] **Passo 5:** commit `feat(api): busca no TMDB pelo id do IMDb`.

### Tarefa 4: sugestão forçada e identificar o card

**Arquivos:**
- Modificar: `apps/api/src/catalog/incoming-store.ts`, `apps/api/src/catalog/incoming.ts`
- Teste: criar `apps/api/test/catalog/incoming-identify.test.ts` (molde de preparo: `incoming-torrent.test.ts`)

**Interfaces:**
- Consome: `TmdbClient.find` (Tarefa 3); `leadingEpisode`, `seasonFromText`, `parseMediaFilename` (shared).
- Produz:
  `suggestionFromMatch(match: ImdbMatch, filename: string, context: { text: string; season: number | null }): { suggestedKind: TitleKind; suggestion: Suggestion }`
  em `incoming-store.ts`. Regra (desenho, "Temporada e episódio quando o id é de série"): filme → `movie`, temporada e
  episódio nulos; episódio → `series`, os do `match`; série → `series`, episódio de `parseMediaFilename` ou
  `leadingEpisode`, temporada de `parseMediaFilename` (se achou `SxxEyy`/`1x02`), senão `context.season`, senão
  `seasonFromText(context.text)`, senão nula. `title`/`year` sempre do `match.tmdb`; `tmdb` = `match.tmdb`.

- [ ] **Passo 1: testes que falham**
  - `suggestionFromMatch` (unitário, no mesmo arquivo): série 1409 + `'01 - Pilot.mp4'` +
    `{ text: 'Sons of Anarchy  1ª Temporada (2008) BDRip', season: null }` → `{ suggestedKind: 'series', suggestion: { title: 'Filhos da Anarquia', year: 2008, season: 1, episode: 1, tmdb: <série> } }`;
    os 13 nomes do caso real saem com episódios 1 a 13; série + `'Show.S02E05.mkv'` com o mesmo `text` → temporada 2,
    episódio 5; episódio (`season: 1, episode: 1`) + `'Qualquer.mkv'` → 1 e 1; filme → `movie`, nulos.
  - `'identify regrava a sugestão e devolve o item com existing'`: item `01 - Pilot.mp4` vindo de torrent chamado
    "Sons of Anarchy  1ª Temporada (2008)", TMDB dublado devolvendo a série; com um título do acervo de `tmdbId` 1409,
    `POST /api/v1/incoming/:id/identify { imdbId: 'tt1124373' }` responde 200 com `suggestedKind: 'series'`,
    `suggestion.season: 1`, `suggestion.episode: 1` e `existing.titleId` = o título; a linha no banco tem a sugestão nova;
    a atividade do item tem `action: 'update'`.
  - `'identify com id que o TMDB não conhece não grava nada'`: 404 `IMDB_UNKNOWN`; sugestão do banco igual à de antes.
  - `'identify de item que sumiu durante a busca: 404 e nada gravado'`: o dublê do TMDB apaga a linha antes de
    responder; resposta 404; nenhuma linha recriada.
  - `'identify de item ocupado'` não existe na API (o "ocupado" é só da tela): sem teste.
- [ ] **Passo 2:** `npx vitest run apps/api/test/catalog/incoming-identify.test.ts`; esperado: falha de importação de
  `suggestionFromMatch`.
- [ ] **Passo 3:** a rota resolve com `ctx.tmdb.find`, lê o contexto (nome do torrent e pasta do arquivo, quando o item
  é de torrent; o nome do arquivo, senão), grava com `updateMany({ where: { id, path } })` (como a listagem), 404 se
  `count === 0`, registra a atividade e devolve o item montado pelo mesmo código da listagem (extrair de
  `listIncoming` uma função `itemsOf(rows)` que faz `existingFor` e `torrentsFor`).
- [ ] **Passo 4:** mesmo comando e `npx vitest run apps/api/test/catalog/incoming.test.ts`; esperado: passa.
- [ ] **Passo 5:** commit `feat(api): identificar um item da Entrada pelo id do IMDb`.

### Tarefa 5: id no torrent (coluna, início e entrega)

**Arquivos:**
- Modificar: `apps/api/prisma/schema.prisma` (`Torrent.identity Json?`), o derivado SQLite com
  `npm run db:gerar -w apps/api` e os clientes com `npm run db:cliente -w apps/api`
- Criar: `apps/api/prisma/mysql/migrations/0009_torrent_identidade/migration.sql` e
  `apps/api/prisma/sqlite/migrations/0009_torrent_identidade/migration.sql`, cada uma com o comentário de par, como a
  0008:

```sql
-- MySQL
ALTER TABLE `torrents` ADD COLUMN `identity` JSON NULL;
-- SQLite
ALTER TABLE "torrents" ADD COLUMN "identity" JSONB;
```

- Modificar: `apps/api/src/torrent/service.ts`, `apps/api/src/torrent/routes.ts`, `apps/api/src/torrent/plugin.ts`,
  `apps/api/src/catalog/plugin.ts` (opção `tmdb?: TmdbClient`, usada no lugar de criar), `apps/api/src/server.ts` (cria
  o cliente uma vez e passa aos dois plugins)
- Teste: `apps/api/test/db.migracao-0009.test.ts` (molde: `db.migracao-0008.test.ts`), `apps/api/test/torrent/service.test.ts`,
  `apps/api/test/torrent/delivery.test.ts`

**Interfaces:**
- Consome: `TmdbClient.find` (Tarefa 3), `suggestionFromMatch` (Tarefa 4).
- Produz: `TorrentService.start(id: number, fileIds: number[], actor: string, imdbId?: string)`;
  `TorrentServiceOptions.tmdb?: Pick<TmdbClient, 'find'>`; `identity` gravado como `ImdbMatch` com
  `episode: null` e `episodeName: null`.

- [ ] **Passo 1: testes que falham**
  - Migração: depois de 0001 a 0008 (a lista do teste 0008 mais `0006_torrent` e `0008_trailer_logo`), um torrent
    existente fica com `identity` nulo e aceita `'{"imdbId":"tt1124373"}'`.
  - `'start com imdbId grava a identidade e segue para a fila'`: dublê `find` devolvendo o episódio
    (`season: 1, episode: 1`); depois do start, `identity` tem `tmdb.tmdbId === 1409`, `season === 1`, `episode === null`.
  - `'start com id que não resolve não inicia'`: `find` lança 404 → o start lança, o torrent continua `choosing`, o motor
    não recebeu nada; o mesmo com `find` lançando `TMDB_UNAVAILABLE` (503).
  - `'start sem tmdb configurado e com imdbId: 503'`.
  - Entrega: torrent "Sons of Anarchy  1ª Temporada (2008) …" com `identity` da série e os 13 vídeos do caso real →
    13 itens com `suggestedKind: 'series'`, `suggestion.tmdb.tmdbId === 1409`, temporada 1, episódios 1 a 13; com
    `identity` de filme → todos `movie`, temporada e episódio nulos; sem `identity` → `suggestFromFilename`, como hoje
    (o teste de entrega que já existe continua passando sem mudança).
- [ ] **Passo 2:** `npx vitest run --no-file-parallelism apps/api/test/db.migracao-0009.test.ts apps/api/test/torrent/service.test.ts apps/api/test/torrent/delivery.test.ts`;
  esperado: falhas nos testes novos, os antigos passando.
- [ ] **Passo 3:** o start resolve o id antes da transação que muda o estado (falha não deixa rastro) e grava
  `identity` na mesma `updateMany` que leva a `queued`; a entrega troca `suggestFromFilename(name)` por
  `suggestionFromMatch(identity, name, { text, season: identity.season })` quando há identidade, com `text` = nome do
  torrent mais a pasta do arquivo (`path.posix.dirname(f.path)`; o `dirOf` do serviço é a pasta do torrent no disco,
  outra coisa).
- [ ] **Passo 4:** mesmo comando; depois `npm run check`; e a suíte no MariaDB local descartável
  (`TEST_DB_DRIVER=mysql`, 127.0.0.1:3307) só para a migração e os testes de torrent.
- [ ] **Passo 5:** commit `feat(api): id do IMDb no início do torrent, aplicado aos vídeos na entrega`.

### Tarefa 6: telas (card da fila e card do torrent)

**Arquivos:**
- Modificar: `apps/web/src/lib/entrada/IncomingRow.svelte`, `apps/web/src/lib/entrada/IncomingList.svelte`,
  `apps/web/src/routes/entrada/+page.svelte`, `apps/web/src/lib/torrent/TorrentCard.svelte`,
  `apps/web/src/lib/torrent/TorrentList.svelte`
- Teste: `apps/web/src/lib/torrent/TorrentCard.test.ts`; `apps/web/src/lib/entrada/incoming-view.test.ts` se a
  montagem da linha sair para lá

**Interfaces:**
- Consome: `routes.tmdbFind`, `routes.identifyIncoming`, `startTorrent.body.imdbId` (Tarefa 2); `parseImdbId` (Tarefa 1).
- Produz: `IncomingRow` ganha `onidentified: (item: IncomingFile) => void`; a página troca a linha pela montada com o
  mesmo caminho do `load` (extrair do `load` a montagem de uma linha, `buildRow(f)`, e usar nos dois).

- [ ] **Passo 1: testes que falham** (`TorrentCard.test.ts`, no molde dos que já existem):
  - `'id do IMDb no torrent mostra o título resolvido antes do Baixar'`: digitar `tt1124373` e sair do campo chama
    `tmdbFind` e mostra `Filhos da Anarquia (2008), série`.
  - `'Baixar envia o id'`: `onstart` recebe `(fileIds, 'tt1124373')`.
  - `'id inválido não chama a API e mostra a mensagem'`: `abc` mostra `IMDB_INVALID`, `tmdbFind` não chamado, "Baixar"
    ainda inicia sem id.
- [ ] **Passo 2:** `npx vitest run apps/web/src/lib/torrent/TorrentCard.test.ts`; esperado: falha nos três.
- [ ] **Passo 3:**
  - Torrent: campo "Id do IMDb (opcional)" no estado `choosing`, acima do rodapé; ao sair do campo ou Enter (sem
    enviar o formulário), valida com `parseImdbId` e consulta `tmdbFind`; resultado ou erro em linha; `onstart` passa
    a ser `(fileIds: number[], imdbId?: string) => void` e `TorrentList` o envia no corpo.
  - Card: primeiro bloco do formulário de "Revisar", campo "Id do IMDb" com o botão "Aplicar"; chama
    `identifyIncoming` e entrega o item a `onidentified`; erro em linha no padrão do card; desabilitado com o resto do
    `fieldset` quando ocupado.
- [ ] **Passo 4:** mesmo comando; depois `npm run check`; no modo de simulação (`dev:mock`), capturas em 1280 e 390 do
  card do torrent com o id resolvido e de um card da fila antes e depois de aplicar `tt1284388`.
- [ ] **Passo 5:** commit `feat(web): id do IMDb no card da fila e no torrent antes do Baixar`.

### Tarefa 7: documentação

**Arquivos:** `docs/features/torrent.md`, o documento das rotas da API em `docs/features/` (as duas rotas novas e o
`imdbId` do start), `docs/features/web-telas.md` (os dois campos), `CHANGELOG.md`.

- [ ] **Passo 1:** escrever as seções; conferir que nenhuma frase antiga diz que a sugestão só vem do nome do arquivo
  (`grep -rn "nome do arquivo" docs/features` acha 7 linhas em 5a0ca41; ler cada uma).
- [ ] **Passo 2:** commit `docs: id do IMDb forçado na Entrada`.

## Pronto quando

`npm run check` passa; a Tarefa 5 passou também no MariaDB local; no modo de simulação, o torrent mostra o título
resolvido e o card se corrige com `tt1284388`; uma revisão do ramo inteiro antes do merge.
