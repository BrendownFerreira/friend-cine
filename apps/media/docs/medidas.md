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
- Os números do desenho para comparar: o servidor novo tem de ser **no mínimo tão rápido quanto esta linha de base** em A, B e D, e não pior que a rota `/media` da API atual.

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

### Contra a rota `/media` da API atual

Não suba a API deste repositório com o `.env` da raiz: ele aponta para o banco de produção e a API aplica migrações ao iniciar. Use uma **cópia** com `.env` próprio, banco descartável e `DATA_DIR` apontando para a pasta de mídia de mentira (a API serve `DATA_DIR/media/`, então a pasta gerada tem de ficar em `<DATA_DIR>/media/`; gere com `-pasta <DATA_DIR>\media`). A rota não assina, então use `-base` sem token:

```powershell
& $f rodar -base http://127.0.0.1:<porta-da-api> -pessoas 100 -pedacos 60   # a base é a raiz de /media: ajustar -playlist para media/1/1/video/index.m3u8
```

Comparar as quatro rodadas lado a lado com a linha de base acima e registrar uma tabela nova aqui, com data, máquina e versão.

## Pendências

- A linha de base não passou pela sala escalonada em tempo real (`-tempo-real -entrada 30s`) nem por vários playables ao mesmo tempo; o gerador já aceita `-playables`, o simulador usa um playlist por rodada.
- Nada foi medido em rede de verdade nem com o cliente em outra máquina: a limitação é a do loopback.
- Benchmarks de Go do caminho quente (token, pedaço pequeno e grande) pertencem ao núcleo do servidor, não a esta ferramenta.
