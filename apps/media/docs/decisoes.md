# Decisões do servidor de mídia

Decisões de construção de `apps/media`, por pacote, com os números que as sustentam. O desenho está em
`docs/design/2026-12-08-servidor-de-midia-design.md` e o plano em
`docs/planos/2026-12-08-servidor-de-midia-nucleo.md` (na raiz do repositório).

## Assinatura (`internal/assinatura`)

O formato do token e as regras de conferência estão em `contrato/token.md`; aqui ficam as escolhas de
construção.

- **Chave escolhida sem ler o JSON.** O HMAC é tentado contra a chave atual e, se não bater, contra a
  anterior; só depois de uma bater o JSON é lido e `k` precisa ser o id dela (com a outra tentada se as
  duas tiverem o mesmo segredo). Assim nada do conteúdo não autenticado é interpretado. Custo: um HMAC a
  mais para token da chave anterior. Token de chave que já saiu recusa com `assinatura`, não `chave`.
- **Leitura estrita no frio.** Base64 canônico (`Strict`), só caracteres `A-Za-z0-9-_.`, token até
  1024 bytes, campos só com os nomes exatos `v,k,e,p,s,m`, sem repetição e sem `null`. O
  `encoding/json` sozinho aceitaria `"P"` como `p` e ficaria com a última chave repetida.
- **Segredo com menos de 32 bytes nunca confere**, mesmo que chegue ao conferidor por engano.
- **Estado imutável trocado por `atomic.Pointer`.** Chaves e cache de tokens formam um estado só; trocar
  as chaves troca o cache inteiro de uma vez, então nenhum resultado sobrevive à troca. Revogações num
  mapa imutável, copiado a cada `Revogar` e lido sem trava a cada pedido.
- **Cache de tokens:** mapa sob `sync.RWMutex`, chave = o próprio token (a busca com a substring do
  caminho não aloca). No acerto só se refazem validade, prefixo e revogação. Token vencido ou com
  assinatura ruim nunca entra. Ao encher, esvazia (atalho comentado no código).

### Números (Ryzen 7 3700X, 16 threads, Windows 11, Go 1.27.4, 2026-12-08, `-count 5`, mínimo e faixa)

A máquina estava carregada por outras compilações; as faixas mostram isso.

| Benchmark | ns/op | B/op | allocs/op |
|---|---|---|---|
| Conferir frio (cache desligado, chave atual) | 4289 (4289–6624) | 1336 | 21 |
| Conferir frio, chave anterior (dois HMACs) | 6519 (6519–8081) | 1848 | 27 |
| Conferir com acerto do cache | 69 (69–157) | 0 | 0 |
| Paralelo, mesmo token, `-cpu 1` / `-cpu 16` | 50 / 50 | 0 | 0 |
| Paralelo, tokens diferentes, `-cpu 1` / `-cpu 16` | 86 / 49 | 0 | 0 |

- O cache dá cerca de 60× (4,3 µs e 21 alocações contra 69 ns e nenhuma). Fica.
- O paralelo não escala com os núcleos: o contador de leitores do único `RWMutex` vira o teto, perto de
  20 milhões de conferências por segundo no processo. A 100 mil pedidos por segundo isso é 0,5% do teto,
  e um pedido HTTP custa dezenas de µs. Fatiar o cache não ajudaria a sala (todos no mesmo token), e um
  mapa sem trava custaria uma cópia por token novo sem ganho medido. Fica o `RWMutex`; reabrir só se
  `Conferir` aparecer no perfil da carga.

## Servir (`internal/servir`)

### Ordem da conferência

1. Forma da URL (`/s/<token>/<caminho>`) e do caminho: segmento vazio, segmento começando com `.`
   (cobre `.` e `..`), `\`, `:` ou NUL dão 404. Usa `r.URL.Path`, já decodificado, então `%2e%2e`,
   `%2F` e `%5C` caem aqui. Roda **antes** do prefixo: o `os.Root` resolve `..` dentro da raiz, e
   `12/../13/x` passaria pelo prefixo `12/` e abriria `13/x` (o teste `TestPrefixoNaoSeContornaComPontos`
   falha se esta checagem sair).
2. Token (`assinatura.Conferidor`): 403 com corpo fixo `proibido\n`; o motivo vai só para a métrica.
3. Extensão conhecida: 404.
4. Abertura pelo `os.Root`: 404 se não existe, se é pasta ou se é link para fora. É a segunda camada:
   sem a checagem 1, `12/../fora.m4s` ainda dá 404 por aqui.

O log por pedido (só em `debug`) leva caminho relativo validado, sessão, id da chave e status. Nunca
`r.URL.Path` nem o token (`TestLogSemToken`).

### Arquivo grande e arquivo pequeno

| Caso | Como sai | O que fica na memória |
|---|---|---|
| Grande (> 256 KiB) | aberto por pedido pelo `os.Root` e entregue por `http.ServeContent` com o `*os.File` | só o metadado: ETag, `Last-Modified`, tamanho e tipo, já como `[]string` prontas para o mapa de cabeçalhos |
| Pequeno (≤ 256 KiB) | da memória, escrito direto; com `Range`, `http.ServeContent` sobre um `bytes.Reader` | o conteúdo e, para `.m3u8` e `.vtt`, a versão gzip com ETag `-gz` |

- O `*os.File` não se divide entre pedidos: o `ServeContent` faz `Seek`, e só com o `*os.File` (dentro
  de um `io.LimitedReader`) o `net/http` chega ao `sendfile` do Linux. Por isso o descritor não vai para
  o cache, e o desenho ("arquivo aberto uma vez") foi ajustado para "metadado guardado uma vez".
- Quem embrulha a escrita repassa `ReadFrom`: o `ResponseWriter` que conta bytes e o `net.Conn` de
  `LimitarPorIP` (que também repassa `CloseWrite`). Sem isso o `net/http` cai na cópia pelo processo.
- O servidor põe o `Last-Modified` pronto (`http.TimeFormat`, UTC, guardado no meta) e trata
  `If-None-Match` (comparação fraca) e, só sem ele, `If-Modified-Since` antes do `ServeContent`
  (`TestIfModifiedSince`, `TestLastModifiedPresente`). O `http.ParseTime` não aloca (medido), então o
  304 por data sai com zero alocações (`TestIfModifiedSinceNaoAloca`) e aceita também data posterior.
- O `ServeContent` recebe data zerada, salvo quando `If-Range` traz exatamente o `Last-Modified` pronto
  (a RFC 9110 pede igualdade exata para `If-Range` com data): aí recebe a data do arquivo e entrega o
  pedaço (`TestIfRangePorData`). Passar a data sempre custaria 2 alocações por pedido (o `ServeContent`
  formata e grava `Last-Modified` de novo: 22 → 24 no pedaço grande com `Range`), por isso só nesse
  caso. `If-Range` com outra data devolve o arquivo inteiro; com ETag, decide o ETag.
- Cabeçalhos são atribuídos direto ao mapa (`h["Etag"] = m.etag`) com fatias de `cap == len`, que
  ninguém altera: não alocam por pedido.
- Revalidação: depois de `MEDIA_META_TTL` o primeiro pedido faz um `stat`; se tamanho e data não
  mudaram, o meta é reaproveitado (sem reler o arquivo). Pedidos simultâneos de um caminho fora do
  cache (ou vencido) esperam uma única carga (`TestPedidosSimultaneosCompartilhamLeitura`: 50 pedidos,
  uma leitura do disco).
- Teto (`MEDIA_CACHE_BYTES`): conta o conteúdo dos pequenos e 256 bytes fixos por arquivo, para o
  metadado dos pedaços grandes também caber nele. Ao encher, esvazia tudo (atalho comentado no código;
  trocar por LRU se as métricas mostrarem falhas com o teto cheio).
- Métricas de cache: `pequeno` e `meta` contam acerto quando o pedido não foi ao disco (quem esperou a
  carga de outro pedido conta como acerto). `token` vem de `assinatura.Conferidor.ConferirCache`, que diz
  se o token saiu do cache; conta em todo pedido que chega à conferência, então token inválido e cache
  desligado contam como falha (`TestMetricaCacheToken`).

### Leitura antecipada

`readahead_linux.go` (Linux amd64/arm64) chama `readahead(2)` pelo `SyscallConn` do arquivo, numa
goroutine, para o pedaço seguinte (`seg-00012.m4s` → `seg-00013.m4s`), uma vez por nome (até 4096
nomes; depois esvazia). Nos outros sistemas `readahead_other.go` não faz nada e a opção não tem efeito.
Fica desligada por padrão (`MEDIA_READAHEAD=0`): não dá para medir no Windows, e só entra ligada depois
de medida no Linux com a ferramenta de carga.

`Aquecer` usa a mesma chamada para os 3 primeiros pedaços de cada pasta (fora do Linux, lê e descarta) e
carrega as playlists no cache, com teto de 512 MiB por chamada.

### Medição dos caches

Máquina: AMD Ryzen 7 3700X (8 núcleos, 16 linhas), Windows 11 Pro, Go 1.27.4, disco local. Data:
2026-12-08. Comando, de `apps/media/`:

```
go test ./internal/servir/ -run '^$' -bench . -benchmem -count 5
```

Os benchmarks (`bench_test.go`) simulam a sala: `b.RunParallel` com as 16 goroutines pedindo o mesmo
arquivo com o mesmo token. O `ResponseWriter` descarta o corpo e o `ReadFrom` não lê (faz o papel do
`sendfile`), para medir o servidor e não a cópia. Variantes: `com_caches` (o padrão); `sem_token`
(conferidor com `maxCache` 0: HMAC e JSON a cada pedido); `sem_pequeno` (`Pequeno` 0: o arquivo vai
pelo caminho dos grandes, metadado em cache e abertura por pedido); `sem_meta` (`CacheBytes` 0: disco a
cada pedido).

Outro agente compilava na mesma máquina durante a medição, e a abertura de arquivo no Windows é lenta e
disputada: as faixas são largas. O mínimo das 5 rodadas é o número de referência; a faixa vai ao lado.

| Benchmark | Variante | ns/op (mínimo) | ns/op (faixa) | B/op | allocs/op |
|---|---|---:|---:|---:|---:|
| Playlist 300 pedaços (gzip) | com_caches | 227 | 227–303 | 0 | 0 |
| | sem_token | 3.103 | 3.103–5.244 | 1.374–1.388 | 29 |
| | sem_pequeno | 144.359 | 144.359–449.726 | 993–1.020 | 24 |
| | sem_meta | 544.529 | 544.529–1.713.100 | 1.170.650–1.170.917 | 67 |
| Pedaço pequeno (64 KiB) | com_caches | 217 | 217–231 | 0 | 0 |
| | sem_token | 2.655 | 2.655–7.162 | 1.365–1.384 | 29 |
| | sem_pequeno | 177.413 | 177.413–407.601 | 1.003–1.020 | 24 |
| | sem_meta | 1.617.576 | 1.617.576–18.684.265 | 140.152–141.423 | 48–51 |
| Pedaço grande (1 MiB) | com_caches | 203.411 | 203.411–70.085.756 | 1.015–1.679 | 24–25 |
| | sem_token | 236.059 | 236.059–61.219.536 | 2.395–3.994 | 53–56 |
| | sem_pequeno (controle: mesmo caminho) | 201.198 | 201.198–12.827.258 | 1.007–1.542 | 24–25 |
| | sem_meta | 338.658 | 338.658–15.687.736 | 2.452–2.902 | 54–55 |

Decisão: **os três caches ficam.**

- **Pequeno:** de ~144–177 µs para ~220 ns por pedido (mais de 600×), e de 24 alocações para zero. O
  ganho no Windows é inflado pela abertura de arquivo cara; no Linux a abertura custa poucos µs, e o
  ganho ainda é a abertura, o `Seek` e as alocações do `ServeContent` evitados.
- **Token:** 13–14× no caminho quente dos pequenos (HMAC e JSON somem; 29 alocações viram zero). No
  pedaço grande pesa pouco (~14% no mínimo), porque a abertura domina.
- **Metadado:** no pedaço grande, 1,7× no mínimo e menos da metade das alocações (54 → 24). Sem ele, o
  pedaço pequeno também volta a ser lido do disco a cada pedido.
- `sem_pequeno` no pedaço grande é o mesmo caminho de `com_caches` e serve de controle do ruído: os
  mínimos ficam a 1% um do outro.

As 24 alocações do pedaço grande não são do pacote: o perfil de memória (`-memprofile`, `alloc_objects`)
põe ~83% no `os.Root.Open` do Windows (conversões UTF-16 e limpeza do caminho) e ~15% no
`http.ServeContent` (`Content-Length`, `Accept-Ranges`, `io.LimitReader`). São o preço de abrir por
pedido, que é o que preserva o `sendfile`. Medir de novo no Linux, onde o `os.Root.Open` aloca menos, com
a ferramenta de carga (`friend-cine-carga`), e registrar em `docs/medidas.md`.

Depois de `If-Range` por data e da métrica de token (mesma máquina, 2026-12-08, `-count 3`): alocações
idênticas em todas as linhas (0 nos acertos de playlist e pedaço pequeno, 24 no pedaço grande); mínimos
de `com_caches` em 214 ns (playlist) e 229 ns (pedaço pequeno), dentro da faixa acima. O pedaço grande
seguiu com faixa larga pelo mesmo motivo (abertura de arquivo no Windows disputada).

A leitura antecipada não entra na tabela: no Windows ela não faz nada. Continua desligada por padrão até
a medição no Linux.
