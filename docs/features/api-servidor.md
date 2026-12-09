# API do servidor

As rotas de sistema (`health` e `metrics`) são só de leitura, sobre a própria máquina e o processo da API, sem banco do catálogo. `health` é aberta; `metrics` e `disk` pedem sessão com a permissão `server.read` (ver [área administrativa](admin-e-login.md)). Contratos em `packages/shared` (`routes.health`, `routes.metrics`);
código em `apps/api/src/routes/` (`health.ts`, `metrics.ts`), registrado direto no `buildApp`. A seção "Salas" abaixo cobre `POST /api/v1/rooms`, que usa o registro de salas em memória e o banco para ler o vídeo e gravar a criação na Atividade.

## Política de conteúdo

Toda resposta do servidor (API, arquivos do SPA e 404) leva `Content-Security-Policy: frame-src https://www.youtube-nocookie.com`, um hook `onRequest` em `apps/api/src/app.ts`. Libera só o quadro do player do YouTube sem cookies (trailer da página do título). É uma diretiva só: não restringe script, estilo nem imagem, então o resto do site segue como estava. Qualquer outro `iframe` fica bloqueado pelo navegador.

## Rotas

| Rota | Observações |
|---|---|
| `GET /api/v1/health` | `status`, `uptime` do processo, `version`, `tmdbAvailable`, `hwEncoder` e `dbDriver`; nenhuma credencial nem caminho |
| `GET /api/v1/metrics` | métricas para a tela da fila (abaixo); só `node:os`, `fs.statfs` e duas contagens na tabela `jobs` |
| `POST /api/v1/rooms` | cria uma sala no registro em memória (pede `x-actor`; lê o vídeo no banco e grava na Atividade); ver "Salas: `POST /api/v1/rooms`" abaixo |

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

Bytes vão como números inteiros; a tela formata. Como o `health`, a rota é aberta (não pede `x-actor`).

## Salas: `POST /api/v1/rooms`

Contrato em `routes.createRoom`; código em `apps/api/src/rooms/routes.ts` e `registry.ts`. Corpo: `playableId`, `name` e, opcionais, `password` e `startAt`.

| Campo | Regra |
|---|---|
| `startAt` | segundos, número `>= 0` (negativo, texto, `NaN` e `Infinity` dão 400); omitido vale 0. A sala nasce **pausada** nessa posição. Com a duração do vídeo conhecida, o valor é limitado a ela (`min(startAt, duração)`, então um número enorme vira a duração); sem duração conhecida vale como veio |

`startAt` não é campo da sala: não entra no `RoomSchema` nem na Atividade. Quem entra recebe a posição pelo estado do `room:welcome`. Testes em `apps/api/test/rooms.routes.test.ts` (bloco `startAt`).

## Testes

`apps/api/test/metrics.test.ts`: formato do contrato com jobs semeados, disco `null` para pasta inexistente, sem o caminho de `DATA_DIR` no corpo,
e a conta do `cpuUsage`. `apps/api/test/app.test.ts` cobre o `health`.
