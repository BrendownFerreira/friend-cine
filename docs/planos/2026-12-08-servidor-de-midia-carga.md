# Ferramenta de carga e medição do servidor de mídia

Desenho: `docs/design/2026-12-08-servidor-de-midia-design.md`, seção "Medição". Formato da mídia: `docs/midia.md`.
Só biblioteca padrão. Código em `apps/media/internal/carga/` e `apps/media/cmd/friend-cine-carga/`.
Todo teste é escrito antes do código e roda com `go test ./...` em `apps/media`.

## Contratos entre as tarefas

Pacote `carga`, um arquivo de código e um de teste por tarefa (sem arquivo em comum).

```go
// gerar.go
type OpcoesGerar struct {
    Pasta          string  // raiz: recebe <playable>/<source>/...
    Semente        int64
    Playables      int     // padrão 1
    Pedacos        int     // pedaços por playable (padrão 1528)
    TamanhoPedaco  int64   // bytes médios (padrão 1_740_000: 2,66 GB / 1528)
    DuracaoPedaco  float64 // segundos (padrão 6)
}
type Item struct { Playable int; Playlist string /* relativo à raiz, com "/" */; Pedacos int; Bytes int64 }
type Manifesto struct { Itens []Item }
func Gerar(o OpcoesGerar) (*Manifesto, error)

// token.go  (provisório: trocado pelo emissor de internal/assinatura na junção)
type Carga struct { V int `json:"v"`; K string `json:"k"`; E int64 `json:"e"`; P string `json:"p"`; S string `json:"s,omitempty"`; M string `json:"m"` }
func Emitir(chave []byte, c Carga) string

// estat.go
type Amostras struct{ /* por trabalhador, sem trava */ }
func (a *Amostras) Registrar(ttfb, total time.Duration, bytes int64, status int, erro bool)
func (a *Amostras) Juntar(b *Amostras)
type Relatorio struct { /* campos com tags json em português */ }
func (a *Amostras) Resumir(duracao time.Duration) Relatorio
func (r Relatorio) Texto() string
```

## Tarefas

| # | Tarefa | Arquivos | Depende |
|---|---|---|---|
| 1 | Gerador de mídia de mentira, determinístico por semente | `gerar.go`, `gerar_test.go` | — |
| 2 | Emissor de token (formato do desenho) | `token.go`, `token_test.go` | — |
| 3 | Estatísticas: histograma logarítmico, percentis, relatório texto e JSON | `estat.go`, `estat_test.go` | — |
| 4 | Servidor de referência (`FileServer`, aceita `/s/<token>/`) | `referencia.go`, `referencia_test.go` | 1 |
| 5 | Simulador de sala (passo único, tempo real, seek com `Range`, várias salas, entrada escalonada, leitores lentos, aviso de cliente saturado) | `simulador.go`, `simulador_test.go` | 1,2,3,4 |
| 6 | Subcomandos `gerar`, `referencia`, `rodar` | `cmd/friend-cine-carga/main.go` | 1–5 |
| 7 | Medidas e `apps/media/docs/medidas.md` | docs | 6 |
| 8 | Revisão final do ramo | — | 7 |

Tarefas 1, 2 e 3 rodam em paralelo; a revisão de cada uma roda junto com a implementação da seguinte.

## Critérios por tarefa

1. Árvore `<playable>/<source>/`: `video/index.m3u8` (fMP4, `#EXT-X-MAP:URI="init.mp4"`, segmentos `seg-%05d.m4s` com caminho relativo, `#EXT-X-ENDLIST`), `video/init.mp4`, `audio-1/` do mesmo formato, `subs/1.vtt` + `subs/1.m3u8` (um segmento), `thumbs-<ms>/` com `thumbs.vtt` e uma folha `.jpg`, `poster-<ms>.jpg`, `preview-<ms>.mp4`. Bytes do pseudoaleatório vêm de `math/rand/v2` com PCG semeado; mesma semente, mesmos bytes. Tamanho de cada pedaço varia ±30% ao redor da média. Teste: tudo que a playlist cita existe com o tamanho do manifesto; duas gerações idênticas; semente diferente muda.
2. Teste com vetor calculado à mão pelo teste (HMAC independente) e ida e volta: decodifica a carga e confere a assinatura. Carga em JSON compacto na ordem `v,k,e,p,s,m`, base64url sem preenchimento.
3. Histograma log com 2% de erro relativo, de 1 µs a 1 h; teste com distribuição conhecida; `Juntar` equivale a registrar tudo em um só; relatório com vazão (MB/s e Mb/s), pedidos/s, TTFB mediana/p95/p99/máx, tempo total, erros por status (inclui `rede` para falha sem status), `ClienteSaturado bool` + motivo preenchido por quem chama.
4. `Referencia(raiz string) http.Handler`: tira `/s/<token>/` se existir, serve o resto com `http.FileServer`, sem verificar token (é a base "biblioteca padrão sem nada").
5. Contra `httptest.Server`: N pessoas × M pedaços = N×M pedidos de pedaço sem erro; modo seek faz `Range` e recebe 206; sala escalonada respeita a entrada; leitor lento reduz vazão; cliente descarta corpo com buffer reaproveitado; saturação detectada quando o atraso de agendamento do cliente passa de 10% do total.
6. `rodar` e `gerar` e `referencia` de ponta a ponta com `-h` útil; JSON com `-json`.
7. Máquina, data, comandos exatos, números; roteiro da junção contra `friend-cine-media` e contra a rota `/media` da API atual.
8. `go build`, `go vet`, `go test` e `GOOS=linux go build` limpos.
