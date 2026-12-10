# Instalação, serviço e atualização

Os scripts do Linux e do macOS ficam em `scripts/`. Tudo passa por um ponto de entrada, em POSIX `sh` (não precisa de bash, roda no ash do Alpine). O Windows tem os `.bat` e `.ps1` em `scripts/windows/`. O vídeo depende de uma segunda peça, o servidor de mídia em Go, instalada pelos scripts de `apps/media/scripts/` (seção "Servidor de mídia" abaixo).

## Comandos

```sh
scripts/friend-cine.sh instalar [--servico]
scripts/friend-cine.sh executar
scripts/friend-cine.sh start | stop | restart | status
scripts/friend-cine.sh update
scripts/friend-cine.sh remover-servico
scripts/friend-cine.sh torrent
scripts/friend-cine.sh preparar
```

| Comando           | O que faz                                                                                                                       |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| `instalar`        | Instala o que faltar (Node 24+, FFmpeg), cria o `.env`, roda `npm ci` e a montagem. Com `--servico`, registra o serviço também. |
| `executar`        | Roda no terminal, sem serviço. Ctrl+C encerra.                                                                                  |
| `start`/`stop`/`restart`/`status` | Controlam o serviço.                                                                                    |
| `update`          | `git pull --ff-only`, cópia do banco em `DATA_DIR/backups/`, `npm ci`, montagem, instalação do Transmission se o `.env` tem `TRANSMISSION_URL` e o Alpine ainda não o tem, e reinício do serviço (sem serviço, só avisa para reiniciar). |
| `torrent`         | Instala e configura o Transmission no Alpine e grava as chaves `TRANSMISSION_*` no `.env` (seção Torrent). |
| `preparar`        | Cria o usuário do serviço e acerta as permissões (seção Usuário e permissões). O `instalar --servico`, o `update` e o `torrent` já chamam. |
| `remover-servico` | Tira o serviço do sistema. A pasta `data/` fica como está.                                                                      |

Todos aceitam `--dry-run`: mostram o que fariam e não alteram nada. `update` só funciona numa pasta baixada com `git clone`; se o `git pull` não puder avançar (alterações locais), ele para sem mexer em nada. A cópia do banco é `fcine-AAAAMMDD-HHMMSS.sql` no MariaDB/MySQL (`mariadb-dump --single-transaction`, ou `mysqldump`; a senha vai por `MYSQL_PWD`, nunca na linha de comando; no Alpine, `apk add mariadb-client`) e `.db` no SQLite; se ela falhar, o `update` para antes do `npm ci`. As cópias antigas não são apagadas.

## Distros e pacotes

| Sistema                         | Gerenciador | Node                         | Serviço                                          |
| ------------------------------- | ----------- | ---------------------------- | ------------------------------------------------ |
| Debian, Ubuntu                  | `apt-get`   | pacote oficial do nodejs.org | systemd: `/etc/systemd/system/friend-cine.service` |
| Fedora, Rocky/RHEL              | `dnf`       | pacote oficial do nodejs.org | systemd (igual)                                  |
| Arch                            | `pacman`    | pacote oficial do nodejs.org | systemd (igual)                                  |
| Alpine 3.23+                    | `apk`       | `apk add nodejs npm`         | OpenRC: `/etc/init.d/friend-cine`                |
| macOS                           | Homebrew    | `node@24`                    | launchd: `~/Library/LaunchAgents/com.friendcine.plist` |

Outras distros: instale Node 24+ e FFmpeg à mão e use `executar`. O serviço é escolhido pelo que a máquina usa (`/run/systemd/system`, `/sbin/openrc-run`, macOS), não pelo nome da distro.

### Alpine

- Precisa do **Alpine 3.23 ou mais novo** (ou edge): o 3.22 traz Node 22, e o Node de nodejs.org é para glibc, não roda em musl.
- `instalar` faz `apk add --no-cache openssl nodejs npm ffmpeg` com `doas` ou `sudo` (ou direto, como root). O `openssl` é a biblioteca que o Prisma procura.
- O `better-sqlite3` tem binário pronto para musl em x64 e arm64. Em outra CPU, rode antes `apk add python3 make g++` para o npm compilar.
- NVENC (placa NVIDIA) não funciona no Alpine; Intel e AMD precisam de `intel-media-driver` ou `mesa-va-gallium`. Sem driver, a conversão usa o processador.

## O serviço

Modelos em `scripts/unix/servico/` (`friend-cine.service`, `friend-cine.openrc`, `friend-cine.plist`). O `instalar --servico` troca os marcadores pela pasta onde o projeto está, pelo `node` do PATH (caminho absoluto) e pelo usuário do serviço (seção seguinte), e instala com `doas`/`sudo` quando precisa de administrador. O serviço roda `node --env-file-if-exists=.env apps/api/dist/index.js` dentro da pasta do projeto, como esse usuário e não como root, e reinicia sozinho se cair (systemd).

Logs: `journalctl -u friend-cine -f` (systemd), `/var/log/friend-cine.log` (OpenRC), `~/Library/Logs/friend-cine.log` (macOS).

Cuidados:

- **Mover a pasta do projeto** invalida o serviço: rode `instalar --servico` de novo na pasta nova.
- **SELinux (Rocky, RHEL, Fedora):** o script avisa quando ele está ativo. O Node instalado em `~/.local` ou o projeto em `/home` podem ser barrados pelo SELinux; se o serviço não subir, veja `journalctl -u friend-cine` e `ausearch -m avc`. Esse caso não foi testado.
- **Firewall:** o script só lembra o comando para liberar a porta, nunca altera o firewall.
- **macOS:** é um LaunchAgent do usuário (sem root): sobe quando você entra na sessão.

## Usuário e permissões

Nenhum serviço roda como root. São dois usuários de sistema, sem senha e sem shell, um por peça:

| Chave | Onde | Vale para | De fábrica |
|---|---|---|---|
| `FCINE_USER` | `.env` da raiz | API e torrent | `friend-cine` quando quem instala é root; senão, quem chamou o script |
| `MEDIA_USER` | `apps/media/.env` | servidor de vídeo | `friend-cine-media` quando a implantação entra como root; senão, quem entrou |

O nome leva letras minúsculas, números, `_` e `-`, começando por letra; `root` é recusado. A API e o servidor de vídeo ignoram essas chaves: só os scripts leem.

`scripts/friend-cine.sh preparar` deixa a API e o torrent prontos, e pode rodar quantas vezes quiser (só faz o que falta; `--dry-run` mostra sem mexer):

1. Cria o grupo e o usuário, e o põe em `video` e `render` se a máquina os tiver (aceleração por placa de vídeo).
2. Confere, como esse usuário, que ele executa o Node e o FFmpeg e lê a pasta do projeto. Se não, para antes de mexer em qualquer coisa.
3. Passa `DATA_DIR` para ele e a deixa em 751. A pasta toda só na primeira vez; depois, só o que o `update` e o `torrent` gravam como administrador (`backups`, `transmission`, `torrents`). `DATA_DIR` do sistema (`/etc`, `/usr`...), de primeiro nível (`/opt`, `/srv`) ou com caractere fora de letras, números, `.`, `_`, `-` e `/` é recusado.
4. Acerta o `.env` e, no OpenRC, os logs.
5. Regrava os arquivos de serviço que mudaram e reinicia o que mudou.

| O quê | Dono | Modo |
|---|---|---|
| Código (a pasta do projeto) | quem instalou (root na produção); o serviço só lê | como está |
| `.env` da raiz | root, grupo de `FCINE_USER` | 640 |
| `DATA_DIR` | `FCINE_USER` | 751 na pasta; dentro, como a API cria |
| `DATA_DIR/backups` e `DATA_DIR/transmission` | `FCINE_USER` | 700 |
| `/var/log/friend-cine.log`, `friend-cine-torrent.log` | `FCINE_USER` | 600 |
| `apps/media/.env` | root, grupo de `MEDIA_USER` | 640 |
| `/var/log/friend-cine-media.log` | `MEDIA_USER` | 600 |

O `update` e o `torrent` continuam rodando como administrador (baixam código, montam, copiam o banco); o que gravam em `DATA_DIR` volta para o usuário do serviço no fim. O serviço não consegue alterar o próprio código nem o `.env`, que é do root e ele só lê pelo grupo.

O servidor de vídeo se prepara pela implantação dele (`apps/media/scripts/implantar.sh`) ou, numa máquina só dele, por `apps/media/scripts/preparar.sh`. Ele não entra no grupo da API (leria o `.env` dela): com a mídia dentro de `DATA_DIR`, atravessa a pasta pelo 751 e lê a mídia, que a API cria legível; por isso prepare a API primeiro. Limite conhecido: pelo 751, qualquer usuário da máquina que saiba o caminho de um arquivo de `DATA_DIR` criado legível (o banco SQLite, se for o caso) consegue lê-lo, sem conseguir listar a pasta; `backups` e `transmission` ficam fechados. Isso acaba quando a mídia tiver pasta própria.

Na produção, a primeira troca é `scripts/implantar.sh update` (derruba as salas) e depois `apps/media/scripts/implantar.sh`. Confira com `ps -o user,args | grep -e node -e friend-cine-media -e transmission`: nenhum como root.

**Voltar para o root:** volte o código para antes desta mudança (`git revert` do commit dela), rode `scripts/friend-cine.sh instalar --servico` e `apps/media/scripts/implantar.sh` de novo, e devolva os dados: `chown -R root:root <DATA_DIR> /var/log/friend-cine*.log`. Os usuários criados podem ficar ou sair com `deluser`.

Sem administrador, no próprio computador, nada muda: o serviço roda como quem chamou o script. No macOS é sempre o usuário da sessão.

## Implantar de outra máquina

`scripts/implantar.sh` roda na máquina de desenvolvimento (Linux, macOS ou Git Bash no Windows) e cuida de um servidor por SSH. O `.env` do servidor é gerido aqui, num `.env.producao` fora do git, e enviado por cima do de lá.

| Comando | O que faz |
| --- | --- |
| `puxar-env` | Traz o `.env` do servidor para `.env.producao` (o anterior vira `.env.producao.bak-<data>`). |
| `env` | Envia `.env.producao` ao servidor: o `.env` de lá vira `.env.bak-<data>`, o novo entra com modo 0600 e sem CRLF. |
| `update` | Roda `scripts/friend-cine.sh update` no servidor. |
| `tudo` | `env` e depois `update`. |

O destino fica em `.env.implantar`, também fora do git: `FCINE_SSH=usuario@servidor` e `FCINE_DIR=/caminho/do/projeto`. O SSH tem de entrar por chave (o script usa `BatchMode`). Nenhum valor do `.env` é impresso. Para ligar o torrent num servidor que ainda não o tem: ponha as três chaves `TRANSMISSION_*` no `.env.producao` (senha de 24 ou mais letras e números) e rode `scripts/implantar.sh tudo`; o `update` instala o Transmission com essa senha.

## Servidor de mídia (a segunda peça)

O vídeo depende de duas peças no ar: a API (serve o site, assina os links e repassa o pedido) e o servidor de mídia (`apps/media`, em Go), que lê os arquivos e só os entrega a quem tem um link assinado. Com o servidor de mídia fora do ar o site abre, mas nenhum vídeo toca: o player diz "O servidor de vídeo está fora do ar". Como o vídeo chega, a validade do link e a revogação estão em [mídia](midia.md#a-mídia-sai-pelo-servidor-em-go); os detalhes da peça, em `apps/media/README.md`.

### O que roda onde

| Peça | O que é | Escuta | Serviço e scripts |
|---|---|---|---|
| Web | o build do SvelteKit, servido pela API (ainda não é uma peça instalada à parte) | (a da API) | (os da API) |
| API | Fastify: site, sockets, conversão e o repasse de `/s/*` | `PORT` (4000), a única porta que as pessoas alcançam | serviço `friend-cine`; `scripts/friend-cine.sh`, `scripts/implantar.sh` |
| Servidor de mídia | Go, só a biblioteca padrão | `127.0.0.1:4100` (dados, só a API alcança) e `127.0.0.1:4101` (controle) | serviço `friend-cine-media` (`/etc/init.d/friend-cine-media`, log `/var/log/friend-cine-media.log`); `apps/media/scripts/` |

Nenhuma porta nova para fora. O navegador só fala com a API; ela repassa `/s/*` ao Go por `127.0.0.1`. As duas peças ficam na mesma máquina: a API grava a conversão em `DATA_DIR/media` e o Go lê dali.

### Ordem de subir

No servidor: primeiro o servidor de mídia, depois a API (o serviço de mídia reinicia sozinho se cair; o da API, no OpenRC, não). A API também sobe sem o Go e o acompanha: quando ele volta, o vídeo volta sozinho em até 10 s. No desenvolvimento, `npm run dev:media` num terminal e `npm run dev` (API e web) em outro: o `npm run dev` não sobe o Go. O modo simulado da web não precisa dele.

### As variáveis das duas peças

Mesmo nome e mesmo valor nos dois `.env`, exceto onde a tabela diz o contrário. Nunca copie um segredo à mão para um chat ou documento: os scripts os passam só por arquivo.

| `.env` / `.env.producao` da API (raiz) | `.env` da peça (`apps/media/.env.producao`, ou `.env.dev` no desenvolvimento) |
|---|---|
| `MEDIA_URL` (o endereço do Go: `http://127.0.0.1:` e a porta de dados) | `MEDIA_LISTEN` (o mesmo endereço, sem o `http://`) |
| `MEDIA_CONTROL_URL` (idem, porta de controle) | `MEDIA_CONTROL_LISTEN` |
| `MEDIA_CONTROL_TOKEN` | `MEDIA_CONTROL_TOKEN` (o mesmo valor) |
| `MEDIA_SIGNING_KEY` | `MEDIA_SIGNING_KEY` (o mesmo valor) |
| `MEDIA_SIGNING_KEY_ID` (padrão `1`) | `MEDIA_SIGNING_KEY_ID` (o mesmo valor) |
| `MEDIA_LINK_TTL_S` (opcional, padrão 6 h) | — |
| `MEDIA_PUBLIC_URL` (vazio: links relativos, pela API) | — |
| — (a API grava em `DATA_DIR/media` e não lê `MEDIA_DIR`) | `MEDIA_DIR`: o caminho absoluto desse `DATA_DIR/media` |
| — | `MEDIA_MAX_CONN_POR_IP`: acima de 200, o teto de repasses simultâneos da API (todos chegam de `127.0.0.1`; o de fábrica, 256, cobre com pouca folga); o modelo traz 4096 |

Os segredos têm no mínimo 32 bytes. Com os dois `.env` diferentes, a saúde da API (`GET /api/v1/health`) diz `key_mismatch` (o id da chave não bate) e o vídeo não toca. O `configurar.sh` da peça não lista `MEDIA_DIR` entre as linhas para a API, porque ela não a lê. O que garante que as duas peças enxergam a mesma pasta é a saúde: com o Go em `127.0.0.1`, a API grava um arquivo de sonda em `DATA_DIR/media/sonda/` e o pede pelo Go; se não voltar, `mediaServer` fica `dir_mismatch` ([mídia](midia.md#se-o-servidor-de-mídia-cai)).

### Instalar a peça, pelos scripts dela

Da raiz do repositório, na máquina de desenvolvimento (precisa de Go 1.27 só aí; o servidor não instala nada). O destino é o mesmo do `scripts/implantar.sh` (`.env.implantar`, com SSH por chave).

```sh
apps/media/scripts/configurar.sh                 # uma vez: gera os dois segredos em apps/media/.env.producao
apps/media/scripts/implantar.sh --dry-run        # só mostra o que faria
apps/media/scripts/implantar.sh                  # compila para linux, envia o binário e o .env, instala o serviço e reinicia
```

Detalhes (a pasta de mídia, `MEDIA_ARQ`, o que o implantar grava no servidor, desfazer) estão em `apps/media/README.md`.

### Publicar a mídia por link assinado (roteiro para o dono)

Nada daqui roda sozinho: é a ordem a seguir quando a frente for publicada. Esta frente não tem migração.

Antes: anote o commit em execução no servidor (`git -C <FCINE_DIR> rev-parse --short HEAD`) e faça a cópia do banco, como nas outras frentes.

1. **Configurar a peça**, uma vez: `apps/media/scripts/configurar.sh` (se a pasta de mídia do servidor não for `FCINE_DIR/data/media`, use `--dir`). Ponha no `.env.producao` da API, pelos nomes da tabela acima, `MEDIA_SIGNING_KEY`, `MEDIA_SIGNING_KEY_ID` e `MEDIA_CONTROL_TOKEN` (copie sem mostrar: `grep -E '^MEDIA_(SIGNING_KEY|SIGNING_KEY_ID|CONTROL_TOKEN)=' apps/media/.env.producao >> .env.producao`) e, à mão, `MEDIA_URL=http://127.0.0.1:4100` e `MEDIA_CONTROL_URL=http://127.0.0.1:4101`, com `MEDIA_PUBLIC_URL` vazio.
2. **Implantar a peça:** `apps/media/scripts/implantar.sh --dry-run` e depois sem a opção.
3. **Implantar a API:** `scripts/implantar.sh tudo`.

Conferir depois:

- `rc-service friend-cine-media status` no ar, e `GET /api/v1/health` com `mediaServer: "up"`.
- Tocar um filme pela LAN e pelo túnel, e o Chromecast pelos dois ([roteiro](#conferência-com-o-chromecast)).
- `/s/x/1/a.m3u8` (token inventado) responde 403 `proibido`, e o master sem `?t=` responde 403. `/media/*` não serve mais vídeo (devolve a página do site, nunca um arquivo).
- Sair da conta noutro navegador (ou encerrar o aparelho em `/admin/sessoes`): o vídeo dele para no próximo pedaço (o que já está no buffer, até 60 s, ainda toca).
- `rc-service friend-cine-media restart` e, em até 10 s (a API detecta o reinício e reenvia as revogações antes de repassar), a sessão que saiu continua recusada.
- O log da API (`/var/log/friend-cine.log`) mostra `/s/***/` nas linhas de pedido. Copie um pedaço do endereço de um pedaço de vídeo (aba Rede do navegador) e procure no log: não pode aparecer, nem do `/s/` nem do `?t=` do master.

### Voltar atrás

- **A frente inteira:** reverter os commits da frente no ramo publicado (ache-os por `git log --format='%h %s' 8cbf706..`, do mais novo ao mais velho; o da Task 1 só mexe em teste e pode ficar) e `scripts/implantar.sh update`. Volta o `/media` aberto, servido pela API; telas abertas com link assinado param, e recarregar resolve. Depois, na peça, no servidor e como root: `rc-service friend-cine-media stop`, `rc-update del friend-cine-media default`, `rm /etc/init.d/friend-cine-media` e apagar o binário (`apps/media/dist/`) e o `.env` dela. As linhas `MEDIA_*` no `.env` da API podem ficar: a API antiga as ignora.
- **Só a peça, com a API nova no ar:** não dá. Sem o Go não há vídeo.

### Conferência com o Chromecast

Nunca foi conferida num aparelho com o link assinado. Precisa de um Chromecast de verdade, do Chrome (o botão de transmitir) e da frente publicada, ou de uma API local que a TV alcance. O aparelho busca o master na origem da aba, então a aba tem de estar no endereço que a TV enxerga (o IP da LAN, não `localhost`). Faça o roteiro duas vezes, uma pela LAN (a aba em `http://<ip-da-LAN>:4000`) e outra pelo túnel (a aba no endereço do túnel):

1. Abra um filme com legenda e transmita: a TV começa de onde o player estava. Observe se a legenda padrão liga sozinha (pendência antiga, ver [mídia](midia.md)).
2. Pause, retome e pule pela barra: a TV acompanha, sem erro.
3. Troque a legenda e, se o filme tiver mais de uma, o áudio.
4. Noutra aba ou navegador, saia da conta (ou encerre o aparelho em `/admin/sessoes`): a TV para quando acabar o que já baixou.
5. Pause por mais de 7 horas (a validade é de 6 a 7 horas; num ambiente de teste, um `MEDIA_LINK_TTL_S` baixo, de 60 s, mostra o mesmo) e dê play: a TV não renova sozinha; transmitir de novo funciona.

Anote em cada passo, LAN e túnel, o que viu. A TV parar de tocar em qualquer passo, na LAN ou no túnel, é falha da frente.

### Windows

`instalar.bat` e `iniciar.ps1` (`scripts/windows/iniciar.ps1`) sobem só a API: o servidor de mídia não entrou nesses scripts nesta frente. Uma instalação pelo Windows fica **sem vídeo** até a frente seguinte; no desenvolvimento, `npm run dev:media` (precisa de Go 1.27).

## Torrent

`scripts/friend-cine.sh torrent [--dry-run] [--sim]` instala e configura o Transmission, o motor de torrent do Friend Cine. Só o Alpine é automatizado; em outro sistema o comando explica a configuração e sai sem alterar nada.

No Alpine ele, depois de perguntar (`--sim` pula a pergunta; o `update` usa assim quando o `.env` já traz `TRANSMISSION_URL` e o pacote falta):

1. Instala o pacote: `apk add --no-cache transmission-daemon` (com `doas`/`sudo`, ou direto como root).
2. Para o serviço, se já existir (o Transmission regrava o `settings.json` ao sair), e grava `<DATA_DIR>/transmission/settings.json` (modo 0600, também ao rodar de novo; a pasta `transmission/` nasce 0700) como o usuário que chamou o script, o mesmo do serviço do Friend Cine: RPC só em `127.0.0.1:9091` com usuário `friend-cine` e senha aleatória de 24 caracteres, `download-dir` em `<DATA_DIR>/torrents`, 2 downloads ao mesmo tempo, sem pré-alocação, `.part` nos incompletos, sem abrir a porta de pares no roteador (`port-forwarding-enabled` falso; a porta 51413 continua escutando no servidor, veja abaixo) e sem semear (`ratio-limit` 0). Chaves gravadas, sem a senha: `download-dir` = `<DATA_DIR>/torrents`, `download-queue-enabled` verdadeiro e `download-queue-size` 2, `incomplete-dir-enabled` falso (o incompleto fica na própria pasta, com `.part`), `rename-partial-files` verdadeiro, `port-forwarding-enabled` falso (só desliga UPnP e NAT-PMP), `preallocation` 0 (o espaço não é reservado de antemão: a reserva de disco do Friend Cine depende disso), `ratio-limit` 0 com `ratio-limit-enabled` verdadeiro, `rpc-enabled` e `rpc-authentication-required` verdadeiros, `rpc-bind-address` `127.0.0.1`, `rpc-username` `friend-cine`, `rpc-password` (a senha; o Transmission a troca por um hash no arquivo ao subir) e `umask` 2 (arquivos 0664 e pastas 0775; o Transmission roda como o mesmo usuário da API, que por isso já é dona do que ele grava, então não é o grupo que deixa a API mover e apagar).
3. Instala o serviço OpenRC `friend-cine-torrent` (`/etc/init.d/friend-cine-torrent`, a partir de `scripts/unix/servico/friend-cine-torrent.openrc`), liga no boot e inicia. Log: `/var/log/friend-cine-torrent.log`.
4. Grava no `.env` `TRANSMISSION_URL=http://127.0.0.1:9091/transmission/rpc`, `TRANSMISSION_USER=friend-cine` e `TRANSMISSION_PASSWORD`, trocando as linhas que já existirem. A senha nunca é impressa nem vai em argumento de comando; rodar de novo mantém a que já está no `.env`, se ela tiver o formato do script (24 ou mais letras e números, sem aspas nem espaço); senão o script avisa e gera outra.

Depois rode `scripts/friend-cine.sh restart` para o Friend Cine ler o `.env`. Para conferir: `rc-service friend-cine-torrent status`. Sem `TRANSMISSION_URL`, o Friend Cine sobe normalmente, sem torrent.

`DATA_DIR` com espaço, `$`, crase, aspas duplas, apóstrofo, barra invertida, `|` ou `&` faz o script parar com uma mensagem, antes de gravar qualquer coisa (o Transmission e o serviço não leriam o caminho direito).

**Conferir a rede.** `ss -ltn` deve mostrar o RPC em `127.0.0.1:9091` e a porta de pares em `*:51413`: `port-forwarding-enabled` falso só impede o Transmission de pedir ao roteador que a abra, ela escuta no servidor do mesmo jeito. Para não receber conexões de fora, bloqueie a entrada na 51413 (TCP e UDP) no firewall do host; o script nunca mexe no firewall.

**Serviço de fábrica.** O pacote também instala o serviço `transmission-daemon` (pelo `transmission-daemon-openrc`). Ele não deve ficar ligado no boot (`rc-update show` lista só `friend-cine-torrent`; se aparecer, `rc-update del transmission-daemon`), senão disputa as portas com o nosso.

**Firewall de saída (recomendado).** O torrent é aberto a todos, e o Transmission faz buscas de saída a mando de quem envia o torrent ou o link: um rastreador `http` ou um webseed (`url-list`) pode apontar para um endereço da rede interna (é um GET cego: a resposta não volta à pessoa), e, com DHT e PEX ligados (o padrão, que o script não muda), ele conecta em pares de qualquer IP, inclusive internos que um par anuncie. Ponha no host uma regra de saída que impeça o usuário do Transmission de falar com a rede interna (faixas privadas e link-local), salvo o que você precisar. O que o Friend Cine já faz está em [torrent](features/torrent.md#limites-e-riscos-conhecidos).

Em outro sistema, instale o Transmission, aplique as mesmas chaves do `settings.json` acima, rode-o como o usuário do serviço (`FCINE_USER`) e ponha as três chaves no `.env`.

## Backlog

- Serviço no Windows (tarefa agendada ou serviço do Windows) e `update` pelo GitHub no Windows.
- O servidor de mídia nos scripts do Windows (hoje a instalação pelo Windows fica sem vídeo).
- Provar o serviço de verdade em systemd, OpenRC e launchd (hoje há só simulação com `--dry-run` e verificação do arquivo gerado).
