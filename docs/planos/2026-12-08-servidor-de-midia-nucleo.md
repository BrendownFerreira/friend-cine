# Servidor de mídia em Go: núcleo — plano de implementação

Para quem executa: as tarefas vão na ordem dos lotes, e os passos usam `- [ ]`.

**Objetivo:** o binário `friend-cine-media` que serve `MEDIA_DIR` com link assinado e é orquestrado
pela API numa porta de controle.

**Arquitetura:** pacotes pequenos em `apps/media/internal/` (config, assinatura, metricas, servir,
controle) ligados em `cmd/friend-cine-media/main.go`. Só a biblioteca padrão do Go.

**Desenho:** `docs/design/2026-12-08-servidor-de-midia-design.md` (a autoridade; quem executa lê os dois).

**Conferido em:** b991850 docs: desenho do servidor de mídia em Go (aprovado)

## Restrições globais

- Módulo `friend-cine/apps/media`, `go 1.27`; nenhuma dependência externa, sem `go.sum`.
- Código, comentários, mensagens e documentos em português; identificadores de domínio em português.
- Nada fora de `apps/media/` (exceto este plano). Não tocar em `internal/carga/`, `cmd/friend-cine-carga/`
  nem `docs/medidas.md` (outra frente).
- Testes criam a própria árvore com `t.TempDir()`. Comando por pacote, de `apps/media/`:
  `go test ./internal/<pacote>/ -race` (se `-race` exigir CGO e falhar, rodar sem e dizer).
- Log `log/slog` em JSON. Nunca registrar token, segredo, token de controle nem `r.URL.Path`; só id da
  chave, id de sessão e caminho relativo.
- Chamada de sistema só do Linux fica em arquivo `_linux.go` com versão `_other.go` vazia; conferir
  `GOOS=linux go build ./...` e `GOOS=linux go vet ./...`.
- Ideia de desempenho só entra com benchmark (`-benchmem`) mostrando ganho; números em `docs/decisoes.md`.

## Decisões que o desenho deixou abertas (fechadas aqui)

| Assunto | Decisão |
|---|---|
| Forma da URL | `/s/<token>/<caminho relativo>`; `s` é um segmento literal fixo. |
| Base64 | `base64.RawURLEncoding` (sem `=`) nas duas partes. |
| O que o HMAC assina | os bytes do JSON da carga (a parte 1 decodificada), exatamente como chegaram. |
| Ordem dos campos ao emitir | `v,k,e,p,s,m`; `s` omitido quando vazio. |
| Prefixo | não vazio; cobre o caminho se `caminho == p` ou (`p` termina em `/` e `caminho` começa com `p`). |
| Modo | só `r` passa nesta frente; `w` recusa com motivo `modo`. |
| Validade | `agora >= e` recusa (vencido). |
| Id da chave pelo `.env` | `MEDIA_SIGNING_KEY_ID`, padrão `1`. A anterior só chega por `PUT /controle/chaves`; chaves trocadas vivem só na memória (a API reenvia após reinício; a saúde mostra os ids). |
| Segredo no controle | texto, bytes UTF-8, como no `.env` (mínimo 32 bytes). |
| Ordem da conferência no pedido | 1) formato da URL e do caminho (segmentos sem `..`, `.`, vazio, início com `.`, `\`, `:`, NUL) → 404 se ruim; 2) token → 403 corpo fixo `proibido\n`; 3) extensão conhecida → 404; 4) `os.Root` abre → 404 se não existe. O caminho é validado **antes** do prefixo, senão `12/../13/x` passaria pelo prefixo `12/`. |
| ETag | `"<tamanho em hex>-<mtime UnixNano em hex>"`; variante gzip com sufixo `-gz`. |
| Arquivo pequeno | até 256 KiB, qualquer extensão conhecida, na memória com teto total; gzip pronto só para `.m3u8` e `.vtt`. Revalidado por `stat` após `MEDIA_META_TTL`. |
| Arquivo grande | aberto por pedido e entregue por `http.ServeContent` com `*os.File` (único caminho em que o Go usa o envio do kernel); o que se guarda é o metadado (tamanho, data, ETag, tipo), não o descritor. Um `*os.File` não pode ser dividido entre pedidos sem perder o envio do kernel. |
| Leitura antecipada | Linux amd64/arm64: ao servir `...-NNNNN.m4s` (nome do FFmpeg: `seg-%05d.m4s`), pede `readahead(2)` do seguinte, numa goroutine, sem bloquear a resposta. Desligada por padrão (`MEDIA_READAHEAD=0`) até ser medida no Linux. |
| Limite por IP | listener que fecha a conexão acima de `MEDIA_MAX_CONN_POR_IP` (padrão 256: casa inteira atrás de um NAT). |

## Configuração (`apps/media/.env.example`)

| Variável | Padrão | Regra |
|---|---|---|
| `MEDIA_DIR` | — | obrigatória, pasta existente |
| `MEDIA_LISTEN` | `0.0.0.0:4100` | |
| `MEDIA_CONTROL_LISTEN` | `127.0.0.1:4101` | |
| `MEDIA_SIGNING_KEY` | — | obrigatória, ≥ 32 bytes |
| `MEDIA_SIGNING_KEY_ID` | `1` | `[A-Za-z0-9_-]{1,32}` |
| `MEDIA_CONTROL_TOKEN` | — | obrigatório; ≥ 32 bytes se o controle não escuta em loopback |
| `MEDIA_CACHE_BYTES` | `67108864` | teto do cache de arquivos pequenos |
| `MEDIA_TOKEN_CACHE` | `65536` | tokens conferidos guardados |
| `MEDIA_META_TTL` | `2s` | |
| `MEDIA_MAX_CONN_POR_IP` | `256` | |
| `MEDIA_READAHEAD` | `0` | `0`/`1` |
| `MEDIA_HEADER_TIMEOUT` | `10s` | |
| `MEDIA_IDLE_TIMEOUT` | `120s` | |
| `MEDIA_SHUTDOWN_TIMEOUT` | `30s` | |
| `MEDIA_LOG_LEVEL` | `info` | `debug`/`info`/`warn`/`error` |

O ambiente vence o arquivo `.env` (lido de `--env`, padrão `.env` se existir).

## Foco da revisão

1. `..`, `%2e%2e`, `%2F`, `\`, link simbólico para fora: nunca sai de `MEDIA_DIR`, e nunca passa pelo prefixo.
2. Token válido de outra chave depois da troca: a anterior continua valendo; a de antes da anterior não.
3. Revogar depois que o token já está no cache de tokens: o próximo pedido já recusa.
4. Playlist reescrita no disco: em até `MEDIA_META_TTL` o servidor entrega a nova (cache não congela).
5. Token ou segredo em log, métrica ou corpo de erro: nunca (teste captura o log e procura o token).

---

## Lote 1 (em paralelo)

### Tarefa 1: `internal/config`

**Arquivos:** `apps/media/internal/config/config.go`, `config_test.go`, `apps/media/.env.example`.

**Produz:**
```go
type Config struct {
    Dir, Listen, ControlListen string
    ChaveID string; Chave []byte; TokenControle string
    CacheBytes int64; TokenCache int; MetaTTL time.Duration
    MaxConnPorIP int; Readahead bool
    HeaderTimeout, IdleTimeout, ShutdownTimeout time.Duration
    LogLevel slog.Level
}
func Carregar(getenv func(string) string) (Config, error)   // erros juntos, nomeando a variável, sem o valor
func LerArquivoEnv(caminho string) (map[string]string, error) // KEY=VALUE, # comentário, aspas simples/duplas
func Juntar(arquivo map[string]string, getenv func(string) string) func(string) string // ambiente vence
```

- [ ] Teste: `TestCarregarPadroes`, `TestFaltaObrigatoria` (mensagem cita `MEDIA_DIR`, `MEDIA_SIGNING_KEY`,
  `MEDIA_CONTROL_TOKEN` juntos), `TestChaveCurta` (31 bytes recusa, 32 passa), `TestControleForaDoLoopback`
  (`0.0.0.0:4101` com token de 20 bytes recusa; `127.0.0.1` e `[::1]` aceitam), `TestErroNaoMostraValor`
  (a mensagem não contém a chave nem o token), `TestLerArquivoEnv`, `TestAmbienteVence`.
- [ ] Rodar, ver falhar; implementar; rodar `go test ./internal/config/ -race`, ver passar.

### Tarefa 2: `internal/assinatura` e `contrato/`

**Arquivos:** `apps/media/internal/assinatura/{token.go,conferidor.go,*_test.go}`,
`apps/media/contrato/{token.md,vetores.json}`.

**Produz:**
```go
type Chave struct{ ID string; Segredo []byte }
type Carga struct{ V int `json:"v"`; K string `json:"k"`; E int64 `json:"e"`; P string `json:"p"`; S string `json:"s,omitempty"`; M string `json:"m"` }
func Emitir(c Carga, ch Chave) (string, error)
type Motivo uint8 // MotivoOK, MotivoFormato, MotivoVersao, MotivoChave, MotivoAssinatura, MotivoVencido, MotivoPrefixo, MotivoModo, MotivoRevogado
func (Motivo) String() string // "ok","formato","versao","chave","assinatura","vencido","prefixo","modo","revogado"
type Resultado struct{ Sessao, ChaveID string }
func NovoConferidor(atual Chave, anterior *Chave, maxCache int) *Conferidor
func (c *Conferidor) TrocarChaves(atual Chave, anterior *Chave)  // limpa o cache de tokens
func (c *Conferidor) IDsChaves() []string
func (c *Conferidor) Revogar(sessao string, ate int64)          // vale até `ate`; entradas vencidas são podadas
func (c *Conferidor) Conferir(token, caminho string, agora int64) (Resultado, Motivo)
```

- HMAC com `hmac.Equal`. Cache de tokens conferidos: mapa protegido por `sync.RWMutex` (ou em fatias),
  chave = o próprio `token` (busca com substring não aloca), valor = `{e, p, s, k, m}`; no acerto só se
  refazem validade, prefixo e revogação. Ao encher, esvazia (atalho comentado). Token com assinatura
  ruim nunca entra no cache. Revogação: mapa sessão→até sob `RWMutex`; checada a cada pedido.
- `contrato/token.md`: formato, regras da tabela de decisões, e o arredondamento da validade (quem
  assina arredonda para a hora cheia, para a mesma sala gerar o mesmo endereço).
- `vetores.json`: `{"vetores":[{"descricao","chaves":[{"id","segredo"}],"carga_json","token","caminho","agora","esperado"}]}`,
  com casos ok (chave atual, anterior, caminho igual ao prefixo), e um de cada motivo, incluindo token
  adulterado (um caractere trocado na carga e outro na assinatura).

- [ ] Teste: `TestEmitirConferir`, `TestCadaMotivo` (tabela), `TestPrefixoSemBarra` (`12` não cobre `123/x`),
  `TestChaveAnterior`, `TestTrocaDerrubaAntiga` (depois de duas trocas a primeira recusa, mesmo já
  no cache), `TestRevogarComTokenNoCache`, `TestVetores` (lê `../../contrato/vetores.json`, confere cada
  `esperado`, e confere que `Emitir` reproduz `token` a partir de `carga_json`),
  `TestConferirNaoAlocaNoAcerto` (`testing.AllocsPerRun` == 0 no acerto do cache).
- [ ] Benchmarks: `BenchmarkConferirFrio` (sem cache) e `BenchmarkConferirCache`, `-benchmem`.
- [ ] Rodar, ver falhar; implementar; rodar `go test ./internal/assinatura/ -race -bench . -benchmem`.

### Tarefa 3: `internal/metricas`

**Arquivos:** `apps/media/internal/metricas/{metricas.go,metricas_test.go}`.

**Produz:**
```go
func Nova(maxSessoes int) *Metricas
func (m *Metricas) Pedido(status int)
func (m *Metricas) Bytes(sessao string, n int64)        // total sempre; por sessão até maxSessoes (o resto em "_outras")
func (m *Metricas) Conexao(delta int64)
func (m *Metricas) PrimeiroByte(d time.Duration)        // histograma, baldes fixos 1,2,5,10,25,50,100,250,500,1000 ms, +Inf
func (m *Metricas) Cache(nome Cache, acerto bool)       // Cache: CacheToken, CacheMeta, CachePequeno
func (m *Metricas) Recusa(motivo string)                // os nomes de assinatura.Motivo
func (m *Metricas) Retrato() Retrato                    // struct com tags JSON em português
func (m *Metricas) EscreverPrometheus(w io.Writer) error // prefixo friend_cine_media_
```

- Contadores com `sync/atomic`; status em vetor por classe e por código comum (200, 206, 304, 403, 404, 416).
  `Pedido`, `PrimeiroByte`, `Cache`, `Recusa` não alocam; `Bytes` com sessão conhecida não aloca.
- [ ] Teste: `TestContadores`, `TestHistograma` (bordas dos baldes), `TestSessoesComTeto`,
  `TestPrometheusFormato` (linhas `# TYPE`, `_bucket{le="..."}`, `_count`, `_sum`), `TestNaoAloca`,
  `TestConcorrente` (com `-race`).
- [ ] Rodar, ver falhar; implementar; `go test ./internal/metricas/ -race`.

## Lote 2 (em paralelo, depois do lote 1)

### Tarefa 4: `internal/servir`

**Arquivos:** `apps/media/internal/servir/{servir.go,caminho.go,cache.go,aquecer.go,limite.go,readahead_linux.go,readahead_other.go,*_test.go}`.

**Consome:** `assinatura.Conferidor.Conferir`, `assinatura.Motivo`, `metricas.Metricas`, `config.Config`.

**Produz:**
```go
type Opcoes struct{ Raiz *os.Root; Conferidor *assinatura.Conferidor; Metricas *metricas.Metricas; Log *slog.Logger
    CacheBytes int64; Pequeno int64 /*262144*/; MetaTTL time.Duration; Readahead bool; Agora func() time.Time }
func Novo(o Opcoes) *Servidor              // http.Handler
func (s *Servidor) ServeHTTP(w http.ResponseWriter, r *http.Request)
func (s *Servidor) Aquecer(ctx context.Context, prefixo string) (arquivos int, bytes int64, err error)
func LimitarPorIP(l net.Listener, max int) net.Listener
```

- Métodos `GET`, `HEAD`, `OPTIONS` (CORS: `Allow-Methods: GET, HEAD, OPTIONS`, `Allow-Headers: Range`); outros 405.
  `Access-Control-Allow-Origin: *` em toda resposta, inclusive 403; `Access-Control-Expose-Headers:
  Content-Length, Content-Range, Accept-Ranges, ETag`.
- Tipos: `.m3u8` `application/vnd.apple.mpegurl`, `.m4s` `video/iso.segment`, `.ts` `video/mp2t`,
  `.mp4` `video/mp4`, `.vtt` `text/vtt; charset=utf-8`, `.jpg` `image/jpeg`, `.webp` `image/webp`, `.png` `image/png`.
- `Cache-Control`: `.m3u8`/`.vtt` `no-cache`; o resto `public, max-age=86400`.
- Pequeno: na memória com ETag e gzip prontos; carga do mesmo arquivo por pedidos simultâneos
  compartilha uma leitura (chamada única por caminho). Grande: metadado em cache, abertura por pedido.
  `Range`, `If-None-Match`, `If-Modified-Since`, `HEAD` (podem vir de `http.ServeContent`).
- Aquecer: percorre o prefixo pela raiz, carrega as playlists no cache e lê os primeiros 3 pedaços de cada
  pasta (no Linux por `readahead`, no resto lendo e descartando), com teto de 512 MiB por chamada.
- Métricas a cada pedido: status, bytes por sessão, tempo até o primeiro byte, acertos de cache, recusa por motivo.
- Log por pedido só em `debug`, com `caminho` relativo, `sessao`, `chave`, `status`.

- [ ] Testes (árvore em `t.TempDir()`, chave e tokens por `assinatura.Emitir`): `TestPlaylistComLink`,
  `TestPedacoComRange` (206, `Content-Range` exato), `TestHEAD`, `TestIfNoneMatch` (304), `TestGzipPequeno`,
  `TestRecusasMesmoCorpo` (vencido, outro prefixo, adulterado, revogado: 403 e corpo idêntico `proibido\n`),
  `TestFugaDaPasta` (`..`, `%2e%2e`, `%2F..`, `\`, `:`, link simbólico para fora — pular no Windows se não
  houver permissão de criar link), `TestPrefixoNaoSeContornaComPontos` (token de `12/` pedindo
  `12/../13/a.m4s` nunca dá 200), `TestExtensaoDesconhecida`, `TestSemListagem` (pasta → 404),
  `TestPlaylistReescrita` (muda no disco, após o TTL vem a nova), `TestLogSemToken` (captura o log em
  `debug` e não acha o token), `TestLimitarPorIP`, `TestAquecer`, `TestCORS`.
- [ ] Benchmarks com `-benchmem`: `BenchmarkPlaylistCache`, `BenchmarkPedacoPequeno`, `BenchmarkPedacoGrande`
  (1 MiB), comparando com e sem cada cache (token, metadado, pequeno); só fica o cache que ganhar.
- [ ] Registrar decisões e números em `apps/media/docs/decisoes.md`.

### Tarefa 5: `internal/controle`

**Arquivos:** `apps/media/internal/controle/{controle.go,saude.go,disco_windows.go,disco_unix.go,controle_test.go}`.

**Consome:** `assinatura.Conferidor` (`TrocarChaves`, `Revogar`, `IDsChaves`), `metricas.Metricas`
(`Retrato`, `EscreverPrometheus`).

**Produz:**
```go
type Opcoes struct{ Token string; Versao string; Inicio time.Time; DirMidia string
    Conferidor *assinatura.Conferidor; Metricas *metricas.Metricas; Log *slog.Logger
    Aquecer func(ctx context.Context, prefixo string) (int, int64, error)
    Encerrar func() }
func Novo(o Opcoes) http.Handler
func EspacoLivre(dir string) (uint64, error) // Windows: GetDiskFreeSpaceExW; Unix: syscall.Statfs
```

- Bearer comparado em tempo constante; sem ele 401 com corpo fixo. Corpo JSON até 64 KiB,
  `DisallowUnknownFields`. Rotas e respostas:
  - `GET /controle/saude` → `{"versao","no_ar_segundos","disco_livre_bytes","midia_acessivel","chaves":[ids]}`
  - `GET /controle/metricas` → JSON do retrato; `?formato=prometheus` → texto `text/plain; version=0.0.4`
  - `PUT /controle/chaves` `{"atual":{"id","segredo"},"anterior":{...}|null}` → 204; segredo < 32 bytes ou id inválido → 400
  - `POST /controle/revogar` `{"sessao","ate"}` → 204; `ate` no passado ou a mais de 30 dias → 400
  - `POST /controle/aquecer` `{"prefixo"}` → 202, roda em segundo plano, um por vez (outro enquanto roda → 409)
  - `POST /controle/encerrar` → 202 e chama `Encerrar` uma vez
- Log das ações sem segredo (troca de chave registra só os ids).
- [ ] Testes: `TestSemToken401`, `TestTokenErrado401`, `TestSaude`, `TestMetricasJSONePrometheus`,
  `TestTrocarChaves` (token da chave nova passa no conferidor), `TestChaveCurta400`, `TestRevogar`,
  `TestAquecer202e409`, `TestEncerrarUmaVez`, `TestLogSemSegredo`, `TestCampoDesconhecido400`.

## Lote 3

### Tarefa 6: binário, README e prova ponta a ponta

**Arquivos:** `apps/media/cmd/friend-cine-media/{main.go,main_test.go}`, `apps/media/README.md`,
`apps/media/.gitignore`, `apps/media/docs/decisoes.md` (completa a seção do binário).

- `main`: flags `--env`, `--vigiado`, `--versao`; `var versao = "dev"` gravada por
  `-ldflags "-X main.versao=..."`. Abre `os.OpenRoot(cfg.Dir)`, monta conferidor, métricas, servidor
  público (com `LimitarPorIP`, `ReadHeaderTimeout`, `IdleTimeout`, sem `WriteTimeout`, `ConnState` contando
  conexões, `ErrorLog` para o slog) e de controle. Encerramento limpo com prazo por sinal, por
  `POST /controle/encerrar` ou, com `--vigiado`, quando a entrada padrão fecha.
- Função `rodar(ctx, args, getenv, stdin, stdout) int` testável; `main` só chama `os.Exit(rodar(...))`.
- [ ] Teste `TestPontaAPonta`: sobe em portas `127.0.0.1:0` contra uma árvore temporária, pede playlist e
  pedaço com `Range` por link assinado, confere 403 nos quatro casos de recusa, chama `saude` e `encerrar`
  e vê o processo terminar dentro do prazo.
- [ ] README: compilar (`CGO_ENABLED=0 go build -trimpath -ldflags "-s -w -X main.versao=..."` para Linux e
  Windows), configurar, rodar, medir (benchmarks), rotas de controle com exemplo `curl`.
- [ ] `go build ./...`, `go vet ./...`, `go test ./... -race`, `GOOS=linux go build ./...`, `GOOS=linux go vet ./...`.

### Tarefa 7: revisão final do ramo

Segurança (caminho fora da pasta, assinatura, vazamento de token ou chave em log) e caminho quente
(alocações, travas disputadas). Achados graves corrigidos antes de encerrar.
