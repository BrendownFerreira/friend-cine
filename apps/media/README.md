# friend-cine-media

Servidor de mídia em Go: serve a pasta `MEDIA_DIR` (playlists HLS, pedaços `.m4s`, legendas) por link
assinado e é orquestrado pela API numa porta de controle. Só a biblioteca padrão, um binário estático.

> Peça futura: o projeto ainda não a usa. Hoje a mídia sai da API; este módulo vive ao lado, com testes e
> medidas próprios, até a troca ser decidida.

## Compilar

Precisa de Go 1.27. De `apps/media/`:

```sh
# Linux (x86-64), a partir de qualquer sistema
GOOS=linux GOARCH=amd64 CGO_ENABLED=0 go build -trimpath \
  -ldflags "-s -w -X main.versao=$(git describe --always)" -o friend-cine-media ./cmd/friend-cine-media

# na própria máquina
CGO_ENABLED=0 go build -trimpath -ldflags "-s -w -X main.versao=$(git describe --always)" \
  -o friend-cine-media ./cmd/friend-cine-media
```

```powershell
# Windows (PowerShell)
$env:CGO_ENABLED = "0"
go build -trimpath -ldflags "-s -w -X main.versao=$(git describe --always)" -o friend-cine-media.exe ./cmd/friend-cine-media
```

`./friend-cine-media --versao` imprime a versão gravada (`dev` sem o `-X`).

## Configurar

Copie `.env.example` para `.env` e ajuste; o `.env.example` comenta cada linha. O ambiente do processo
vence o arquivo. Sem `MEDIA_DIR`, `MEDIA_SIGNING_KEY` ou `MEDIA_CONTROL_TOKEN` o servidor recusa subir e
diz qual variável falta (nunca mostra o valor).

| Variável | Padrão | Para quê |
|---|---|---|
| `MEDIA_DIR` | obrigatória | pasta servida (deve existir) |
| `MEDIA_LISTEN` | `0.0.0.0:4100` | endereço público (links assinados) |
| `MEDIA_CONTROL_LISTEN` | `127.0.0.1:4101` | endereço de controle (API) |
| `MEDIA_SIGNING_KEY` | obrigatória | segredo dos links, mínimo de 32 bytes |
| `MEDIA_SIGNING_KEY_ID` | `1` | id da chave (`[A-Za-z0-9_-]{1,32}`) |
| `MEDIA_CONTROL_TOKEN` | obrigatório | Bearer do controle; mínimo de 32 bytes se o controle não escuta em loopback |
| `MEDIA_CACHE_BYTES` | `67108864` | teto do cache de arquivos pequenos |
| `MEDIA_TOKEN_CACHE` | `65536` | tokens já conferidos que ficam guardados |
| `MEDIA_META_TTL` | `2s` | até quando o disco é revalidado (playlist reescrita aparece em até isso) |
| `MEDIA_MAX_CONN_POR_IP` | `256` | conexões simultâneas por IP |
| `MEDIA_READAHEAD` | `0` | leitura antecipada do próximo pedaço, só Linux (`0`/`1`) |
| `MEDIA_HEADER_TIMEOUT` | `10s` | prazo para o cabeçalho do pedido |
| `MEDIA_IDLE_TIMEOUT` | `120s` | conexão ociosa |
| `MEDIA_SHUTDOWN_TIMEOUT` | `30s` | prazo do encerramento limpo |
| `MEDIA_LOG_LEVEL` | `info` | `debug`, `info`, `warn` ou `error` |

Gere os segredos com `openssl rand -hex 32` (64 caracteres), ou, no PowerShell:

```powershell
-join ((1..32) | ForEach-Object { '{0:x2}' -f (Get-Random -Maximum 256) })
```

## Rodar

```sh
./friend-cine-media                 # lê .env, se existir
./friend-cine-media --env /etc/friend-cine/media.env
```

`--env` explícito com arquivo inexistente é erro (o padrão `.env` só é lido se existir).

O log sai em JSON na saída padrão; a linha `servidor no ar` traz os endereços reais, a pasta, o id da chave e
os tetos (nunca a chave nem o token). `Ctrl+C` ou `SIGTERM` encerram com prazo `MEDIA_SHUTDOWN_TIMEOUT`;
o mesmo faz `POST /controle/encerrar`.

**Modo vigiado**: com `--vigiado` o servidor também encerra quando a entrada padrão fecha. Serve para a
API lançá-lo como processo filho: se a API morrer, o pipe fecha e o servidor não fica órfão.

Códigos de saída: `0` saída limpa, `1` falha ao abrir a pasta ou escutar, `2` uso ou configuração inválidos.

## Formato do link

`/s/<token>/<caminho relativo a MEDIA_DIR>`, com token HMAC-SHA256 assinado pela API. O formato, a
validação e os vetores de teste para quem escreve o assinador estão em
[`contrato/token.md`](contrato/token.md) e `contrato/vetores.json`.

## Rotas de controle

Só na porta `MEDIA_CONTROL_LISTEN`, todas com `Authorization: Bearer <MEDIA_CONTROL_TOKEN>` (sem ele, 401).

```sh
AUTH="Authorization: Bearer $MEDIA_CONTROL_TOKEN"
C=http://127.0.0.1:4101

# saúde: versão, tempo no ar, disco livre, mídia acessível, ids das chaves
curl -H "$AUTH" $C/controle/saude

# métricas em JSON, ou em texto Prometheus
curl -H "$AUTH" $C/controle/metricas
curl -H "$AUTH" "$C/controle/metricas?formato=prometheus"

# trocar chaves (atual e, se quiser, a anterior; segredo com 32 bytes ou mais). 204
curl -X PUT -H "$AUTH" -d '{"atual":{"id":"2","segredo":"<segredo novo>"},"anterior":{"id":"1","segredo":"<segredo antigo>"}}' $C/controle/chaves

# revogar uma sessão até o instante (segundos Unix, no máximo 30 dias à frente). 204
curl -X POST -H "$AUTH" -d '{"sessao":"abc","ate":1893456000}' $C/controle/revogar

# aquecer um prefixo no cache; roda em segundo plano, um por vez (202; outro enquanto roda: 409)
curl -X POST -H "$AUTH" -d '{"prefixo":"12/"}' $C/controle/aquecer

# encerrar com prazo (202)
curl -X POST -H "$AUTH" $C/controle/encerrar
```

As chaves trocadas por `PUT /controle/chaves` vivem só na memória: depois de um reinício vale a do `.env`,
e a API deve reenviar as suas.

## Testes e medidas

```sh
go test ./... -race
go test ./internal/servir/ -bench . -benchmem
```

`TestPontaAPonta` (em `cmd/friend-cine-media`) sobe o binário em portas aleatórias contra uma árvore
temporária e exercita link assinado, `Range`, recusas, revogação, saúde e encerramento.

## Documentos

- [`docs/decisoes.md`](docs/decisoes.md): decisões de projeto e os números dos benchmarks.
- `docs/medidas.md`: medidas com a ferramenta de carga `friend-cine-carga`.
- [`contrato/`](contrato/): formato do token e vetores de teste.
- `../../docs/design/2026-12-08-servidor-de-midia-design.md`: o desenho.
