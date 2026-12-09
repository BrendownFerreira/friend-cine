# API do servidor

As rotas de sistema (`health` e `metrics`) são só de leitura, sobre a própria máquina e o processo da API, sem banco do catálogo. `health` é pública (não pede sessão); `metrics` e `disk` pedem sessão com a permissão `server.read` (ver [área administrativa](admin-e-login.md)). Contratos em `packages/shared` (`routes.health`, `routes.metrics`);
código em `apps/api/src/routes/` (`health.ts`, `metrics.ts`), registrado direto no `buildApp`. A seção "Servidor de mídia" abaixo cobre as variáveis `MEDIA_*`, o repasse de `/s/*` e o portão que acompanha o servidor de vídeo. A seção "Salas" cobre `POST /api/v1/rooms`, que usa o registro de salas em memória e o banco para ler o vídeo e gravar a criação na Atividade.

## Política de conteúdo

Toda resposta do servidor (API, arquivos do SPA e 404) leva `Content-Security-Policy: frame-src https://www.youtube-nocookie.com`, um hook `onRequest` em `apps/api/src/app.ts`. Libera só o quadro do player do YouTube sem cookies (trailer da página do título). É uma diretiva só: não restringe script, estilo nem imagem, então o resto do site segue como estava. Qualquer outro `iframe` fica bloqueado pelo navegador.

## Rotas

| Rota | Observações |
|---|---|
| `GET /api/v1/health` | `status`, `uptime` do processo, `version`, `tmdbAvailable`, `hwEncoder`, `dbDriver` e `mediaServer` (`up`, `down`, `unknown`, `unconfigured`, `key_mismatch` ou `dir_mismatch`; ver [mídia](../midia.md#se-o-servidor-de-mídia-cai)); nenhuma credencial nem caminho |
| `GET /s/*` | público com token; a API confere o token e repassa ao servidor de mídia, que o confere de novo (ver "Servidor de mídia" abaixo) |
| `GET /api/v1/playables/:id/master.m3u8` e `GET /api/v1/playables/:id/sources/:sourceId/master.m3u8` | públicos com token: o `?t=<token>` faz o papel do cookie (403 sem ele ou com token que não confere; 503 `MEDIA_UNAVAILABLE` com o servidor de vídeo fora do ar) |
| `GET /api/v1/metrics` | métricas para a tela da fila (abaixo); só `node:os`, `fs.statfs` e duas contagens na tabela `jobs` |
| `POST /api/v1/rooms` | cria uma sala no registro em memória (pede sessão; lê o vídeo no banco e grava na Atividade com a conta de quem criou); ver "Salas: `POST /api/v1/rooms`" abaixo |
| `GET /api/v1/progress` e `PUT /api/v1/progress` | o progresso de quem assiste, da conta da sessão (pedem sessão, sem permissão própria; só enxergam a conta da sessão); ver "Progresso: `GET` e `PUT /api/v1/progress`" abaixo |

### `GET /api/v1/metrics`

| Campo | De onde vem |
|---|---|
| `at` | hora da leitura (ISO) |
| `system.cpu.usage` | % de 0 a 100 entre esta leitura e a anterior, pelos tempos de `os.cpus()`; a primeira leitura depois de ligar a API mede desde o boot. A amostra anterior é uma só para todos os clientes |
| `system.cpu.cores`, `system.cpu.model` | `os.availableParallelism()` e o modelo do primeiro núcleo |
| `system.memory.total`, `.used` | `os.totalmem()` e `total - os.freemem()` (no Linux, `freemem` é o `MemAvailable`) |
| `system.disk.total`, `.free` | `fs.statfs(DATA_DIR)`: `blocks × bsize` e `bavail × bsize` (o livre para quem não é root). `null` se a pasta não pôde ser lida; o caminho não sai na resposta |
| `system.uptime`, `system.loadAvg`, `system.platform` | `os.uptime()`, `os.loadavg()` (1, 5 e 15 min; `null` no Windows, que não tem carga média) e `os.type()` + `os.release()` |
| `process.uptime`, `.rss`, `.heapUsed`, `.heapTotal` | `process.uptime()` e `process.memoryUsage()` |
| `process.heapLimit` | `v8.getHeapStatistics().heap_size_limit`: o teto até onde o heap pode crescer |
| `process.version`, `.node`, `.dbDriver`, `.hwEncoder` | versão do `apps/api/package.json`, `process.version`, `DB_DRIVER` e o codificador de vídeo detectado (`null` = CPU) |
| `process.jobs.queued`, `.running` | contagem dos jobs em `queued` e `running` |

Bytes vão como números inteiros; a tela formata.

## Salas: `POST /api/v1/rooms`

Contrato em `routes.createRoom`; código em `apps/api/src/rooms/routes.ts` e `registry.ts`. Corpo: `playableId`, `name` e, opcionais, `password` e `startAt`.

| Campo | Regra |
|---|---|
| `startAt` | segundos, número `>= 0` (negativo, texto, `NaN` e `Infinity` dão 400); omitido vale 0. A sala nasce **pausada** nessa posição. Com a duração do vídeo conhecida, o valor é limitado a ela (`min(startAt, duração)`, então um número enorme vira a duração); sem duração conhecida vale como veio |

`startAt` não é campo da sala: não entra no `RoomSchema` nem na Atividade. Quem entra recebe a posição pelo estado do `room:welcome`. Testes em `apps/api/test/rooms.routes.test.ts` (bloco `startAt`).

## Progresso: `GET` e `PUT /api/v1/progress`

Contratos em `routes.getProgress` e `routes.syncProgress` (esquemas em `packages/shared/src/domain/progress.ts`); código em `apps/api/src/progress/routes.ts`. As duas pedem só sessão e só enxergam a conta dela: quem manda é a sessão (um `accountId` no corpo é descartado pelo esquema e não muda nada). O pedido leva `?account=<id>`, obrigatório (400 sem ele): a conta de que a aba acha que é, porque o cookie vale para o navegador todo e outra aba pode ter trocado de conta; se difere da sessão, a resposta é 409 `ACCOUNT_MISMATCH` antes de ler ou gravar qualquer coisa. O parâmetro só recusa, nunca escolhe dados. Nenhuma outra listagem traz o progresso, gravar não grava Atividade e o conteúdo do lote não vai para o log. `GET` devolve `{ items, hidden, now }` da conta (conta nova: as duas listas vazias); `PUT` recebe `{ items, hidden }`, ambas opcionais, e devolve o estado final do que foi mandado, também com `now`.

| Ponto | Regra |
|---|---|
| Dois relógios por registro | `watchedAt`: quando a pessoa assistiu (ordena a faixa "Continue assistindo" e decide "Tirar da lista"). `changedAt`: quando o registro mudou, e é ele que decide quem vence. Marcar como visto muda o `changedAt` e mantém o `watchedAt`. Os tirados da lista (`hidden`) têm `hiddenAt` (nulo: devolvido à lista) e `changedAt` |
| O mais recente vence | só grava se não há linha ou se o `changedAt` que chegou é **maior** que o guardado; igual ou menor é ignorado (a resposta devolve o que o servidor tem). Vale por vídeo e, nos tirados da lista, por título |
| Data no futuro | `changedAt` e `watchedAt` além da hora do servidor viram a hora do servidor (lida uma vez para o lote todo); o registro não trava o vídeo por horas, e uma gravação de hora certa logo depois vence |
| `now` | a hora do servidor ao responder, em ISO, em `GET` e `PUT`. O navegador guarda a diferença para o relógio dele e carimba as horas novas na hora do servidor; na junção, o `changedAt` local depois do `now` vale o `now` |
| O que não existe | vídeo ou título que não existe é ignorado, sem erro, e não volta na resposta; o resto do lote grava. O título de cada vídeo vem do banco, nunca do pedido |
| Teto | no máximo 200 itens (`PROGRESS_BATCH_MAX`) e 200 tirados da lista por pedido; acima, 400 `VALIDATION` e nada é gravado |
| Resposta | itens em ordem crescente de `playableId` e tirados da lista de `titleId`, só os dos vídeos e títulos mandados que existem, já com o que ficou depois da regra |
| Tabelas | `watch_progress` (uma linha por conta e vídeo: posição, duração, visto, `watched_at`, `changed_at`) e `watch_hidden` (uma por conta e título), da migração `0012_progresso` (nos dois bancos). Apagar o vídeo, o título ou a conta apaga as linhas (`ON DELETE CASCADE`). `db:trazer` leva as duas |
| Corrida | dois pedidos criando a mesma linha: o que perde a criação (violação de único) cai de novo na atualização condicional, e vale o mais recente dos dois |

Testes em `apps/api/test/progress.test.ts` e `apps/api/test/db.migracao-0012.test.ts`; contrato em `packages/shared/test/progress.test.ts`.

## Servidor de mídia

A API não serve mais arquivo de mídia: assina os links, monta os masters e repassa `/s/*` ao servidor de mídia (`apps/media`). Visão geral, validade do link, revogação e limites em [mídia](../midia.md#a-mídia-sai-pelo-servidor-em-go). Código em `apps/api/src/mediaserver/` (`config.ts`, `token.ts`, `control.ts` e, nas rotas, o repasse, o portão e os links).

Variáveis do `.env` da API (todas pelo nome; os valores nunca vão para log, resposta nem documento). Têm o mesmo nome e o mesmo valor no `.env` da peça, menos as de endereço (tabela completa em [instalação](../instalacao.md#as-variáveis-das-duas-peças)):

| Variável | Padrão | Para quê |
|---|---|---|
| `MEDIA_URL` | obrigatória* | endereço interno dos dados do Go, para o repasse (sem barra final) |
| `MEDIA_CONTROL_URL` | obrigatória* | endereço do canal de controle do Go |
| `MEDIA_CONTROL_TOKEN` | obrigatória* | Bearer do controle, mínimo de 32 bytes |
| `MEDIA_SIGNING_KEY` | obrigatória* | segredo dos links, mínimo de 32 bytes |
| `MEDIA_SIGNING_KEY_ID` | `1` | id da chave (`[A-Za-z0-9_-]{1,32}`) |
| `MEDIA_LINK_TTL_S` | `21600` | duração mínima do link, em segundos (a validade sai arredondada para a hora cheia); inteiro de 60 até 2 584 500 (30 dias menos 2 h 5 min; a API recusa subir fora disso) |
| `MEDIA_PUBLIC_URL` | vazio | com valor, os links saem absolutos nesse endereço; vazio, relativos (a API repassa) |

\* Nenhuma das quatro obrigatórias preenchida: a API sobe sem vídeo (`mediaServer: "unconfigured"`). Só algumas, ou um valor inválido: ela recusa subir e a mensagem nomeia a variável, nunca o valor.

Portão: confere o Go na subida e a cada 10 s (`MEDIA_HEALTH_INTERVAL_MS`), com prazo de 2 s (`MEDIA_CONTROL_TIMEOUT_MS`), e na hora de um pedido com o estado diferente de `up`; os estados estão em [mídia](../midia.md#se-o-servidor-de-mídia-cai).

Repasse de `GET /s/*`: é `public` (a guarda não pede cookie; a conferência é o token). Vão ao Go `Range`, `If-Range`, `If-None-Match`, `If-Modified-Since` e `Accept-Encoding`; voltam só os cabeçalhos de conteúdo, cache e CORS de uma lista fixa (ver [mídia](../midia.md#o-repasse-de-s)); caminho com `%` ou fora do formato é 404 sem chamar o Go, token que não confere é 403 em texto; o corpo passa em fluxo e o cancelamento do navegador fecha o pedido ao Go. O token é conferido antes de qualquer consulta ao Go. Limites (`PROXY_LIMITS`): 16 repasses ao mesmo tempo por sessão e 32 por conta (acima, 429 com `Retry-After: 1`), 200 no total (acima, 503 `MEDIA_UNAVAILABLE` "ocupado" com `Retry-After: 5`), corte quando andam menos de 16 KiB numa janela de 30 s e 10 s para o Go começar a responder (`MEDIA_MAX_CONN_POR_IP` da peça fica acima de 200). Só a conexão que não se estabelece (recusada ou inalcançável) responde 503 `MEDIA_UNAVAILABLE` e marca o Go como `down`; prazo, corte e o Go cheio respondem 503 sem derrubar o portão. Todo fim de sessão revoga o vídeo ([mídia](../midia.md#revogação)).

Testes: `apps/api/test/mediaserver.token.test.ts` (o assinador contra os vetores do Go), `mediaserver.config.test.ts`, `mediaserver.control.test.ts` e `mediaserver.e2e.test.ts` (sobe o binário de verdade em portas efêmeras; sem `go` no PATH, pula com aviso). Os de links, repasse, portão, master e revogação usam um "Go de mentira" (`mediaserver.go-de-mentira.ts`) no lugar do binário.

## Testes

`apps/api/test/metrics.test.ts`: formato do contrato com jobs semeados, disco `null` para pasta inexistente, sem o caminho de `DATA_DIR` no corpo,
e a conta do `cpuUsage`. `apps/api/test/app.test.ts` cobre o `health`.
