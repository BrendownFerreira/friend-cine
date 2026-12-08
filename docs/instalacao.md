# Instalação, serviço e atualização

Os scripts do Linux e do macOS ficam em `scripts/`. Tudo passa por um ponto de entrada, em POSIX `sh` (não precisa de bash, roda no ash do Alpine). O Windows tem os `.bat` e `.ps1` em `scripts/windows/`.

## Comandos

```sh
scripts/friend-cine.sh instalar [--servico]
scripts/friend-cine.sh executar
scripts/friend-cine.sh start | stop | restart | status
scripts/friend-cine.sh update
scripts/friend-cine.sh remover-servico
scripts/friend-cine.sh torrent
```

| Comando           | O que faz                                                                                                                       |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| `instalar`        | Instala o que faltar (Node 24+, FFmpeg), cria o `.env`, roda `npm ci` e a montagem. Com `--servico`, registra o serviço também. |
| `executar`        | Roda no terminal, sem serviço. Ctrl+C encerra.                                                                                  |
| `start`/`stop`/`restart`/`status` | Controlam o serviço.                                                                                    |
| `update`          | `git pull --ff-only`, cópia do banco em `DATA_DIR/backups/`, `npm ci`, montagem, instalação do Transmission se o `.env` tem `TRANSMISSION_URL` e o Alpine ainda não o tem, e reinício do serviço (sem serviço, só avisa para reiniciar). |
| `torrent`         | Instala e configura o Transmission no Alpine e grava as chaves `TRANSMISSION_*` no `.env` (seção Torrent). |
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

Modelos em `scripts/unix/servico/` (`friend-cine.service`, `friend-cine.openrc`, `friend-cine.plist`). O `instalar --servico` troca os marcadores pela pasta onde o projeto está, pelo `node` do PATH (caminho absoluto) e pelo usuário que chamou o script, e instala com `doas`/`sudo` quando precisa de administrador. O serviço roda `node --env-file-if-exists=.env apps/api/dist/index.js` dentro da pasta do projeto, como esse usuário e não como root, e reinicia sozinho se cair (systemd).

Logs: `journalctl -u friend-cine -f` (systemd), `/var/log/friend-cine.log` (OpenRC), `~/Library/Logs/friend-cine.log` (macOS).

Cuidados:

- **Mover a pasta do projeto** invalida o serviço: rode `instalar --servico` de novo na pasta nova.
- **SELinux (Rocky, RHEL, Fedora):** o script avisa quando ele está ativo. O Node instalado em `~/.local` ou o projeto em `/home` podem ser barrados pelo SELinux; se o serviço não subir, veja `journalctl -u friend-cine` e `ausearch -m avc`. Esse caso não foi testado.
- **Firewall:** o script só lembra o comando para liberar a porta, nunca altera o firewall.
- **macOS:** é um LaunchAgent do usuário (sem root): sobe quando você entra na sessão.

## Implantar de outra máquina

`scripts/implantar.sh` roda na máquina de desenvolvimento (Linux, macOS ou Git Bash no Windows) e cuida de um servidor por SSH. O `.env` do servidor é gerido aqui, num `.env.producao` fora do git, e enviado por cima do de lá.

| Comando | O que faz |
| --- | --- |
| `puxar-env` | Traz o `.env` do servidor para `.env.producao` (o anterior vira `.env.producao.bak-<data>`). |
| `env` | Envia `.env.producao` ao servidor: o `.env` de lá vira `.env.bak-<data>`, o novo entra com modo 0600 e sem CRLF. |
| `update` | Roda `scripts/friend-cine.sh update` no servidor. |
| `tudo` | `env` e depois `update`. |

O destino fica em `.env.implantar`, também fora do git: `FCINE_SSH=usuario@servidor` e `FCINE_DIR=/caminho/do/projeto`. O SSH tem de entrar por chave (o script usa `BatchMode`). Nenhum valor do `.env` é impresso. Para ligar o torrent num servidor que ainda não o tem: ponha as três chaves `TRANSMISSION_*` no `.env.producao` (senha de 24 ou mais letras e números) e rode `scripts/implantar.sh tudo`; o `update` instala o Transmission com essa senha.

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

Em outro sistema, instale o Transmission, aplique as mesmas chaves do `settings.json` acima, rode-o como o usuário do Friend Cine e ponha as três chaves no `.env`.

## Backlog

- Serviço no Windows (tarefa agendada ou serviço do Windows) e `update` pelo GitHub no Windows.
- Provar o serviço de verdade em systemd, OpenRC e launchd (hoje há só simulação com `--dry-run` e verificação do arquivo gerado).
