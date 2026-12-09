# Plano: mídia pelo servidor em Go

**Objetivo:** o vídeo passa a sair só por link assinado por pessoa e por vídeo, conferido pelo servidor de mídia em Go, instalado como peça própria; a API deixa de servir arquivo de mídia, repassa `/s/*` ao Go e revoga o link quando a sessão acaba.

**Arquitetura:** a API assina `/s/<token>/<playable>/<caminho>` (contrato v1 de `apps/media/contrato/token.md`, prefixo `<playable>/`, sessão = id da linha da sessão) onde hoje escreve `/media`; o master continua montado pela API, agora com o token na consulta (`?t=`), e as linhas dele apontam `/s/<o mesmo token>/...`. A rota `/s/*` da API repassa em fluxo ao endereço interno do Go (`MEDIA_URL`), que confere o token e lê o disco. Um "portão" (`MediaGate`) acompanha a saúde do Go pelo canal de controle, responde 503 com código próprio quando ele não está no ar, e reenvia as revogações quando o Go reinicia.

**Pilha:** Fastify 5.12.8 + Prisma 7 (SQLite nos testes), SvelteKit 5 (runes, SPA, simulado MSW), contratos Zod em `packages/shared`, Go 1.27.4 só com a biblioteca padrão em `apps/media`.

**Desenho (a autoridade):**

```
docs/design/2026-12-09-midia-pelo-servidor-go-design.md
```

Leia também `docs/design/2026-12-08-servidor-de-midia-design.md`, `apps/media/README.md`, `apps/media/contrato/token.md` e `apps/media/docs/medidas.md`. Molde deste plano: `docs/planos/2026-12-09-progresso-na-conta.md`.

**Conferido em:** 34a982b test(media): relógio dos testes de assinatura relativo a agora. A árvore estava em movimento (as tarefas 1, 2, 3a e 5 rodando no mesmo checkout); o que este plano cita com arquivo:linha foi lido em 8cbf706/34a982b, antes das mudanças delas. Quem executa uma tarefa daqui relê os arquivos que ela consome.

**Para quem executa:** as tarefas vão na ordem abaixo, e os passos usam `- [ ]`. Cada tarefa deixa `npm run check` verde sozinha (e `go test ./...` em `apps/media`, quando toca o Go) e termina num commit. Arquivo fora da lista **Files** da tarefa se reporta, não se edita. O CLAUDE.md da raiz descreve uma versão antiga do projeto: ignore a arquitetura dele.

## Tarefas, ordem e paralelismo

| Tarefa | Estado | Depende de | Pode rodar junto com |
|---|---|---|---|
| 1. Go: teste de revogação com o relógio relativo | em execução (commit 34a982b já no ramo) | — | — |
| 2. Servidor de mídia como peça (scripts em `apps/media`, serviço OpenRC, `.env.example` da peça, `npm run dev:media`) | em execução | — | — |
| 3a. Módulos `apps/api/src/mediaserver/` (`token.ts`, `config.ts`, `control.ts`) e ponta a ponta com o binário Go, sem ligar em rota | em execução | — | — |
| 5. `PUBLIC_URL` na API, `publicUrl` em `authMe`, uma função na web para os três links | em execução | — | — |
| 3b. A API liga a mídia: links, master com token, repasse `/s/*`, portão, `/media` removido, log sem token | detalhada aqui | 3a e 5 commitadas | 3c, 4, 6 |
| 3c. Simulado e fixtures da web com os links novos | detalhada aqui | — | 3b, 3d, 4, 6 |
| 3d. Revogação nos pontos em que a sessão acaba, reenvio quando o Go reinicia, master recusa sessão revogada | detalhada aqui | 3b commitada | 3c, 4, 6 |
| 4. Player: renova no 403, erro claro no 503; cast e miniaturas | detalhada aqui | — | 3b, 3c, 3d, 6 |
| 6. Documentação, roteiro de medida e roteiro do Chromecast | detalhada aqui | — (as frases conferem com o plano) | 3b, 3c, 3d, 4 |

Os arquivos de cada tarefa não se cruzam (blocos **Files**). Tarefas paralelas rodam cada uma na sua cópia de trabalho (worktree) a partir do mesmo commit, porque o `npm run check` de uma num checkout dividido vê as edições pela metade da outra; o orquestrador junta na ordem 3b → 3d e as outras em qualquer ordem. Nada se publica antes de todas: a seção "Implantação" é um roteiro para o dono aprovar.

## Regras de todas as tarefas

- Ramo `dev/plataforma` (já em uso). Não troque de ramo. A frente vai inteira para a produção: nada se publica pela metade.
- Commits sem atribuição de IA (sem `Co-Authored-By`, sem menção a ferramenta). `CLAUDE.md`, `.claude`, `AGENTS.md`, `.agents`, `.superpowers` e `.impeccable` nunca entram no git: `git add` sempre com os caminhos da tarefa, nunca `git add -A` ou `.`.
- Não ler arquivos `.env` (nenhum: `.env`, `.env.producao`, `.env.implantar`, `.env.bak-*`, o `.env` de `apps/media`).
- Não instalar dependências nem software. Nenhuma dependência nova nesta frente (o repasse usa `node:http`).
- Nunca rodar migração nem a API contra o banco de produção, e não acessar a produção. Quem executa não sobe servidor, banco nem o Go: os testes da API rodam em SQLite, com o "Go de mentira" (Task 3b) no lugar do Go. Medidas, fumaça e Chromecast são passos do orquestrador ("Depois das tarefas").
- `data/integracao` não se apaga.
- Fim de linha: CRLF na árvore, LF no índice (`i/lf w/crlf`), também nos `.go` e `.md`. `*.sh` e `scripts/unix/servico/*` ficam em LF na árvore (`.gitattributes`: `*.sh text eol=lf`). Arquivo novo nasce no fim de linha da regra; edição preserva o do arquivo. Conferir com `git ls-files --eol <arquivo>` depois do `git add`.
- Nenhum segredo (chave de assinatura, segredo de controle, token de link, token de sessão) em log, mensagem de erro, resposta, atividade, URL de exemplo ou documento. Exemplos usam texto fictício e marcado, como `<token>`.
- Textos, mensagens e comentários em português do Brasil, com acentos; identificadores em inglês.
- Teste primeiro: o teste falha, o código entra, o teste passa.

### Por onde mais este dado aparece

O token do link (e, com ele, a sessão que o emitiu). Tirado de busca por `mediaUrl`, `playableMediaUrls`, `masterUrl`, `toSubtitle`, `titleOut`, `posterUrl` e `/media` em `apps/api/src` e `apps/web/src` em 34a982b.

| Dado | Onde é gravado ou derivado | Forma | Quem pode ler |
|---|---|---|---|
| Token do link | `getPlayable` (`masterUrl`, `thumbsUrl`, `previewUrl`, `subtitleTracks[].vttUrl`, `title.posterUrl`), listas e título do catálogo (`previewUrl`, `posterUrl` de reserva) | URL `/s/<token>/<playable>/...` ou `...master.m3u8?t=<token>` | a sessão que pediu (as rotas pedem sessão). Quem recebe um link copiado o usa até vencer ou a sessão ser revogada (limite do desenho) |
| Token no master | corpo do master (Task 3b) | linhas `/s/<token>/...` | quem tem o token |
| Token no Chromecast | `castTo` manda o master absoluto com `?t=` | URL | o aparelho (é o desenho) |
| Atividade | `toSubtitle` e `titleOut` alimentam `before`/`after` (`media/service.ts:307`, `309`, `356`, `381`; `catalog/titles.ts:277`, `315`, `334`; `catalog/tmdb-refresh.ts:62-104`) | JSON | nunca: sem link, `vttUrl` e a reserva do pôster saem nulos (Task 3b: "atividade nunca guarda link assinado") |
| Log de pedidos da API | logger do Fastify (`app.ts:55`) | linha JSON com `req.url` | nunca: a URL registrada sai com o token trocado por `***` (Task 3b: "token e segredos fora do log e das respostas de erro") |
| Respostas de erro (403, 503, 400) | API | JSON | nunca o token nem o segredo (mesmo teste) |
| Salas (socket e REST) | `rooms/video.ts:27` | `posterUrl` só de `/images` | nunca recebeu `/media`: sem teste novo, a sala não monta endereço de mídia |
| Log e métricas do Go | `apps/media` | — | nunca (contrato, `token.md`: "Token e segredo nunca vão para log, métrica ou corpo de erro") |

## Decisões deste plano (o que o desenho deixou para quem constrói)

1. **Prefixo:** `MEDIA_PREFIX` (`packages/shared/src/api/prefixes.ts:7`) continua com o nome e passa a valer `'/s'`; `BACKEND_PREFIXES` o leva como hoje, e com isso o repasse do Vite (`apps/web/vite.config.ts:31-33`) passa a mandar `/s/` à API sem mudança. `/sala` e `/salas` continuam rotas do site (`isBackendPath` exige `/s` inteiro ou `/s/`).
2. **Master com token:** `masterPath(...)` (`packages/shared/src/api/upload.ts:26`) + `?t=<token>`. O endereço do master é sempre relativo à API; as linhas dele usam `MEDIA_PUBLIC_URL` quando preenchido.
3. **Variáveis da API:** as de 3a (`MEDIA_URL`, `MEDIA_CONTROL_URL`, `MEDIA_CONTROL_SECRET`, `MEDIA_KEY_ID`, `MEDIA_KEY`, `MEDIA_LINK_TTL_S`, `MEDIA_PUBLIC_URL`, lidas por `loadMediaConfig(env)`, nula sem configuração). Os nomes da peça Go são outros (`MEDIA_SIGNING_KEY`, `MEDIA_SIGNING_KEY_ID`, `MEDIA_CONTROL_TOKEN`): a tabela de correspondência está em "Implantação" e na documentação (Task 6).
4. **Validade:** `linkExpiry(nowS, ttlS) = Math.ceil((nowS + ttlS) / 3600) * 3600`, com `ttlS` = `MEDIA_LINK_TTL_S` (padrão de 3a; o desenho pede 6 h). Medido com `ttlS = 21600`: `1796817600 → 1796839200` (+21600 s) e `1796817601 → 1796842800` (+25199 s). A revogação vai até `agora + ttlS + 3600` (a maior validade possível).
5. **Sem configuração (`loadMediaConfig` nulo):** a API sobe, assina com uma chave aleatória de 32 bytes gerada na subida (só na memória, id `efemera`), e todo `/s/*` e todo master respondem 503 `MEDIA_UNAVAILABLE`; a saúde diz `unconfigured`. Assim `masterUrl` nulo continua querendo dizer "sem versão pronta" (`apps/web/src/lib/titulo/playable-state.ts:19`).
6. **503:** código novo `MEDIA_UNAVAILABLE` em `ErrorCode` (`packages/shared/src/api/errors.ts:3-5`), corpo `{ error: { code: 'MEDIA_UNAVAILABLE', message: 'O servidor de vídeo está fora do ar' } }`.
7. **Master sem token, ou token que não confere:** 403 `FORBIDDEN`, mensagem `Link de vídeo inválido ou vencido`, sem o token na resposta. A conferência do `t` é à mão (sem schema Zod), para nenhum detalhe de validação ecoar o valor.
8. **Portão (`MediaGate`), estados:** `unconfigured`, `unknown` (antes da primeira conferência), `up`, `down`, `key_mismatch` (a saúde do Go não lista `MEDIA_KEY_ID`), `dir_mismatch` (a sonda não volta). A conferência roda no `onReady`, a cada `MEDIA_HEALTH_INTERVAL_MS = 10_000` (temporizador `unref`, parado no `onClose`), com prazo `MEDIA_CONTROL_TIMEOUT_MS = 2_000`, e na hora em que um pedido chega com o estado diferente de `up` (uma conferência por vez; pedidos simultâneos esperam a mesma). Erro de conexão no repasse marca `down`.
9. **Sonda da mesma pasta:** só quando o host de `MEDIA_URL` é `127.0.0.1`, `localhost` ou `::1`, a cada passagem para `up`: a API grava `<DATA_DIR>/media/sonda/<uuid>.vtt` com `WEBVTT\n\nsonda <uuid>\n`, pede pelo Go com link de prefixo igual ao caminho, compara o corpo e apaga o arquivo. Diferente ou 404 → `dir_mismatch`.
10. **A pasta da API continua `DATA_DIR/media`** (`media/service.ts:105`). `MEDIA_DIR` na API fica fora: ver o afastamento 2.
11. **Saúde:** `routes.health.response` ganha `mediaServer: z.enum(['up', 'down', 'unknown', 'unconfigured', 'key_mismatch', 'dir_mismatch'])`.
12. **Repasse:** só `GET` (e o `HEAD` que o Fastify expõe sozinho), `config: { public: true }`. Vão ao Go: o método, o caminho como chegou, e os cabeçalhos `range`, `if-range`, `if-none-match`, `if-modified-since`, `accept-encoding` (o Go comprime `.m3u8` e `.vtt`). Voltam todos os cabeçalhos menos os de salto (`connection`, `keep-alive`, `transfer-encoding`, `upgrade`, `proxy-authenticate`, `proxy-authorization`, `te`, `trailer`). Corpo pelo `reply.send(<resposta do Go>)`: no Fastify 5.12.8, quando o cliente fecha antes do fim, `sendStream` destrói o fluxo de origem (`node_modules/fastify/lib/reply.js:866-881`), o que fecha o pedido ao Go. Um `http.Agent({ keepAlive: true })` só.
13. **Revogação, a fila é o banco:** sem fila na memória. Toda passagem do portão para `up` reenvia ao Go as sessões com `revokedAt` nas últimas `ttlS + 3600` s, com `ate = revokedAt + ttlS + 3600`. Revogar com o Go fora não perde nada: ao voltar, o reenvio cobre. O master confere a sessão no banco (afastamento 1).
14. **Log:** `redactMediaToken(url)` troca o segmento depois de `/s/` e o valor de `t=` por `***`; vira o `serializers.req` do logger do Fastify em `app.ts`.

## Onde o desenho se contradiz ou se afasta do código (e como fica)

1. **"Memória da API para o master".** O desenho manda guardar as revogações na memória da API e refazê-la na subida. O master é pedido uma vez por reprodução; ler a sessão no banco ali é a mesma regra, sem estado para manter em dia, e cobre também o `npm run admin:repor` (outro processo, `apps/api/scripts/admin-repor.ts`), que o desenho lista como limite. Fica: o master recusa (403) token cuja sessão não existe ou tem `revokedAt` (Task 3d).
2. **`MEDIA_DIR` no `.env` da API.** O desenho a lista com padrão `DATA_DIR/media`, "como hoje". A configuração da API (`apps/api/src/config.ts`) está com a Task 5 e a de mídia com a 3a; nada desta frente precisa trocar a pasta. Fica: a API continua em `DATA_DIR/media`, e o `MEDIA_DIR` da peça aponta para lá (Implantação). A variável entra com a frente do trabalhador.
3. **Nomes das variáveis.** O desenho escreve `MEDIA_CONTROL_TOKEN`, `MEDIA_SIGNING_KEY` e `MEDIA_SIGNING_KEY_ID` para a API; a 3a, em execução, usa `MEDIA_CONTROL_SECRET`, `MEDIA_KEY` e `MEDIA_KEY_ID` (o desenho deixou os nomes a quem constrói). A peça Go mantém os dela. Fica: a tabela de correspondência (Implantação, Task 6), e o roteiro confere que o script de configurar da peça (Task 2) imprime os nomes da API.
4. **`vttUrl` nas respostas de escrita e a reserva do pôster em `titleOut`.** As duas saem pela mesma função que grava a atividade, e um link assinado ali poria o token no histórico. Fica: sem link, `vttUrl` (respostas de `updateSubtitleTrack`, `addSubtitle`, e a atividade) e o pôster de reserva de `titleOut` saem nulos; leitura (`getPlayable`, listas, título) traz o link. Nenhuma tela usa `vttUrl` hoje (desenho, "O que a web pede").
5. **Revogação na fila da API.** O desenho põe a revogação pedida com o Go fora "na fila da API". Fica: a fila é o banco (decisão 13), sem estado na memória que um reinício da API perderia.
6. **Frases que a 3b torna falsas.** Pela regra do projeto, a frase falsa vai no commit que a torna falsa; para as tarefas rodarem em paralelo, os documentos ficam todos com a Task 6, e a frente só se publica inteira.
7. **Revisão que o desenho pede no master ("a API sabe da saúde do Go").** O texto do master não depende do Go, mas o desenho manda 503 nele também. Fica como o desenho: token inválido → 403 primeiro; token bom com o Go fora → 503.

## Pontos de atenção da revisão

1. Chromecast pelo túnel: o master vai absoluto na origem da aba, com `?t=`, e as linhas relativas `/s/...` herdam essa origem. Teste: Task 3b, "com token e sem cookie, o master responde e cada linha aponta /s/<o mesmo token>/…"; conferência num aparelho de verdade no roteiro da Task 6.
2. Atrás do repasse todo mundo chega ao Go de `127.0.0.1`: o teto `MEDIA_MAX_CONN_POR_IP` da peça tem de subir (Implantação, passo de conferir).
3. O Go reinicia entre duas conferências: até a próxima (10 s), uma sessão revogada volta a tocar (limite do desenho). Teste: Task 3d, "o Go reinicia e esquece…".
4. Pausa mais longa que a validade: o player relê o detalhe e retoma. Teste: Task 4, "403 renova uma vez…".
5. Token em linha de log que não é a de pedido (fluxo cortado, erro do Fastify). Teste: Task 3b, "token e segredos fora do log…", com um pedido abortado no meio.

## Comandos

- Um arquivo de teste: `npx vitest run apps/api/test/auth.rotas.test.ts` (forma do plano anterior, rodada em a74cba5); vários: liste os arquivos; um teste: `-t "<começo do nome>"`. Da web: `npx vitest run apps/web/src/lib/player`.
- Tudo: `npm run check` (tsc + svelte-check + eslint + vitest). Não deu para medir a linha de base em 34a982b: a árvore tinha as edições da Task 5 pela metade (`tsc` acusou `PUBLIC_URL` em `apps/api/test/db.config-teste.test.ts:124`). Esperado ao fim de cada tarefa: saída 0, `0 ERRORS`, nenhum arquivo de teste falhando.
- Go: `cd apps/media && go test ./...` (Go 1.27.4 nesta máquina; antes da Task 1, `TestRevogarComTokenNoCache` falhava, medido em 8cbf706).

---

### Task 1: Go, o teste de revogação com o relógio relativo

Em execução (commit 34a982b). Sem detalhe aqui.

### Task 2: Servidor de mídia como peça

Em execução: scripts de instalar, configurar e implantar em `apps/media`, serviço OpenRC `friend-cine-media`, `.env.example` da peça, `npm run dev:media` (o Go no desenvolvimento, com segredos gerados para o dev). Sem detalhe aqui.

### Task 3a: Módulos do servidor de mídia na API

Em execução: `apps/api/src/mediaserver/token.ts` (assinar e conferir, contra `apps/media/contrato/vetores.json`), `config.ts` (`loadMediaConfig(env)`), `control.ts` (saúde, chaves, revogar), teste de ponta a ponta com o binário Go. Não liga em rota. Sem detalhe aqui.

---

### Task 3b: A API liga a mídia (links, master com token, repasse, portão, `/media` removido, log sem token)

**Files:**
- Create: `apps/api/src/mediaserver/links.ts`, `apps/api/src/mediaserver/gate.ts`, `apps/api/src/mediaserver/proxy.ts`
- Create (testes): `apps/api/test/mediaserver.go-de-mentira.ts`, `apps/api/test/mediaserver.links.test.ts`, `apps/api/test/mediaserver.proxy.test.ts`, `apps/api/test/mediaserver.gate.test.ts`, `apps/api/test/mediaserver.master.test.ts`
- Modify: `apps/api/src/media/hls.ts` (sai `mediaUrl`, `hls.ts:42`; `buildMaster` recebe a função de endereço), `apps/api/src/media/plugin.ts` (sai o `@fastify/static` de `/media`, `plugin.ts:31-51`; os masters, `plugin.ts:53-61`, com token), `apps/api/src/media/service.ts` (`getPlayable`, `master`, `toSubtitle`, `masterUrl`; linhas 401-466, 927-946)
- Modify: `apps/api/src/catalog/mappers.ts` (`playableMediaUrls`, linhas 108-112), `apps/api/src/catalog/titles.ts` (`mediaOfTitle`, `titleOut`, `toListItems` e as leituras das linhas 139-153, 210, 238, 250, 259, 392), `apps/api/src/catalog/collections.ts` (linha 394)
- Modify: `apps/api/src/auth/guard.ts` (linha 108), `apps/api/src/app.ts`, `apps/api/src/server.ts`, `apps/api/src/index.ts`, `apps/api/src/routes/health.ts`
- Modify (se a capacidade faltar no arquivo da 3a): `apps/api/src/mediaserver/token.ts`, `apps/api/src/mediaserver/control.ts`
- Modify: `packages/shared/src/api/prefixes.ts`, `packages/shared/src/api/errors.ts`, `packages/shared/src/api/routes.ts` (só `health`), `packages/shared/test/contracts.test.ts`
- Modify (ajudantes de teste, para aceitar `media`): `apps/api/test/auth.helpers.ts` (`makeAuthApp`), `apps/api/test/media/fixtures.ts` (`openMedia`, `setupMedia`)
- Modify (testes de hoje que a mudança atravessa): `apps/api/test/auth.rotas.test.ts`, `apps/api/test/app.test.ts`, `apps/api/test/media/plan.test.ts`, `apps/api/test/media/pipeline.test.ts`, `apps/api/test/media/playable.test.ts`, `apps/api/test/media/subtitles-upload.test.ts`, `apps/api/test/catalog/titles.test.ts`, e os de `health` que fazem `toEqual` da resposta inteira (busca no Step 1)
- Modify (o mínimo da web para o check): `apps/web/src/mocks/handlers.ts` (o `health` simulado ganha `mediaServer: 'up'`; o `vttUrl` da linha 762 passa a `` `${MEDIA_PREFIX}/simulado/demo/subs/pt.vtt` ``)

**Interfaces:**
- Consumes (3a, "como estiverem no arquivo na hora de executar"): leia `apps/api/src/mediaserver/{token,config,control}.ts` e use os exports deles. Esta tarefa precisa de: (a) assinar um token com `k`, `e`, `p`, `s` (carga na ordem `v,k,e,p,s,m`); (b) conferir `token` contra `caminho` num instante dado, devolvendo o motivo do contrato (`ok`, `formato`, `versao`, `chave`, `assinatura`, `vencido`, `prefixo`, `modo`, `revogado`) e a sessão `s`; (c) `loadMediaConfig(env)` → a configuração ou `null`; (d) do controle: a saúde (`chaves`, `no_ar_segundos`) e revogar (`sessao`, `ate`). O que faltar, acrescente no arquivo de 3a, com teste no `mediaserver.token.test.ts` dela. Chame a configuração de `MediaConfig` abaixo.
- Consumes (Task 5): nada além de `apps/api/src/config.ts` e `routes.ts` já com as mudanças dela (esta tarefa começa com a 5 commitada).
- Produces (`links.ts`):
  - `linkExpiry(nowS: number, ttlS: number): number` (decisão 4) e `redactMediaToken(url: string): string` (decisão 14).
  - `type MediaLink = { token(playableId: number): string; url(rel: string): string; master(s: { id: number; playableId: number; role: string }): string }`. `url` deriva o vídeo do primeiro segmento de `rel` (inteiro positivo, senão lança `Error('Caminho de mídia fora de um vídeo')`), guarda um token por vídeo dentro do mesmo `MediaLink`, e devolve `${base}/s/${token}/${rel}` (`base` = `MEDIA_PUBLIC_URL` sem a barra final, ou `''`). `master` devolve `masterPath(s.playableId, s.role === 'original' ? undefined : s.id) + '?t=' + token`.
  - `createMediaLinks(o: { keyId: string; key: Buffer; ttlS: number; publicUrl: string | null; now?: () => number }): { forSession(sessionId: number): MediaLink; lines(token: string): (rel: string) => string }` (`lines`: para o master, reusa o token recebido).
- Produces (`gate.ts`):
  - `type MediaState = 'unconfigured' | 'unknown' | 'up' | 'down' | 'key_mismatch' | 'dir_mismatch'`; `MEDIA_HEALTH_INTERVAL_MS = 10_000`; `MEDIA_CONTROL_TIMEOUT_MS = 2_000`.
  - `createMediaGate(o: { config: MediaConfig | null; db: Db; mediaDir: string; log: FastifyBaseLogger; now?: () => number }): MediaGate`.
  - `interface MediaGate { readonly state: MediaState; readonly config: MediaConfig | null; readonly links: ReturnType<typeof createMediaLinks>; readonly keyId: string; check(): Promise<MediaState>; ensureUp(): Promise<boolean>; markDown(): void; onReconnect(fn: () => Promise<void>): void; start(): void; stop(): void }`. `onReconnect`: chamada a cada passagem para `up`, antes de o estado virar `up` (a 3d registra o reenvio). `ensureUp`: `true` se `up`; senão roda (ou espera) `check()`.
  - Fastify: `app.mediaGate: MediaGate` (decorado em `buildApp`; `start` no `onReady`, `stop` no `onClose`).
- Produces (`proxy.ts`): `mediaProxyRoutes(app: FastifyInstance): void` (rota `GET /s/*`, registrada em `buildApp`).
- Produces (API): `BuildAppOptions.media?: MediaConfig | null` e `ServerOptions.media?: MediaConfig | null` (omitido = `null`); `index.ts` passa `loadMediaConfig(process.env)`. `MediaService.getPlayable(id: number, link: MediaLink)`; `MediaService.master(playableId: number, sourceId: number | undefined, token: string)`; `buildMaster(versions, audio, subs, url: (rel: string) => string)`; `playableMediaUrls(source, link: MediaLink | null)`; `toListItems(tx, rows, link: MediaLink | null)`. Sai `mediaUrl`.
- Produces (shared): `MEDIA_PREFIX = '/s'`; `ErrorCode` com `'MEDIA_UNAVAILABLE'`; `routes.health.response` com `mediaServer` (decisão 11).
- Produces (testes): `startFakeGo(o: { keyId: string; key: Buffer; dir: string; controlSecret: string }): Promise<FakeGo>` em `mediaserver.go-de-mentira.ts`, com `url` (dados e controle no mesmo endereço), `requests: { method: string; path: string; headers: IncomingHttpHeaders }[]`, `revoked: Map<string, number>`, `aborted: boolean`, `forget()` (zera o tempo no ar e as revogações, como um reinício), `stop()`, `start()` (mesma porta), `keys: string[]` (o que a saúde lista; padrão `[keyId]`). Comportamento: `/controle/*` exige `Authorization: Bearer <controlSecret>` (401 sem); `GET /controle/saude` → `{ versao: 'mentira', no_ar_segundos, disco_livre_bytes: null, midia_acessivel: true, chaves: keys }`; `POST /controle/revogar` grava em `revoked`; `GET|HEAD /s/<token>/<rel>` confere com o conferidor de 3a e com `revoked` (403 `proibido\n`), e serve `dir/<rel>` com `Accept-Ranges: bytes`, `ETag: "mentira"`, `Cache-Control` do Go, 206 com `Content-Range` para `Range: bytes=a-b`, 304 para `If-None-Match: "mentira"`; `rel` terminado em `lento.bin` manda 64 KiB, espera `release()` e só então o resto, marcando `aborted = true` se o pedido fechar antes. A 3d importa este ajudante.

- [ ] **Step 1: Ache os testes que a mudança atravessa.** Rode no código de hoje e guarde as listas (cada achado é ajustado no Step 5):

```bash
grep -rn "'/media\|\`/media\|MEDIA_PREFIX\|mediaUrl\|playableMediaUrls\|masterUrl\|vttUrl" apps/api/test packages/shared/test
grep -rnE "health.*toEqual|toEqual\(\{ *status: 'ok'" apps/api/test apps/web/src
```

Em 34a982b a primeira acha linhas em `app.test.ts` (1, 53, 132, 137), `auth.rotas.test.ts` (31, 193-194), `catalog/titles.test.ts` (267, 278, 295, 325), `media/pipeline.test.ts` (39, 50, 151, 158), `media/plan.test.ts` (219, 220, 226), `media/playable.test.ts` (9, 23, 56, 57), `media/subtitles-upload.test.ts` (25, 33-160) e `packages/shared/test/contracts.test.ts` (4, 204, 206, 254-264), além de `entities.test.ts` (66, 90, 96; só exemplos de `z.string()`, não mudam).

- [ ] **Step 2: Escreva o Go de mentira e os testes novos.** Molde de app: `makeAuthApp` (`test/auth.helpers.ts:18`) e `setupMedia` (`test/media/fixtures.ts:103`), que passam a aceitar `media` (a configuração apontando para o Go de mentira, `MEDIA_LINK_TTL_S` de 6 h). Segredos de teste fictícios e marcados (`'chave-ficticia-de-teste-da-midia-0001'`, 37 bytes). `K` é o token tirado de um link da própria API; `vencido`, `adulterado` (um caractere trocado na assinatura) e `outroVideo` (assinado para `13/`) são montados com o assinador de 3a.

```ts
// mediaserver.links.test.ts
it('validade arredondada para cima até a hora cheia, entre 6 e 7 horas', () => {
  expect(linkExpiry(1796817600, 21600)).toBe(1796839200);
  expect(linkExpiry(1796817601, 21600)).toBe(1796842800);
});
it('link relativo sem MEDIA_PUBLIC_URL e absoluto com ele, sem barra dobrada', () => {
  expect(rel.forSession(7).url('12/1/thumbs/thumbs.vtt')).toMatch(/^\/s\/[A-Za-z0-9_-]+\.[A-Za-z0-9_-]{43}\/12\/1\/thumbs\/thumbs\.vtt$/);
  expect(abs.forSession(7).url('12/1/poster.jpg')).toMatch(/^https:\/\/midia\.exemplo\.test\/s\/[^/]+\/12\/1\/poster\.jpg$/);
});
it('o token cobre só o vídeo dele, leva a sessão e vence', () => { /* conferir(K,'12/1/a.m4s',agora) ok com sessão '7'; '13/1/a.m4s' prefixo; no instante da validade, vencido */ });
it('o mesmo link a hora inteira', () => { /* agora e agora+1799 dentro da mesma hora cheia: urls iguais */ });
it('caminho fora de um vídeo não vira link', () => { /* url('sonda.vtt') e url('../1/a') lançam */ });
it('o master leva o token na consulta e continua relativo à API', () => {
  expect(abs.forSession(7).master({ id: 3, playableId: 12, role: 'original' })).toMatch(/^\/api\/v1\/playables\/12\/master\.m3u8\?t=[A-Za-z0-9_.-]+$/);
  expect(abs.forSession(7).master({ id: 3, playableId: 12, role: 'custom' })).toMatch(/^\/api\/v1\/playables\/12\/sources\/3\/master\.m3u8\?t=/);
});
it('redactMediaToken tira o token do caminho e da consulta', () => {
  expect(redactMediaToken('/s/abc.def/12/a.m4s')).toBe('/s/***/12/a.m4s');
  expect(redactMediaToken('/api/v1/playables/12/master.m3u8?t=abc.def&x=1')).toBe('/api/v1/playables/12/master.m3u8?t=***&x=1');
});

// mediaserver.master.test.ts (Go de mentira no ar)
it('detalhe do vídeo: 401 sem sessão; com sessão, master com ?t= e miniaturas, prévia e legendas assinadas para este vídeo', async () => {
  expect((await app.inject(`/api/v1/playables/${p}`)).statusCode).toBe(401);
  const d = (await app.inject({ url: `/api/v1/playables/${p}`, headers: s.headers })).json();
  expect(d.sources[0].masterUrl).toMatch(new RegExp(`^/api/v1/playables/${p}/master\\.m3u8\\?t=[A-Za-z0-9_.-]+$`));
  for (const u of [d.sources[0].thumbsUrl, d.sources[0].previewUrl, d.subtitleTracks[0].vttUrl]) expect(u).toMatch(new RegExp(`^/s/[^/]+/${p}/`));
});
it('com token e sem cookie, o master responde e cada linha aponta /s/<o mesmo token>/…', async () => {
  const r = await app.inject(masterUrl); // sem headers: é o pedido do Chromecast
  expect(r.statusCode).toBe(200);
  const linhas = r.body.split('\n').filter((l) => l.includes('URI="') || (l && !l.startsWith('#')));
  expect(linhas.length).toBeGreaterThan(0);
  for (const l of linhas) expect(l).toContain(`/s/${K}/${p}/`);
});
it('MEDIA_PUBLIC_URL preenchido: as linhas do master e os links do detalhe ficam absolutos; o master continua relativo', async () => { /* 'https://midia.exemplo.test/s/' nas linhas e no thumbsUrl; masterUrl começa com '/api/v1/' */ });
it('sem token, vencido, adulterado ou de outro vídeo: 403 e nada do master', async () => {
  for (const t of ['', vencido, adulterado, outroVideo]) {
    const r = await app.inject(`/api/v1/playables/${p}/master.m3u8${t ? `?t=${t}` : ''}`);
    expect(r.statusCode).toBe(403);
    expect(r.body).not.toContain('#EXTM3U');
  }
});
it('o token de um vídeo não abre o master do outro', async () => { /* masterUrl do vídeo p com o caminho do vídeo q → 403 */ });
it('Go fora: o master com token bom dá 503 MEDIA_UNAVAILABLE', async () => { /* go.stop(); json().error.code === 'MEDIA_UNAVAILABLE' */ });
it('atividade nunca guarda link assinado: a legenda enviada e o título editado gravam vttUrl e pôster de reserva nulos', async () => {
  // envia uma legenda e edita o título (sem pôster do TMDB, com pôster de quadro)
  const acts = await db.activity.findMany();
  expect(JSON.stringify(acts.map((a) => [a.before, a.after]))).not.toMatch(/\/s\/|\?t=/);
});
it('listas e título trazem a prévia assinada', async () => { /* GET /api/v1/titles com sessão: previewUrl casa ^/s/[^/]+/<p>/ */ });

// mediaserver.proxy.test.ts (app escutando em porta 0 e fetch de verdade, para fluxo e cancelamento)
it('Range atravessa: 206 com Content-Range, Accept-Ranges, ETag e Cache-Control do Go', async () => {
  const r = await fetch(`${base}/s/${K}/${p}/1/video/seg-00000.m4s`, { headers: { range: 'bytes=0-99' } });
  expect(r.status).toBe(206);
  expect([r.headers.get('content-range'), r.headers.get('accept-ranges'), r.headers.get('etag')]).toEqual([`bytes 0-99/${tamanho}`, 'bytes', '"mentira"']);
  expect((await r.arrayBuffer()).byteLength).toBe(100);
  expect(go.requests.at(-1)!.headers.range).toBe('bytes=0-99');
});
it('HEAD atravessa sem corpo e com o tamanho do arquivo', async () => { /* status 200, content-length === String(tamanho), corpo vazio, go.requests.at(-1).method === 'HEAD' */ });
it('If-None-Match vai ao Go e o 304 volta', async () => { /* 304; go.requests.at(-1).headers['if-none-match'] === '"mentira"' */ });
it('corpo em fluxo: o primeiro pedaço chega antes de o Go terminar', async () => {
  const r = await fetch(`${base}/s/${K}/${p}/lento.bin`);
  const leitor = r.body!.getReader();
  expect((await leitor.read()).value!.byteLength).toBeGreaterThan(0);
  expect(go.finished).toBe(false); // o Go ainda segura o resto
  go.release();
});
it('o cliente que desiste derruba o pedido ao Go', async () => {
  const ac = new AbortController();
  const r = await fetch(`${base}/s/${K}/${p}/lento.bin`, { signal: ac.signal });
  await r.body!.getReader().read();
  ac.abort();
  await vi.waitFor(() => expect(go.aborted).toBe(true), { timeout: 2000 });
});
it('token vencido, adulterado, de outro caminho ou revogado no Go: 403 como veio, sem byte do arquivo', async () => {
  for (const t of [vencido, adulterado, outroVideo]) {
    const r = await fetch(`${base}/s/${t}/${p}/1/video/seg-00000.m4s`);
    expect([r.status, await r.text()]).toEqual([403, 'proibido\n']);
  }
});
it('Go fora: 503 MEDIA_UNAVAILABLE, sem tentar o disco, mesmo com o arquivo na pasta da API', async () => {
  await go.stop();
  const r = await fetch(`${base}/s/${K}/${p}/1/video/seg-00000.m4s`);
  expect(r.status).toBe(503);
  expect(await r.json()).toEqual({ error: { code: 'MEDIA_UNAVAILABLE', message: 'O servidor de vídeo está fora do ar' } });
});
it('sem configuração de mídia: 503 e nenhum pedido sai', async () => { /* app sem media: /s/x → 503 MEDIA_UNAVAILABLE */ });
it('/media deixou de existir: um arquivo que existe na pasta dá 404 e o corpo não é ele', async () => {
  const r = await app.inject(`/media/${p}/1/video/seg-00000.m4s`);
  expect(r.statusCode).toBe(404);
  expect(r.rawPayload.equals(bytesDoSegmento)).toBe(false);
});
it('token e segredos fora do log e das respostas de erro', async () => {
  // app com logStream e LOG_LEVEL 'info'; pedidos: /s/K/... (200), um abortado no meio (lento.bin), o master com ?t=K, o master com ?t=<K adulterado>, e /s/K/... com o Go fora (503)
  const tudo = linhas.join('\n') + corpos.join('\n');
  for (const segredo of [K, adulterado, CHAVE, SEGREDO_CONTROLE]) expect(tudo).not.toContain(segredo);
  expect(linhas.join('\n')).toContain('/s/***/'); // a troca aconteceu
});

// mediaserver.gate.test.ts
it('na subida: Go no ar, com a chave e a mesma pasta → up, e a saúde da API diz up', async () => { /* GET /api/v1/health → mediaServer 'up'; a sonda saiu da pasta (readdir de <DATA_DIR>/media/sonda vazio) */ });
it('chave com outro id → key_mismatch, e o vídeo responde 503', async () => { /* go.keys = ['9'] */ });
it('Go noutra pasta → dir_mismatch', async () => { /* Go de mentira com dir diferente: a sonda dá 404 */ });
it('sem configuração → unconfigured, e nenhum pedido ao controle', async () => {});
it('Go cai: o repasse dá 503 e marca down; volta: o próximo pedido confere a saúde antes de repassar e passa', async () => {
  await go.stop();
  expect((await fetch(seg)).status).toBe(503);
  expect(app.mediaGate.state).toBe('down');
  await go.start();
  expect((await fetch(seg)).status).toBe(200);
  const ordem = go.requests.map((r) => r.path.startsWith('/controle/saude') ? 'saude' : r.path.startsWith('/s/') ? 's' : 'outro');
  expect(ordem.slice(-2)).toEqual(['saude', 's']);
});
```

- [ ] **Step 3: Rode e veja falhar.** Run: `npx vitest run apps/api/test/mediaserver.links.test.ts apps/api/test/mediaserver.master.test.ts apps/api/test/mediaserver.proxy.test.ts apps/api/test/mediaserver.gate.test.ts`. Expected (previsão, não medida: os módulos não existem): todos falham no import de `links.ts`, `gate.ts` e `proxy.ts`. Crie antes os três com os nomes vazios (funções que devolvem `''` ou `null`, rota não registrada) e rode de novo: tudo falha pela afirmação; "/media deixou de existir" falha porque o estático ainda responde 200, e "sem configuração: 503" porque `/s/x` ainda é rota do site (404). Se algum passar contra o vazio, anote-o com a mutação que o derruba.

- [ ] **Step 4: Implemente**, nos arquivos e com os nomes de **Interfaces**:
  - `links.ts`, `gate.ts` e `proxy.ts` pelas decisões 4, 5, 8, 9, 12 e 14. O repasse: `if (!(await gate.ensureUp())) → 503`; erro de conexão (`ECONNREFUSED`, `ECONNRESET` antes da resposta, prazo) → `gate.markDown()` e 503; nunca registra a URL, só `err.code`.
  - `app.ts`: `serializers.req` com `redactMediaToken`; decora `mediaGate` com a configuração de `BuildAppOptions.media ?? null` e `mediaDir = path.join(config.DATA_DIR, 'media')`; registra `mediaProxyRoutes(app)`. `server.ts` e `index.ts` passam `media`.
  - `guard.ts:108`: o cookie não é lido em `` `${MEDIA_PREFIX}/` `` (no lugar de `'/media/'`).
  - `plugin.ts`: sai o bloco do estático (linhas 31-51; o `mkdirSync` da linha 31 continua, a conversão grava ali); os dois masters leem `req.query.t` à mão: não confere → 403 (decisão 7); `gate.ensureUp()` falso → 503; senão `media.master(id, sourceId, t)`. `getPlayable` recebe `app.mediaGate.links.forSession(requireSession(req).sessionId)`.
  - `service.ts`: `toSubtitle(s, link: MediaLink | null)` (nulo nas escritas e na atividade); `getPlayable(id, link)` usa `link.url` no pôster, miniaturas, prévia e legendas e `link.master(s)` no `masterUrl`; `master(..., token)` passa `gate.links.lines(token)` a `buildMaster`. O `masterUrl` exportado (`service.ts:943`) sai.
  - Catálogo: `playableMediaUrls(source, link)` devolve nulos sem link; `titleOut` usa `null`; `toListItems` e as leituras de `titles.ts` e `collections.ts:394` recebem o link da sessão do pedido.
  - `routes/health.ts`: `mediaServer: app.mediaGate.state`.
  - Shared: `MEDIA_PREFIX = '/s'` (o comentário de `prefixes.ts:3-5` passa a dizer que a mídia sai por link assinado em `/s/<token>/`), `'MEDIA_UNAVAILABLE'` no fim da lista de `ErrorCode`, `mediaServer` em `health`.

- [ ] **Step 5: Ajuste os testes de hoje** (a lista do Step 1):
  - `auth.rotas.test.ts`: em `PUBLICAS`, `'GET /media/*', 'HEAD /media/*'` dão lugar a `'GET /s/*', 'HEAD /s/*'`; o comentário das linhas 29-32 diz "os dois `master.m3u8` e `/s/*` (link assinado: sem cookie, com token)". O teste "/media/* e o master seguem abertos sem sessão" vira "sem token, /s/* e os dois masters nunca respondem 200, e /media/* deixou de existir": `/s/x` → 503 (sem configuração de mídia nesse app), os dois masters sem `t` → 403, `/media/nada.ts` → 404. O nome do primeiro teste troca `/media/*` por `/s/*`.
  - `app.test.ts`: a linha 53 passa a `/s/x/1/a.m4s` com cookie → 503 (a rota existe e é pública; o cookie não é lido), com o comentário dizendo isso; na lista do SPA (linha 137) entram `'/sala/1'` e `'/salas'`.
  - `media/plan.test.ts`: `buildMaster(..., (rel) => `/s/K/${rel}`)` e as três afirmações das linhas 219, 220 e 226 com `/s/K/1/2/...` no lugar de `/media/1/2/...`.
  - `media/pipeline.test.ts`: linha 39, `masterUrl` casa `^/api/v1/playables/<id>/master\.m3u8\?t=`; linha 50, `vttUrl` casa `^/s/[^/]+/.*\.vtt$`; o teste "estático de /media…" (linhas 150-160) sai, coberto por "Range atravessa…", "/media deixou de existir…" e pelo confinamento do Go (`servir/caminho.go`, `TestPontaAPonta`).
  - `media/playable.test.ts:57`: `toMatch` do `masterUrl` com `?t=`, e `null` como hoje.
  - `media/subtitles-upload.test.ts`: o arquivo da legenda se acha por `vttPath` lido do banco (`subtitleTrack.findUniqueOrThrow`), não por `s.vttUrl`; as afirmações das linhas 33 e 82 passam a `expect(s.vttUrl).toBeNull()` e `expect(row.vttPath).toMatch(new RegExp(`^${playableId}/legendas/[0-9a-f-]+\\.vtt$`))`.
  - `catalog/titles.test.ts` (267, 278, 295, 325): `posterUrl` e `previewUrl` casam `^/s/[^/]+/<playable>/<source>/(poster\.jpg|preview\.mp4)$`.
  - `packages/shared/test/contracts.test.ts`: `MEDIA_PREFIX` é `'/s'` e `BACKEND_PREFIXES` é `['/api', '/s', '/images', '/uploads', '/socket.io']`; o exemplo da linha 258 pode ficar (só exemplo de `z.string()`).
  - Os `toEqual` da saúde achados no Step 1 ganham `mediaServer`.

- [ ] **Step 6: Rode e veja passar.** Run: o comando do Step 3 e os arquivos do Step 5, depois `npm run check`. Expected: todos passam; saída 0.

- [ ] **Step 7: Confira as buscas.** `grep -rn "mediaUrl\|fastifyStatic" apps/api/src/media` → hoje 11 linhas (`hls.ts:42`, `111`, `115`, `126`; `service.ts:23`, `423`, `431`, `432`, `931`; `plugin.ts:2`, `38`); depois → nada. `grep -rn "'/media/'" apps/api/src` → hoje 1 (`guard.ts:108`); depois → nada.

- [ ] **Step 8: Commit.** Confira `git status --short` (nada de `CLAUDE.md`, `.claude`, `AGENTS.md`, `.agents`, `.superpowers`, `.impeccable`, `.env*`).

```bash
git add -- apps/api/src apps/api/test packages/shared/src/api packages/shared/test/contracts.test.ts apps/web/src/mocks/handlers.ts
git commit -m "feat(api): vídeo por link assinado, repassado ao servidor de mídia; /media removido"
```

---

### Task 3c: Simulado e fixtures da web com os links novos

**Files:**
- Modify: `apps/web/src/mocks/fixtures.ts` (linhas 2-18 e as que usam `DEMO`), `apps/web/src/mocks/fixtures.test.ts` (linhas 1 e 41-43), `apps/web/vite.mock.ts` (o casamento de `/media` e `/images`)
- Create: `apps/web/vite.mock.test.ts`

**Interfaces:**
- Consumes: nada de outra tarefa. Não importa `MEDIA_PREFIX` (a 3b muda o valor dele em paralelo); usa o texto `/s/` direto.
- Produces: `DEMO = '/s/simulado/demo'` e `MOCK_MASTER = `${DEMO}/master.m3u8`` em `fixtures.ts`; o plugin do simulado serve `/s/<qualquer token>/<rel>` de `mock-media/media/<rel>` (a pasta que `scripts/gerar-midia-simulada.mjs` já gera) e `/images/...` como hoje.

- [ ] **Step 1: Mude o teste das fixtures.** Em `fixtures.test.ts`, o teste das linhas 40-44 passa a "toda URL de mídia das fixtures é link assinado (/s/<token>/…) ou imagem": `expect(/^\/s\/[^/]+\/./.test(u) || u.startsWith(IMAGES_PREFIX + '/')).toBe(true)`, e o import de `MEDIA_PREFIX` sai. Acrescente:

```ts
it('o simulado acha o arquivo pelo caminho depois do token', () => {
  expect(mockMediaFile('/s/simulado/demo/master.m3u8')).toBe(join(mockMedia, 'media', 'demo', 'master.m3u8'));
  expect(mockMediaFile('/s/outro-token/demo/thumbs/thumbs.vtt')).toBe(join(mockMedia, 'media', 'demo', 'thumbs', 'thumbs.vtt'));
  expect(mockMediaFile('/s/x/../../vite.config.ts')).toBeNull();
  expect(mockMediaFile('/media/demo/master.m3u8')).toBeNull();
  expect(mockMediaFile('/images/a.jpg')).toBe(join(mockMedia, 'images', 'a.jpg'));
});
```

`mockMediaFile(urlPath: string): string | null` e `mockMedia` passam a ser exportados de `vite.mock.ts`; o teste acima fica em `apps/web/vite.mock.test.ts`, ao lado.

- [ ] **Step 2: Rode e veja falhar.** Run: `npx vitest run apps/web/src/mocks/fixtures.test.ts apps/web/vite.mock.test.ts`. Expected (previsão): o das fixtures falha nas URLs `/media/demo/...`; o do plugin, no import de `mockMediaFile`. Confira que `apps/web/vite.mock.test.ts` entra no projeto do vitest da web (`vitest.config.ts` da raiz usa `apps/*`); se não entrar, mova o teste para `apps/web/src/mocks/vite-mock.test.ts`.

- [ ] **Step 3: Implemente.** Em `fixtures.ts`, `DEMO` com o texto `/s/simulado/demo`, sem `MEDIA_PREFIX`. Em `vite.mock.ts`, `mockMediaFile` extraída do middleware: `/s/<token>/<rel>` → `join(mockMedia, 'media', rel)`, `/images/<rel>` → `join(mockMedia, 'images', rel)`, e o mesmo confinamento de hoje (`startsWith(mockMedia + sep)`); o middleware usa a função.

- [ ] **Step 4: Rode e veja passar.** Run: o do Step 2, depois `npx vitest run apps/web/src/mocks` e `npm run check`. Expected: saída 0.

- [ ] **Step 5: Commit.**

```bash
git add -- apps/web/src/mocks/fixtures.ts apps/web/src/mocks/fixtures.test.ts apps/web/vite.mock.ts apps/web/vite.mock.test.ts
git commit -m "feat(web): simulado com links de mídia assinados (/s/<token>/)"
```

---

### Task 3d: Revogação nos pontos em que a sessão acaba, e reenvio quando o Go reinicia

**Files:**
- Modify: `apps/api/src/auth/sessions.ts` (`revokeSession` e `revokeAccountSessions`, linhas 75-88)
- Modify (quem encerra sessão): `apps/api/src/auth/routes.ts` (linhas 90 e 126), `apps/api/src/auth/me.ts` (linha 51), `apps/api/src/auth/register.ts` (linha 134), `apps/api/src/admin/accounts.ts` (linhas 125, 144, 176), `apps/api/src/admin/sessions.ts` (linha 35)
- Modify: `apps/api/src/mediaserver/gate.ts` (registra o reenvio), `apps/api/src/media/plugin.ts` (o master confere a sessão)
- Create: `apps/api/test/mediaserver.revogacao.test.ts`
- Modify (testes): os que chamam `revokeAccountSessions`/`revokeSession` direto (busca no Step 1)

**Interfaces:**
- Consumes (3b): `app.mediaGate` (`state`, `config`, `onReconnect`, `check`), `startFakeGo` e o molde de app com `media` dos testes da 3b; o conferidor de 3a para ler a sessão `s` do token.
- Produces: `interface SessionRevoker { revoke(sessionIds: number[]): Promise<void> }` em `sessions.ts`; `revokeSession(db, sessionId, media?: SessionRevoker): Promise<void>`; `revokeAccountSessions(db, accountId, exceptSessionId?: number, media?: SessionRevoker): Promise<number>` (busca os ids abertos antes, revoga com `id: { in: ids }, revokedAt: null`, devolve a contagem e avisa `media` com os ids). `MediaGate` passa a implementar `SessionRevoker`: marca no Go (`ate = agora + ttlS + 3600`), uma sessão por pedido; falha → `markDown()` (o reenvio cobre, decisão 13); sem configuração, não faz nada. Todo chamador nas rotas passa `app.mediaGate`; `auth/seed.ts` (o `admin:repor`, outro processo) não passa nada.

- [ ] **Step 1: Ache os chamadores.** `grep -rn "revokeSession\|revokeAccountSessions" apps/api/src apps/api/test apps/api/scripts` → em 34a982b, em `src`, 17 linhas: 6 imports, 2 definições (`sessions.ts:75`, `80`) e 9 chamadas, nos arquivos da lista **Files** e em `auth/seed.ts:53`. As de `test` que passam o terceiro argumento posicional seguem valendo (o quarto é opcional).

- [ ] **Step 2: Escreva os testes** em `mediaserver.revogacao.test.ts` (Go de mentira no ar; `ana` com duas sessões, `s1` e `s2`, e um admin com `accounts.manage`):

```ts
it('sair revoga no Go a sessão de quem saiu, até agora + validade + 1 h', async () => {
  const antes = Math.floor(Date.now() / 1000);
  await app.inject({ method: 'POST', url: '/api/v1/auth/logout', headers: s1.headers });
  const ate = go.revoked.get(String(s1.sessionId))!;
  expect(ate).toBeGreaterThanOrEqual(antes + TTL + 3600);
  expect(ate).toBeLessThanOrEqual(Math.floor(Date.now() / 1000) + TTL + 3600);
  expect(go.revoked.has(String(s2.sessionId))).toBe(false);
});
it('encerrar um aparelho, pela própria conta e pelo admin, revoga aquela sessão', async () => {});
it('desligar a conta revoga todas as sessões dela', async () => { /* PATCH /api/v1/accounts/:id desligando → s1 e s2 em go.revoked */ });
it('trocar a senha revoga as outras sessões e não a de quem trocou', async () => { /* POST /api/v1/auth/password com s1 → s2 revogada, s1 não */ });
it('repor a senha pelo admin e redefinir pelo link revogam', async () => {});
it('link de sessão revogada: o master dá 403 e o pedaço, pelo Go, também', async () => {
  const d = (await app.inject({ url: `/api/v1/playables/${p}`, headers: s1.headers })).json();
  await app.inject({ method: 'POST', url: '/api/v1/auth/logout', headers: s1.headers });
  expect((await app.inject(d.sources[0].masterUrl)).statusCode).toBe(403);
  expect((await fetch(`${base}${d.sources[0].thumbsUrl}`)).status).toBe(403);
});
it('o Go reinicia e esquece: a API reenvia as revogações antes de repassar', async () => {
  await app.inject({ method: 'POST', url: '/api/v1/auth/logout', headers: s1.headers });
  go.forget();
  await app.mediaGate.check();
  expect(go.revoked.has(String(s1.sessionId))).toBe(true);
  expect((await fetch(`${base}${linkDeS1}`)).status).toBe(403);
  const ordem = go.requests.map((r) => r.path.split('?')[0]!.replace(/^\/s\/.*/, '/s'));
  expect(ordem.indexOf('/controle/revogar', ordem.lastIndexOf('/controle/saude'))).toBeLessThan(ordem.lastIndexOf('/s'));
});
it('revogação pedida com o Go fora vai quando ele volta, antes do primeiro repasse', async () => {
  await go.stop();
  await app.inject({ method: 'POST', url: '/api/v1/auth/logout', headers: s1.headers }); // responde normalmente
  await go.start(); // novo: sem revogação nenhuma
  expect((await fetch(`${base}${linkDeS1}`)).status).toBe(403);
  expect(go.revoked.has(String(s1.sessionId))).toBe(true);
});
it('revogação mais velha que validade + 1 h não é reenviada', async () => { /* revokedAt = agora - (TTL + 3600 + 60) s gravado no banco; go.forget(); check() → não está em go.revoked */ });
it('revokeAccountSessions conta só as abertas e avisa com os ids delas', async () => {
  const visto: number[][] = [];
  expect(await revokeAccountSessions(db, ana.accountId, s1.sessionId, { revoke: async (ids) => void visto.push(ids) })).toBe(1);
  expect(visto).toEqual([[s2.sessionId]]);
});
```

- [ ] **Step 3: Rode e veja falhar.** Run: `npx vitest run apps/api/test/mediaserver.revogacao.test.ts`. Expected (previsão, não medida): os de revogação no Go falham por `go.revoked` vazio; "link de sessão revogada" falha no master (200 em vez de 403); "revokeAccountSessions conta…" falha porque o quarto argumento é ignorado (`visto` vazio); "revogação mais velha…" nasce verde (nada reenvia ainda; a mutação que o derruba é tirar o filtro de tempo do reenvio).

- [ ] **Step 4: Implemente** com os nomes de **Interfaces**. O reenvio, registrado no `onReconnect` do portão: `db.session.findMany({ where: { revokedAt: { gt: <agora - ttlS - 3600> } }, select: { id: true, revokedAt: true } })` e um `revogar` por linha. O master (`plugin.ts`): depois de o token conferir, `db.session.findUnique({ where: { id: Number(s) }, select: { revokedAt: true } })`; sem linha, sem `s` numérico ou com `revokedAt` → 403 (decisão 7).

- [ ] **Step 5: Rode e veja passar.** Run: o do Step 3, `npx vitest run apps/api/test/auth.login.test.ts apps/api/test/auth.rotas.test.ts`, depois `npm run check`. Expected: saída 0.

- [ ] **Step 6: Commit.**

```bash
git add -- apps/api/src/auth apps/api/src/admin apps/api/src/mediaserver/gate.ts apps/api/src/media/plugin.ts apps/api/test
git commit -m "feat(api): sessão encerrada revoga o link de vídeo no servidor de mídia, com reenvio quando ele reinicia"
```

---

### Task 4: Player renova no 403 e mostra o erro no 503; cast e miniaturas

**Files:**
- Create: `apps/web/src/lib/player/recovery.ts`, `apps/web/src/lib/player/recovery.test.ts`, `apps/web/src/lib/player/cast.test.ts`
- Modify: `apps/web/src/lib/player/Player.svelte` (props, `load`, o tratamento de `Hls.Events.ERROR` das linhas 225-240, o aviso das linhas 639-652), `apps/web/src/lib/player/thumbs.test.ts`
- Modify: `apps/web/src/routes/assistir/[id]/+page.svelte` (linha 311), `apps/web/src/routes/sala/[id]/+page.svelte` (linha 416)

**Interfaces:**
- Consumes: nada de outra tarefa. O status HTTP de um erro do hls.js vem em `data.response?.code` (`node_modules/hls.js/dist/hls.d.ts:2582` e `4731-4736`, hls.js 1.7.4). Os códigos que a API dá: 403 (link vencido, adulterado ou revogado) e 503 `MEDIA_UNAVAILABLE` (desenho; Task 3b).
- Produces (`recovery.ts`): `MEDIA_DOWN_TEXT = 'O servidor de vídeo está fora do ar'`; `MEDIA_RETRY_MS = 15_000`; `mediaFailure(status: number | undefined): 'expired' | 'down' | 'other'` (403 → `expired`, 503 → `down`, resto → `other`); `nextStep(failure: 'expired' | 'down' | 'other', renewed: boolean): 'renew' | 'wait' | 'retry' | 'error'` (`expired` sem renovação ainda → `renew`; `expired` já renovado → `error`; `down` → `wait`; `other` → `retry`, a regra de tentativas de hoje continua no Player).
- Produces (`Player.svelte`): prop `renew?: () => Promise<void>` (a página relê o detalhe e troca `src`/`thumbs`); status novo `'down'`. Na renovação o Player guarda `resumeAt = video.currentTime` antes e retoma ali; `renewed` volta a falso no primeiro `FRAG_BUFFERED`. Em `down`, mostra `MEDIA_DOWN_TEXT`, e a cada `MEDIA_RETRY_MS` recarrega na posição (como o "Tentar de novo" das linhas 647-651). Sem `renew`, o 403 vira o erro de hoje.

- [ ] **Step 1: Escreva os testes.**

```ts
// recovery.test.ts
it('403 renova uma vez; o segundo 403 seguido vira erro', () => {
  expect(nextStep(mediaFailure(403), false)).toBe('renew');
  expect(nextStep(mediaFailure(403), true)).toBe('error');
});
it('503 espera e tenta de novo, com o texto do servidor fora do ar', () => {
  expect(nextStep(mediaFailure(503), false)).toBe('wait');
  expect(MEDIA_DOWN_TEXT).toBe('O servidor de vídeo está fora do ar');
  expect(MEDIA_RETRY_MS).toBe(15_000);
});
it('outros erros e erro sem status seguem as tentativas de hoje', () => {
  for (const s of [404, 500, undefined]) expect(nextStep(mediaFailure(s), false)).toBe('retry');
});

// cast.test.ts (jsdom; window.cast e window.chrome de mentira que guardam o MediaInfo)
it('o cast manda o master absoluto na origem da aba, com o token, e sem depender de cookie', async () => {
  await castTo('/api/v1/playables/12/master.m3u8?t=tok.sig', 'Filme', 30);
  expect(info.contentId).toBe(`${location.origin}/api/v1/playables/12/master.m3u8?t=tok.sig`);
  expect(pedido.currentTime).toBe(30);
});

// thumbs.test.ts
it('sprite relativo ao vtt assinado herda o token; com origem própria, sai absoluto', () => {
  expect(parseThumbsVtt(vtt, '/s/tok.sig/12/1/thumbs/thumbs.vtt')[0]!.url).toBe('/s/tok.sig/12/1/thumbs/sprite-0.jpg');
  expect(parseThumbsVtt(vtt, 'https://midia.exemplo.test/s/tok.sig/12/1/thumbs/thumbs.vtt')[0]!.url).toBe('https://midia.exemplo.test/s/tok.sig/12/1/thumbs/sprite-0.jpg');
});
```

O primeiro argumento de `MediaInfo` (`cast.ts:44`) é o endereço; o dublê o guarda em `info.contentId`.

- [ ] **Step 2: Rode e veja falhar.** Run: `npx vitest run apps/web/src/lib/player`. Expected (previsão): os de `recovery.test.ts` no import; o de `cast.test.ts` nasce verde (o `cast.ts` já faz `new URL(masterUrl, location.href)`, e o `?t=` sobrevive; a mutação que o derruba é passar `masterUrl` cru ao `MediaInfo`); o de `thumbs.test.ts` nasce verde (o `thumbs.ts:16-17` já resolve contra o vtt; mutação: resolver contra `location.href`). Os dois ficam como guarda.

- [ ] **Step 3: Implemente** `recovery.ts`, e no Player: no `Hls.Events.ERROR` fatal de rede, `nextStep(mediaFailure(d.response?.code), renewed)`; `renew` → `resumeAt = video?.currentTime ?? 0`, `renewed = true`, `await renew()`, `attempt++`; `wait` → `status = 'down'` e um temporizador de `MEDIA_RETRY_MS` (limpo na desmontagem) que faz `resumeAt = …; attempt++`; `retry` e `error` como hoje. O aviso de `down` usa o mesmo `overlay solid` do erro, com `MEDIA_DOWN_TEXT` e um `Spinner`. No HLS nativo do Safari não há status: segue o erro de hoje (limite, na Task 6). As duas páginas passam `renew={async () => { detail = await loadPlayable(<id>); }}` (os nomes de estado como estão em cada página; na sala, o `source` vem de `pickRoomSource` sobre o detalhe novo).

- [ ] **Step 4: Rode e veja passar.** Run: o do Step 2, depois `npm run check`. Expected: saída 0.

- [ ] **Step 5: Escreva o roteiro de fumaça do player** (a Task 6 o põe na documentação; aqui ele vai no corpo do commit, como lista): com a API e o Go do dev (`npm run dev:media`), (1) tocar um filme; (2) parar o Go → o aviso "O servidor de vídeo está fora do ar" aparece no próximo pedaço; subir o Go → em até 15 s volta a tocar na mesma posição; (3) com a validade baixa (`MEDIA_LINK_TTL_S` pequeno no dev, se a 3a aceitar) e o vídeo pausado além dela, dar play → um 403, a renovação, e o vídeo segue de onde estava.

- [ ] **Step 6: Commit.**

```bash
git add -- apps/web/src/lib/player "apps/web/src/routes/assistir/[id]/+page.svelte" "apps/web/src/routes/sala/[id]/+page.svelte"
git commit -m "feat(web): o player renova o link vencido e diz quando o servidor de vídeo está fora do ar"
```

Download: nenhum na web hoje (desenho, "O que a web pede"; em 34a982b, `grep -rni "download" apps/web/src --include=*.svelte` só acha as telas do torrent); nada a fazer.

---

### Task 5: `PUBLIC_URL` nos links de convite, redefinição e sala

Em execução: `PUBLIC_URL` opcional na API, `publicUrl` em `authMe`, uma função na web usada nos três links (vazio = a origem da aba). Sem detalhe aqui.

---

### Task 6: Documentação, roteiro de medida e roteiro do Chromecast

**Files:**
- Modify: `README.md`, `docs/instalacao.md`, `docs/midia.md`, `docs/features/api-servidor.md`, `docs/features/admin-e-login.md` (linhas 12, 86, 196, 203 em 34a982b), `docs/features/web-telas.md`, `docs/backlog.md` (linha 111), `CHANGELOG.md`, `.env.example` (raiz), `apps/media/README.md`, `apps/media/docs/medidas.md`

**Interfaces:**
- Consumes: os nomes deste plano (decisões 1 a 14, as variáveis da 3a, os estados da saúde, a tabela da Implantação) e os scripts da Task 2 como estiverem em `apps/media` (leia o README da peça antes). O que a documentação afirma o orquestrador confere contra o código junto, antes da publicação.
- Produces: nenhum código.

- [ ] **Step 1: Escreva.**
  - `docs/midia.md`: a seção do estático (linha 73) passa a "A mídia sai pelo servidor em Go, por link assinado `/s/<token>/<playable>/...`; a API repassa `/s/*` e monta o master com `?t=`"; o diagrama (linha 22) e a linha 119 citam o master com token. Seção nova "Link assinado e revogação": validade (6 a 7 h, hora cheia), sessão no token, revogação nos pontos em que a sessão acaba, o reenvio quando o Go reinicia, o 503 `MEDIA_UNAVAILABLE`, a saúde (`mediaServer`), o log sem token.
  - `docs/features/admin-e-login.md`: as quatro frases de "mídia aberta" passam a dizer que o vídeo pede link assinado pela sessão, e que o Chromecast toca pelo token no endereço.
  - `docs/features/api-servidor.md`: tabela de rotas com `GET /s/*` ("público com token; repassa ao servidor de mídia") e os masters com `?t=`; seção "Servidor de mídia" com as variáveis da API, o portão e os estados, o repasse (cabeçalhos que vão e voltam, fluxo, cancelamento), e os testes (`mediaserver.*.test.ts`, o Go de mentira).
  - `docs/features/web-telas.md`: o player renova no 403 e diz "O servidor de vídeo está fora do ar" no 503 (tenta de novo a cada 15 s); no Safari (HLS nativo) o player não vê o status e mostra o erro de hoje; o simulado serve `/s/<token>/...`; o roteiro de fumaça da Task 4.
  - `docs/instalacao.md` e `README.md`: o servidor de mídia como segunda peça (instalar, configurar, implantar, pelos scripts da Task 2), a tabela de correspondência das variáveis (a da Implantação), que o vídeo depende das duas peças no ar, e o limite do Windows: o `instalar.bat`/`iniciar.ps1` (`scripts/windows/iniciar.ps1:69`) não sobe o servidor de mídia nesta frente, então a instalação pelo Windows fica sem vídeo até a frente seguinte; no desenvolvimento, `npm run dev:media`.
  - `.env.example` (raiz): o bloco `MEDIA_*` da API com comentário por linha e valores vazios (sem segredo), se a 3a ainda não o pôs; se pôs, confira os nomes.
  - `apps/media/README.md`: tira o aviso "Peça futura" (linhas 6-7) e diz que a API usa a peça; a tabela de variáveis ganha a coluna "na API" (correspondência); `MEDIA_MAX_CONN_POR_IP` com a nota de que atrás do repasse todos chegam de `127.0.0.1`.
  - `docs/backlog.md`: a linha 111 ("Proteger `/media` e os `master.m3u8`…") sai; entram, se não houver, "troca periódica da chave", "aquecimento quando a sala começa", "o servidor de mídia nos scripts do Windows" e "o endereço próprio do Go, com a segurança do desenho".
  - `CHANGELOG.md`, em "Adicionado" de "[Não lançado]", no topo: "Vídeo por link assinado, servido pelo servidor de mídia em Go…" (o que fecha, o Chromecast que continua, a revogação, o erro claro), com links para `docs/midia.md` e `docs/instalacao.md`.

- [ ] **Step 2: Escreva os roteiros** em `apps/media/docs/medidas.md`, trocando a seção "Contra a rota `/media` da API atual" e a pendência (linhas 64-75 e 175) por "Pelo repasse da API": os mesmos quatro cenários (A, B, C, D) contra o Go direto e contra a API, na mesma máquina e na mesma passada, com a API numa pasta temporária e banco SQLite descartável, nunca com o `.env` da raiz; `-base` aponta a raiz da API e o token vem do `-chave` da ferramenta (a chave e o id iguais aos da peça de medida); comparar contra a linha de base do documento; tabela nova com data, máquina e versão, preenchida pelo orquestrador. E, em `docs/instalacao.md`, a subseção "Conferência com o Chromecast": na LAN e pelo túnel, (1) transmitir um filme; (2) pausar, retomar, pular; (3) trocar legenda; (4) sair da conta noutra aba → a TV para no fim do que já baixou; (5) mais de 6 h de pausa → transmitir de novo.

- [ ] **Step 3: Confira as buscas.** `grep -rn "abertos\|Mídia aberta" docs/features/admin-e-login.md` → em 34a982b, 4 linhas (12, 86, 196, 203); depois → nada. `grep -n "Peça futura" apps/media/README.md` → hoje 1; depois → nada.

- [ ] **Step 4: Commit.**

```bash
git add -- README.md docs/instalacao.md docs/midia.md docs/features docs/backlog.md CHANGELOG.md .env.example apps/media/README.md apps/media/docs/medidas.md
git commit -m "docs: mídia por link assinado e servidor de mídia como peça, com roteiros de medida e do Chromecast"
```

---

## Depois das tarefas (orquestrador)

- [ ] **Go:** `cd apps/media && go test ./...` → todos `ok`.
- [ ] **Tudo junto:** `npm run check` no ramo com as nove tarefas → saída 0.
- [ ] **Sonda com o Go de verdade:** `npm run dev:media` numa pasta de dados temporária com um vídeo convertido, sem o `.env`: saúde da API com `mediaServer: "up"`; tocar; `curl` de um pedaço com `Range` pelo `/s/` da API (206); trocar um caractere do token (403); parar o Go (503 com `MEDIA_UNAVAILABLE`); subir de novo e sair da conta noutra aba (o pedaço seguinte dá 403). O log da API, procurado pelo token usado, não o tem.
- [ ] **Medidas:** o roteiro de `apps/media/docs/medidas.md` ("Pelo repasse da API"), sem outro trabalho pesado na máquina, e a tabela preenchida.
- [ ] **Fumaça da web:** sem outro `vite dev` do mesmo checkout rodando, `python apps/web/scripts/fumaca.py` → `FUMAÇA PASSOU` (o simulado com `/s/simulado/...`).
- [ ] **Revisão do ramo inteiro**, conferindo: nenhum caminho da API lê arquivo de mídia para servir (`grep -rn "createReadStream\|sendFile" apps/api/src` só no SPA e nos envios); toda saída da tabela "Por onde mais este dado aparece"; os nomes das variáveis iguais na 3a, no script de configurar da peça (Task 2) e na documentação.

## Implantação (roteiro para o dono aprovar; nenhuma tarefa o executa)

**Antes:** anote o commit em execução no servidor (`git -C <FCINE_DIR> rev-parse --short HEAD`) e faça a cópia do banco, como nas frentes anteriores. Nenhuma migração nesta frente.

**Correspondência das variáveis (o mesmo valor nos dois `.env`):**

| `.env.producao` da API | `.env` da peça (`apps/media`) |
|---|---|
| `MEDIA_URL=http://127.0.0.1:4100` | `MEDIA_LISTEN=127.0.0.1:4100` |
| `MEDIA_CONTROL_URL=http://127.0.0.1:4101` | `MEDIA_CONTROL_LISTEN=127.0.0.1:4101` |
| `MEDIA_CONTROL_SECRET` | `MEDIA_CONTROL_TOKEN` |
| `MEDIA_KEY` | `MEDIA_SIGNING_KEY` |
| `MEDIA_KEY_ID` | `MEDIA_SIGNING_KEY_ID` |
| `MEDIA_LINK_TTL_S` (o padrão de 6 h) | — |
| `MEDIA_PUBLIC_URL` vazio | — |
| a pasta `DATA_DIR/media` da API | `MEDIA_DIR` com o mesmo caminho absoluto |
| — | `MEDIA_MAX_CONN_POR_IP` bem acima de 256 (todos chegam de `127.0.0.1`) |

**Publicar, nesta ordem (a do desenho):**

1. Configurar a peça uma vez pelo script de configurar dela (Task 2): gera os dois segredos; copie as linhas que ele indica para o `.env.producao` da API pelos nomes da tabela acima, sem imprimir os valores.
2. Implantar a peça pelo script de implantar dela: compila nesta máquina (`GOOS=linux CGO_ENABLED=0`), envia o binário e o `.env` da peça por `scp`, instala o serviço `friend-cine-media` na primeira vez e o inicia.
3. `scripts/implantar.sh tudo` para a API, como hoje (envia o `.env.producao` e roda o `update`).

**Conferir depois:**

- `rc-service friend-cine-media status` no ar; `GET /api/v1/health` com `mediaServer: "up"`.
- Tocar um filme pela LAN e pelo túnel; o Chromecast pela LAN e pelo túnel (o roteiro de `docs/instalacao.md`).
- `/media/<qualquer coisa>` responde 404; o master sem `t` responde 403.
- Sair da conta noutro navegador: o vídeo dele para no próximo pedaço.
- `rc-service friend-cine-media restart` e, em até 10 s, a sessão revogada continua recusada.
- O log da API (`/var/log/friend-cine.log`) mostra `/s/***/` nas linhas de pedido, e nenhuma linha com o token.

**Desfazer:**

- A frente inteira: reverter os commits da frente no ramo publicado (ache-os por `git log --format='%h %s' 8cbf706..`, do mais novo ao mais velho; o da Task 1 só mexe em teste e pode ficar) e `scripts/implantar.sh update`; volta o `/media` aberto, servido pela API. Telas abertas com link assinado param; recarregar resolve. Depois, na peça: `rc-service friend-cine-media stop`, `rc-update del friend-cine-media`, apagar o binário em `apps/media/dist/` e o `.env` dela. As linhas `MEDIA_*` no `.env` da API podem ficar (a API antiga as ignora).
- Só a peça, com a API nova no ar: não dá; sem o Go não há vídeo (decisão 3 do dono).
