# friend-cine-media

Servidor de mídia em Go: serve a pasta `MEDIA_DIR` (playlists HLS, pedaços `.m4s`, legendas) por link
assinado e é orquestrado pela API numa porta de controle. Só a biblioteca padrão, um binário estático.

É uma das três peças instaláveis do Friend Cine (a API e a web são as outras), com scripts próprios em
`scripts/`. Instala-se como serviço (OpenRC, `friend-cine-media`), escuta só em `127.0.0.1` e é alcançado
pela API por endereço e segredo configurados. A API o usa: assina os links, repassa `/s/*` a ele e o acompanha pelo canal de controle
(`docs/midia.md`; desenho em `docs/design/2026-12-09-midia-pelo-servidor-go-design.md`).

## Instalar, configurar, implantar

Tudo parte da raiz do repositório, na máquina de desenvolvimento (Linux, macOS ou Git Bash no Windows), e
precisa do Go 1.27 só aqui: o servidor não instala nada. O destino é o mesmo do `scripts/implantar.sh`:
`.env.implantar` (fora do git) com `FCINE_SSH=usuario@servidor` e `FCINE_DIR=/caminho/do/projeto`, e o SSH
entrando por chave.

1. **Configurar, uma vez:**

   ```sh
   apps/media/scripts/configurar.sh                 # pasta de mídia = FCINE_DIR/data/media
   apps/media/scripts/configurar.sh --dir /outra    # ou a pasta que a API usa lá (o DATA_DIR dela, mais /media)
   ```

   Cria `apps/media/.env.producao` (permissão 600, fora do git) a partir do `.env.example`, com os dois
   segredos novos (assinatura dos links e controle), gerados com `/dev/urandom`. Nada secreto é impresso.
   Rodar de novo não troca nada; só gera o que estiver em branco. O script diz o que copiar para o
   `.env.producao` da API, que precisa dos mesmos valores:

   | Linha na API | Valor |
   |---|---|
   | `MEDIA_SIGNING_KEY`, `MEDIA_SIGNING_KEY_ID`, `MEDIA_CONTROL_TOKEN` | iguais aos de `apps/media/.env.producao` (`grep -E '^MEDIA_(SIGNING_KEY\|SIGNING_KEY_ID\|CONTROL_TOKEN)=' apps/media/.env.producao >> .env.producao` copia sem mostrar) |
   | `MEDIA_URL` | `http://127.0.0.1:4100` |
   | `MEDIA_CONTROL_URL` | `http://127.0.0.1:4101` |
   | `MEDIA_PUBLIC_URL` | vazio (links relativos, pela API) |

   A API não lê `MEDIA_DIR` (ela grava em `DATA_DIR/media`). Que as duas peças vejam a mesma pasta é
   conferido pela saúde da API: com o Go em `127.0.0.1`, ela grava um arquivo de sonda e o pede pelo Go;
   se não voltar, `mediaServer` fica `dir_mismatch`.

2. **Implantar:**

   ```sh
   apps/media/scripts/implantar.sh --dry-run   # só mostra o que faria
   apps/media/scripts/implantar.sh
   ```

   Compila aqui para linux (`CGO_ENABLED=0`, `MEDIA_ARQ=amd64` por padrão, ou `arm64`), envia por `scp` o
   binário, o `.env.producao` e o modelo do serviço, e no servidor: guarda o binário em
   `apps/media/dist/friend-cine-media`, grava o `.env` da peça (com cópia do anterior se mudou), instala ou
   atualiza o serviço `/etc/init.d/friend-cine-media` (modelo em `scripts/servico/`), liga no boot e reinicia.
   No fim confere que o controle responde (401 sem token, que prova que subiu, sem usar o segredo). Pode rodar
   de novo à vontade. `--so-compilar` só compila (em `MEDIA_SAIDA`, padrão `apps/media/dist/`), sem SSH.

   O serviço roda como `MEDIA_USER` (abaixo), nunca como root, reinicia sozinho se cair (`supervise-daemon`), escreve em
   `/var/log/friend-cine-media.log` e depende da rede. Publique nesta ordem: configurar, implantar a peça,
   e só então `scripts/implantar.sh tudo` para a API.

3. **Desfazer** (no servidor, como root): pare e tire o serviço, depois apague o binário e o `.env`:

   ```sh
   rc-service friend-cine-media stop
   rc-update del friend-cine-media default
   rm /etc/init.d/friend-cine-media
   rm -r /caminho/do/projeto/apps/media/dist /caminho/do/projeto/apps/media/.env /caminho/do/projeto/apps/media/.env.bak-*
   ```

   Aqui, `apps/media/.env.producao` pode ir junto. Sem a peça, a API nova não tem vídeo: desfaça a API antes.

   Compilar no próprio servidor fica como alternativa (`apk add go`; o módulo pede Go 1.27, e um Go mais
   velho baixa o 1.27 sozinho); nada disso é instalado por estes scripts.

### Usuário e permissões

O serviço roda como um usuário de sistema só dele, sem senha e sem shell: `MEDIA_USER` no `.env` da peça; sem a
chave, `friend-cine-media` quando a implantação entra como root, senão quem entrou. `root` é recusado. O servidor
ignora a chave: só os scripts leem.

O `implantar.sh` prepara tudo antes de reiniciar: cria o usuário, deixa o `.env` com root e o grupo dele (640), o
log `/var/log/friend-cine-media.log` com ele (600) e prova, como ele, que lista `MEDIA_DIR` e executa o binário. Se
a pasta de mídia é de outro usuário (a API, na mesma máquina), o serviço entra no grupo dono dela, só para ler; se
ainda assim não ler, a implantação para e diz o que falta. Com a API na mesma máquina, prepare a API primeiro.

Numa máquina só da peça, sem o `implantar.sh`: copie o binário para `dist/` e o `.env` para a pasta da peça e rode,
como root, `sh scripts/preparar.sh [--dir /pasta/da/peça] [--user nome]`. Dê leitura da mídia ao grupo do usuário
(`chgrp -R` e `chmod -R g+rX`), se ela for de outro dono.

### Desenvolvimento

```sh
npm run dev:media
```

Roda `go run` neste checkout. Na primeira vez cria `apps/media/.env.dev` (fora do git) do `.env.example`, com
segredos novos só de desenvolvimento e `MEDIA_DIR` em `data/media` (a pasta que a API usa no dev), e diz que a
API precisa de `MEDIA_SIGNING_KEY`, `MEDIA_SIGNING_KEY_ID` e `MEDIA_CONTROL_TOKEN` iguais aos de lá. Nunca use
os segredos de produção no dev. O `npm run dev` não sobe a peça.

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

Em produção e no dev os scripts acima criam o arquivo; à mão, copie `.env.example` para `.env` e ajuste; o `.env.example` comenta cada linha. O ambiente do processo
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
| `MEDIA_MAX_CONN_POR_IP` | `256` | conexões simultâneas por IP; atrás da API todas chegam de `127.0.0.1`, então tem de ficar acima dos 200 repasses simultâneos que a API admite |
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

# saúde: versão, tempo no ar, arranque (id aleatório do processo, muda a cada reinício), disco livre, mídia acessível, ids das chaves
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
