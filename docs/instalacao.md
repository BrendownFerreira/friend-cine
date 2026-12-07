# Instalação, serviço e atualização

Os scripts do Linux e do macOS ficam em `scripts/`. Tudo passa por um ponto de entrada, em POSIX `sh` (não precisa de bash, roda no ash do Alpine). O Windows tem os `.bat` e `.ps1` em `scripts/windows/`.

## Comandos

```sh
scripts/friend-cine.sh instalar [--servico]
scripts/friend-cine.sh executar
scripts/friend-cine.sh start | stop | restart | status
scripts/friend-cine.sh update
scripts/friend-cine.sh remover-servico
```

| Comando           | O que faz                                                                                                                       |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| `instalar`        | Instala o que faltar (Node 24+, FFmpeg), cria o `.env`, roda `npm ci` e a montagem. Com `--servico`, registra o serviço também. |
| `executar`        | Roda no terminal, sem serviço. Ctrl+C encerra.                                                                                  |
| `start`/`stop`/`restart`/`status` | Controlam o serviço.                                                                                    |
| `update`          | `git pull --ff-only`, cópia do banco em `DATA_DIR/backups/`, `npm ci`, montagem e reinício do serviço (sem serviço, só avisa para reiniciar). |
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

## Backlog

- Serviço no Windows (tarefa agendada ou serviço do Windows) e `update` pelo GitHub no Windows.
- Provar o serviço de verdade em systemd, OpenRC e launchd (hoje há só simulação com `--dry-run` e verificação do arquivo gerado).
