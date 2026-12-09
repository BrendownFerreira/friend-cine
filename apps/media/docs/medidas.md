# Medidas do servidor de mídia

Ferramenta: `friend-cine-carga` (`internal/carga`, `cmd/friend-cine-carga`). Desenho: `docs/design/2026-12-08-servidor-de-midia-design.md`, seção "Medição".

## Como ler estes números

- O cliente e o servidor rodam **na mesma máquina**, pela interface de loopback, e disputam CPU e o cache de arquivos. Os números mostram a ordem de grandeza e servem para **comparar servidores na mesma máquina**, não como desempenho de produção.
- A ferramenta mede a si mesma: uma sonda dorme 10 ms e anota o atraso. Se ao menos 1% dos ciclos atrasa mais que 50 ms, o relatório traz `ClienteSaturado` e um aviso no topo. Nas rodadas A a C abaixo o aviso apareceu, porque servidor e cliente dividem a máquina: leia essas latências como "do conjunto".
- TTFB é o tempo até o primeiro byte do corpo. O corpo é descartado com um buffer reaproveitado por pessoa.
- O endereço de carga só pode ser `127.0.0.1`.

## Máquina

AMD Ryzen 7 3700X (8 núcleos, 16 threads), 32 GB de RAM, Windows 11 Pro, Go 1.27.4, disco local. Data: 2026-12-08.

## Linha de base: biblioteca padrão sem nada

Servidor: `friend-cine-carga referencia` (`http.FileServer`, sem token, sem cache próprio, sem leitura antecipada). Mídia: 1 filme de 1528 pedaços de 6 s e 2,80 GB (a forma do filme medido em `docs/midia.md`), gerada numa pasta temporária fora do repositório.

Comandos exatos (PowerShell, a partir de `apps/media`):

```powershell
go build -o $env:TEMP\fcc.exe ./cmd/friend-cine-carga
$env:TEMP\fcc.exe gerar -pasta $env:TEMP\carga-midia -semente 1 -pedacos 1528
$env:TEMP\fcc.exe referencia -pasta $env:TEMP\carga-midia -ouvir 127.0.0.1:4200   # em outro terminal
```

| Rodada | Comando de `rodar` (base `http://127.0.0.1:4200`) | Pedidos/s | Vazão | TTFB mediana / p95 / p99 | Erros | Cliente saturado |
|---|---|---|---|---|---|---|
| A. 10 pessoas, máxima velocidade | `-pessoas 10 -pedacos 150` | 19,8 | 33,8 MB/s | 28 / 608 / 7513 ms | 0 | sim |
| B. 100 pessoas, máxima velocidade | `-pessoas 100 -pedacos 60` | 222 | 372,7 MB/s | 70 / 1058 / 2290 ms | 0 | sim |
| C. 5 salas × 40, 20% lentos, 10% saltos, entrada em 5 s | `-salas 5 -pessoas 40 -pedacos 60 -salto 10 -lentos 20 -entrada 5s` | 10,5 | 15,2 MB/s | 23 / 1017 / 1396 ms | 0 | sim |
| D. sala sincronizada em tempo real | `-pessoas 50 -pedacos 10 -tempo-real` | 10,0 | 13,6 MB/s | 58 / 645 / 741 ms | 0 | não |
| E. 20 pessoas com token (a referência ignora o token) | `-chave 0123456789abcdef0123456789abcdef -pessoas 20 -pedacos 30` | 255 | 411,7 MB/s | 12 / 93 / 152 ms | 0 | não |

Notas:

- **A** é a mais cara (2,6 GB em 77 s) e teve rajadas de até 17 s de atraso do agendador, típicas de disputa de disco e do antivírus do Windows na mesma máquina. Repetir com pasta menor ou mais vezes antes de tirar conclusão.
- **D** é o caso que o desenho quer otimizar: 50 pessoas pedem o mesmo pedaço no mesmo instante, a cada 6 s. A mediana de 58 ms e o p99 de 741 ms são o que o servidor de mídia precisa vencer com cache de descritores, leitura antecipada e envio pelo kernel.
- **C** durou 232 s porque 20% das pessoas leem a 256 KiB/s: mostra quanto um leitor lento segura uma conexão, e a vazão total despenca por isso, não por falha do servidor.
- Nenhum pedido falhou em nenhuma rodada.
- Os números do desenho para comparar: o servidor novo tem de ser **no mínimo tão rápido quanto esta linha de base** em A, B e D, e não pior que a rota `/media` da API de então (a rota não existe mais; ver o histórico abaixo).

## Roteiro da junção

Depois que os ramos forem juntados, o emissor provisório de `internal/carga/token.go` é trocado pelo de `internal/assinatura`. Mesma mídia, mesmas rodadas, só muda o servidor. Em cada caso confira primeiro uma playlist com `curl` e anote a versão (`git rev-parse --short HEAD`).

### Contra `friend-cine-media`

```powershell
$env:MEDIA_DIR = "$env:TEMP\carga-midia"
$env:MEDIA_SIGNING_KEY = "0123456789abcdef0123456789abcdef"   # só para a medida; a mesma vai em -chave
$env:MEDIA_CONTROL_TOKEN = "token-de-teste-para-a-medida-local"
go run ./cmd/friend-cine-media            # porta pública padrão 127.0.0.1:4100 ou a configurada

$f = "$env:TEMP\fcc.exe"; $k = "0123456789abcdef0123456789abcdef"
& $f rodar -base http://127.0.0.1:4100 -chave $k -pessoas 10  -pedacos 150
& $f rodar -base http://127.0.0.1:4100 -chave $k -pessoas 100 -pedacos 60
& $f rodar -base http://127.0.0.1:4100 -chave $k -salas 5 -pessoas 40 -pedacos 60 -salto 10 -lentos 20 -entrada 5s
& $f rodar -base http://127.0.0.1:4100 -chave $k -pessoas 50 -pedacos 10 -tempo-real
```

Antes de medir D, repetir com o aquecimento ligado (`POST /controle/aquecer` com o prefixo `1/`) e anotar a diferença. Ligar e desligar a leitura antecipada por configuração e comparar em A e B: o desenho manda ela ficar só se a medição mostrar ganho. Se o `-chave` e `MEDIA_SIGNING_KEY` não casarem, o relatório mostra erros `403`.

### Histórico: contra a rota `/media` da API (removida)

Não suba a API deste repositório com o `.env` da raiz: ele aponta para o banco de produção e a API aplica migrações ao iniciar. Use uma **cópia** com `.env` próprio, banco descartável e `DATA_DIR` apontando para a pasta de mídia de mentira (a API serve `DATA_DIR/media/`, então a pasta gerada tem de ficar em `<DATA_DIR>/media/`; gere com `-pasta <DATA_DIR>\media`). A rota não assinava, então se usava `-base` sem token:

```powershell
& $f rodar -base http://127.0.0.1:<porta-da-api> -pessoas 100 -pedacos 60   # a base é a raiz de /media: ajustar -playlist para media/1/1/video/index.m3u8
```

**Nunca foi feita, e a rota `/media` não existe mais** (o vídeo sai por link assinado, `/s/*`). O que a substitui é o roteiro de [Roteiro de medida: o Go direto e pela API](../../../docs/midia.md#roteiro-de-medida-o-go-direto-e-pela-api), que mede o servidor de mídia direto e pela API que repassa, com as quatro rodadas, e deixa a tabela de resultados a preencher.

## Junção: `friend-cine-media` contra a referência (2026-12-08)

Mesma máquina da linha de base, 2026-12-08 entre 02:30 e 03:45. Versão `0c6bbb4`, compilada com
`CGO_ENABLED=0 go build -trimpath -ldflags "-s -w -X main.versao=0c6bbb4"`. Mesma mídia (`gerar -semente 1
-pedacos 1528`, 2,80 GB), numa pasta temporária fora do repositório. As duas tabelas abaixo vêm de duas
passadas; em cada cenário a referência e o `friend-cine-media` rodaram um logo depois do outro, para
dividirem o mesmo estado da máquina.

**A referência foi medida de novo.** A linha de base acima, de horas antes, saiu com a máquina carregada
por outras compilações (A: 19,8 pedidos/s ali, 200,7 agora). Compare só as colunas desta seção entre si.

Servidor (bash, valores só de medida):

```sh
MEDIA_DIR=<pasta> MEDIA_LISTEN=127.0.0.1:4100 MEDIA_CONTROL_LISTEN=127.0.0.1:4101 \
MEDIA_SIGNING_KEY=0123456789abcdef0123456789abcdef MEDIA_CONTROL_TOKEN=token-de-teste-para-a-medida-local \
  ./friend-cine-media
friend-cine-carga rodar -json -base http://127.0.0.1:4100 -chave 0123456789abcdef0123456789abcdef <cenário>
friend-cine-carga rodar -json -base http://127.0.0.1:4200 <cenário>          # referência
```

O `-chave` emite o token pelo pacote `internal/assinatura`. O `-chave-id` tem padrão `1`, que é o padrão do
servidor. Nenhuma rodada teve erro nem recusa (as métricas do servidor deram zero recusas).

### Passada única: A, B e C

| Rodada | Servidor | Pedidos/s | Vazão | TTFB mediana / p95 / p99 | Cliente saturado |
|---|---|---|---|---|---|
| A. 10 pessoas, máxima velocidade | referência | 200,7 | 342,7 MB/s | 12,8 / 63,6 / 239,6 ms | não |
| | `friend-cine-media` | **393,5** | **671,9 MB/s** | **6,6 / 38,0 / 100,2 ms** | não |
| B. 100 pessoas, máxima velocidade | referência | 477,8 | 801,6 MB/s | 82,2 / 451,5 / 697,9 ms | não |
| | `friend-cine-media` | **695,2** | **1166,1 MB/s** | 106,4 / **280,7 / 356,0** ms | não |
| C. 5 salas × 40, lentos e saltos | referência | 9,9 | 16,5 MB/s | 12,5 / 64,8 / 119,8 ms | não |
| | `friend-cine-media` | 9,8 | 16,4 MB/s | 13,0 / 66,1 / 117,4 ms | sim |

C dura cerca de 20 minutos por servidor: quem manda no ritmo são os 20% de leitores lentos, e os dois
servidores empatam. A e B são onde o envio pelo kernel e os caches aparecem: a vazão foi de 1,5 a 2 vezes
maior e o p99 caiu à metade. Em B a mediana do `friend-cine-media` ficou maior, com cauda bem menor.

### Repetições: D e E

D (sala sincronizada em tempo real) e E (20 pessoas com token) têm poucos pedidos por rodada: 500 e 620.
A primeira passada deu resultados contraditórios, então repeti cada uma, intercalando os servidores:
D 3 vezes, E 5 vezes. Valores: mediana das rodadas, com a faixa entre parênteses.

| Rodada | Servidor | n | Pedidos/s | TTFB mediana | p95 | p99 |
|---|---|---|---|---|---|---|
| D. 50 pessoas, tempo real | referência | 3 | 10,0 | 6,1 (2,3–11,8) | 37,2 (31,8–48,2) | 87,3 (73,0–112,9) |
| | `friend-cine-media` | 3 | 10,0 | 8,4 (7,2–47,2) | 140,3 (104–2336) | 249 (178–5583) |
| | `friend-cine-media` aquecido | 3 | 10,0 | 8,1 (7,6–11,3) | **36,5** (25,6–178) | **64,8** (35,8–259) |
| E. 20 pessoas, um token | referência | 5 | 1416 (1244–1553) | 3,5 (2,7–3,7) | 10,5 (9,5–15,0) | 19,8 (13,8–21,8) |
| | `friend-cine-media` | 5 | 1352 (1282–1465) | 5,3 (5,0–6,1) | 15,3 (12,8–17,9) | 21,0 (17,9–21,4) |
| E, um token por pessoa, cache de token frio | `friend-cine-media` | 5 | 1252 (666–1402) | 6,4 (5,5–13,8) | 19,0 (13,0–44,5) | 31,2 (17,5–62,3) |
| E, um token por pessoa, cache de token quente | `friend-cine-media` | 5 | 1181 (394–1465) | 7,5 (5,3–14,4) | 19,4 (13,6–135) | 27,7 (19,0–200) |

- "Aquecido": `POST /controle/aquecer` com `{"prefixo":"1/"}`, espera de 10 s, depois a rodada.
- Cache de token frio: `MEDIA_TOKEN_CACHE=1` com `-token-por-pessoa`, e as métricas do servidor deram
  641 falhas e nenhum acerto. Quente: padrão de 65536, com 620 acertos e 21 falhas.

### O que cada otimização ganhou

| Otimização | Ganhou? | Decisão |
|---|---|---|
| Envio pelo kernel, caches de metadado e de arquivo pequeno (juntos) | sim: A e B com vazão 1,5–2× maior e p99 à metade | ficam ligados |
| Cache de token conferido | não deu para ver no HTTP: frio e quente dentro do ruído, porque o HMAC custa cerca de 4 µs e o pedido custa milissegundos. No benchmark de Go ele dá 60× por conferência e zero alocações (`docs/decisoes.md`) | fica ligado, pelo ganho de CPU medido no benchmark (a 100 mil pedidos/s, cerca de 0,4 núcleo a menos). Reavaliar com carga maior no Linux |
| Aquecimento a pedido da API (`/controle/aquecer`) | indício: em D o p95 foi de 140 para 36,5 ms e empatou com a referência, mas a faixa é larga | é uma rota sob demanda, sem padrão a ligar; fica disponível |
| Leitura antecipada (`MEDIA_READAHEAD`) | não medida: no Windows a função não faz nada (só existe no Linux) | **fica desligada por padrão**, como o desenho manda, até ser medida no Linux |

### O que ficou pior, e por quê

- **D sem aquecimento:** a cauda ficou pior que a da referência, com uma variação enorme entre rodadas
  (p99 de 178 ms a 5,6 s). Com aquecimento, empatou.
- **E:** a mediana ficou 1,8 ms pior e o p99 empatou.
- **Causa encontrada para parte disso:** no Windows, `os.Root.Open` abre o caminho pasta por pasta.
  Medido isolado neste mesmo arquivo (`1/1/video/seg-00005.m4s`):

| Benchmark (Windows, `-count 3`) | ns/op | alocações |
|---|---|---|
| `os.Open`, em série | 33.700–84.600 | 3 |
| `os.Root.Open`, em série | 135.800–273.100 | 20 |
| `os.Open`, 16 goroutines | 40.000–40.500 | 3 |
| `os.Root.Open`, 16 goroutines | 78.700–97.500 | 20 |

  São 2 a 4 vezes mais por abertura, e o arquivo grande é aberto a cada pedido. Isso explica a diferença
  pequena de E. Não explica sozinho os segundos de cauda de D, que parecem ser rajadas da máquina (o
  antivírus do Windows varre arquivos na abertura, e a referência também sofre isso, só que menos).
- No Linux, onde fica a produção, o `os.Root` resolve o caminho com uma única chamada `openat2`
  confinada. Esta diferença não deve se repetir lá, mas isso **não foi medido**.
- O confinamento por `os.Root` é decisão fechada do desenho e fica. Se no Linux a abertura por pedido
  aparecer no perfil, o próximo passo é guardar o descritor aberto (servindo por `ReadAt`, o que custa o
  envio pelo kernel) e comparar.

## Pendências

- A linha de base não passou pela sala escalonada em tempo real (`-tempo-real -entrada 30s`) nem por vários playables ao mesmo tempo; o gerador já aceita `-playables`, o simulador usa um playlist por rodada.
- Nada foi medido em rede de verdade nem com o cliente em outra máquina: a limitação é a do loopback.
- Benchmarks de Go do caminho quente (token, pedaço pequeno e grande) pertencem ao núcleo do servidor, não a esta ferramenta (estão em `docs/decisoes.md`).
- Repetir tudo no Linux (a produção): a leitura antecipada ligada e desligada em A e B, o custo do `os.Root`, e D com o cache de arquivos do sistema frio (no Windows não há como esvaziá-lo sem privilégio, então "frio" e "quente" aqui são aproximados).
- Medir o custo do repasse da API (o roteiro está em `docs/midia.md`, tabela de resultados ainda vazia).
- D e E com mais repetições ou mais pessoas, para reduzir a faixa.
