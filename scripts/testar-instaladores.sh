#!/usr/bin/env bash
# Confere sintaxe e simula friend-cine.sh (instalar, executar, serviço, update) em Linux (apt, dnf, pacman, apk/Alpine) e macOS com comandos falsos.
# Os scripts são POSIX sh; se houver busybox, a sintaxe também é conferida com o ash dele (o shell do Alpine).
# Não instala nada. Roda também no Git Bash do Windows.
set -euo pipefail

cd "$(dirname "${BASH_SOURCE[0]}")/.."
for f in scripts/friend-cine.sh scripts/unix/*.sh scripts/unix/servico/*.openrc apps/media/scripts/*.sh apps/media/scripts/servico/*.openrc; do
  sh -n "$f"
  if command -v busybox >/dev/null 2>&1; then busybox sh -n "$f"; fi
done
# shellcheck, se estiver instalado (não é instalado aqui); só os scripts da peça de mídia, que são os novos
if command -v shellcheck >/dev/null 2>&1; then shellcheck -s sh -x apps/media/scripts/*.sh; fi

temp="$(mktemp -d)"
trap 'rm -rf "$temp"' EXIT

falso() { # pasta nome saida
  mkdir -p "$temp/$1"
  printf '#!/bin/sh\n%s\n' "$3" >"$temp/$1/$2"
  chmod +x "$temp/$1/$2"
}

# PATH mínimo: só as ferramentas básicas, para o Node e o FFmpeg reais não aparecerem
for cmd in bash sh dirname sed grep tail id find head mktemp rm cat pwd mkdir tr; do
  falso base "$cmd" "exec \"$(command -v "$cmd")\" \"\$@\""
done

for g in apk apt-get dnf pacman; do
  falso "$g" "$g" 'exit 1'
  falso "$g" uname 'if [ "$1" = -m ]; then echo x86_64; else echo Linux; fi'
done
falso doas doas 'exit 0'
falso mac uname 'echo Darwin'
falso mac brew 'exit 1'
falso pronto node 'echo v24.1.0'
falso pronto npm 'exit 99'
falso pronto ffprobe 'exit 0'
falso pronto git 'exit 0'
falso pronto ffmpeg 'echo "ffmpeg version falso"; echo " V..... libx264"; echo " V..... h264_nvenc"'
falso velho node 'echo v18.19.0'

rodar() { # caminhos script [argumentos extras]
  PATH="$1:$temp/base" HOME="$temp/home" "$temp/base/sh" "$2" ${3:-} --dry-run 2>&1
}

espera() { # saida texto
  if ! grep -qF -- "$2" <<<"$1"; then
    printf 'FALHOU: faltou "%s" em:\n%s\n' "$2" "$1" >&2
    exit 1
  fi
}

s="$(rodar "$temp/apt-get:$temp/velho" scripts/unix/instalar.sh)"
espera "$s" "(atual: v18.19.0)"
espera "$s" "node-v24.*-linux-x64.tar.gz"
espera "$s" "apt-get install -y ffmpeg"
espera "$s" "[simulação] npm ci"
espera "$s" "[simulação] npm run build"

s="$(rodar "$temp/dnf" scripts/unix/instalar.sh)"
espera "$s" "dnf install -y ffmpeg-free"

s="$(rodar "$temp/pacman" scripts/unix/instalar.sh)"
espera "$s" "pacman -Syu --needed --noconfirm ffmpeg"

s="$(rodar "$temp/apk:$temp/velho" scripts/unix/instalar.sh)"
espera "$s" "[simulação] sudo apk add --no-cache openssl nodejs npm ffmpeg"
if grep -qF "nodejs.org" <<<"$s"; then
  echo "FALHOU: baixou o Node glibc no Alpine (musl)" >&2
  exit 1
fi

s="$(rodar "$temp/apk:$temp/doas:$temp/pronto" scripts/unix/instalar.sh)"
espera "$s" "Node.js v24.1.0: ok"
if grep -qF "apk add" <<<"$s"; then
  echo "FALHOU: tentou instalar o que já existe" >&2
  exit 1
fi

s="$(rodar "$temp/apk:$temp/doas:$temp/velho" scripts/unix/instalar.sh)"
espera "$s" "[simulação] doas apk add --no-cache openssl nodejs npm ffmpeg"

s="$(rodar "$temp/mac" scripts/unix/instalar.sh)"
espera "$s" "[simulação] brew install node@24 ffmpeg"

s="$(rodar "$temp/apt-get:$temp/pronto" scripts/unix/instalar.sh)"
espera "$s" "Codificadores de hardware incluídos: h264_nvenc"
if grep -qF "apt-get install" <<<"$s"; then
  echo "FALHOU: tentou instalar o que já existe" >&2
  exit 1
fi

s="$(rodar "$temp/apt-get:$temp/pronto" scripts/unix/executar.sh)"
espera "$s" "[simulação] npm start"
espera "$s" "ufw allow"

s="$(rodar "$temp/mac:$temp/pronto" scripts/unix/executar.sh)"
espera "$s" "macOS perguntar"

# Atualização do app: árvore falsa (cópia dos scripts, sem tocar no repositório real).
# O package-lock.json mais novo que o selo node_modules/.fcine-montado (ou sem selo) reinstala e remonta uma vez.
arv="$temp/arv"
mkdir -p "$arv/scripts/unix" "$arv/node_modules" "$arv/apps/api/dist" "$arv/apps/web/build" "$arv/packages/shared/dist"
cp scripts/unix/executar.sh "$arv/scripts/unix/executar.sh"
cp scripts/unix/comum.sh "$arv/scripts/unix/comum.sh"
: >"$arv/apps/api/dist/index.js"
: >"$arv/apps/web/build/index.html"
: >"$arv/packages/shared/dist/index.js"
: >"$arv/package-lock.json"
touch -t 202501010000 "$arv/package-lock.json"

s="$(rodar "$temp/apt-get:$temp/pronto" "$arv/scripts/unix/executar.sh")"
espera "$s" "Atualizando dependências (feche o Friend Cine se ele estiver aberto)"
espera "$s" "[simulação] npm ci"

mkdir -p "$arv/apps/web/src"
: >"$arv/apps/web/src/app.ts"
touch -t 202501010000 "$arv/apps/web/src/app.ts"
touch -t 202502010000 "$arv/node_modules/.fcine-montado"
# o que a montagem gera (dist, build) é mais novo que o selo e não conta como código novo
s="$(rodar "$temp/apt-get:$temp/pronto" "$arv/scripts/unix/executar.sh")"
if grep -qF "Atualizando dependências" <<<"$s"; then
  echo "FALHOU: reinstalou com o lock mais velho que o selo" >&2
  exit 1
fi
if grep -qF "Montando o aplicativo" <<<"$s"; then
  echo "FALHOU: remontou sem código novo" >&2
  exit 1
fi
espera "$s" "[simulação] npm start"

# Atualização só de código (git pull sem dependência nova): remonta sem reinstalar.
touch -t 202503010000 "$arv/apps/web/src/app.ts"
s="$(rodar "$temp/apt-get:$temp/pronto" "$arv/scripts/unix/executar.sh")"
espera "$s" "Montando o aplicativo (código novo)"
if grep -qF "Atualizando dependências" <<<"$s"; then
  echo "FALHOU: reinstalou numa atualização só de código" >&2
  exit 1
fi

touch -t 202503010000 "$arv/package-lock.json"
s="$(rodar "$temp/apt-get:$temp/pronto" "$arv/scripts/unix/executar.sh")"
espera "$s" "Atualizando dependências"

# Serviço: o tipo vem do que a máquina usa (FCINE_INIT força no teste); doas quando não há sudo
s="$(export FCINE_INIT=systemd; rodar "$temp/apt-get:$temp/pronto" scripts/unix/instalar.sh --servico)"
espera "$s" "[simulação] sudo install -m 644"
espera "$s" "/etc/systemd/system/friend-cine.service"
espera "$s" "systemctl enable --now friend-cine"

s="$(export FCINE_INIT=openrc; rodar "$temp/apk:$temp/doas:$temp/pronto" scripts/unix/instalar.sh --servico)"
espera "$s" "[simulação] doas install -m 755"
espera "$s" "/etc/init.d/friend-cine"
espera "$s" "doas rc-update add friend-cine default"

s="$(rodar "$temp/mac:$temp/pronto" scripts/unix/instalar.sh --servico)"
espera "$s" "launchctl bootstrap"

# start/stop/restart e update (pull + reinstalar + remontar + reiniciar o serviço)
s="$(export FCINE_INIT=openrc; rodar "$temp/apk:$temp/doas:$temp/pronto" scripts/friend-cine.sh restart)"
espera "$s" "[simulação] doas rc-service friend-cine restart"
s="$(export FCINE_INIT=systemd; rodar "$temp/apt-get:$temp/pronto" scripts/friend-cine.sh stop)"
espera "$s" "[simulação] sudo systemctl stop friend-cine"
s="$(export FCINE_INIT=systemd; rodar "$temp/apt-get:$temp/pronto" scripts/friend-cine.sh update)"
espera "$s" "[simulação] git pull --ff-only"
espera "$s" "[simulação] node --disable-warning=ExperimentalWarning scripts/copiar-banco.mjs"
espera "$s" "[simulação] npm ci"
espera "$s" "[simulação] npm run build"
espera "$s" "systemctl restart friend-cine"

# O arquivo gerado leva a pasta do projeto, o Node do PATH e o usuário
gerado="$(PATH="$temp/apt-get:$temp/pronto:$temp/base" HOME="$temp/home" "$temp/base/sh" -c '. scripts/unix/comum.sh; . scripts/unix/servico.sh; servico_gerar systemd /dev/stdout')"
espera "$gerado" "WorkingDirectory=$(pwd -P)"
espera "$gerado" "ExecStart=\"$temp/pronto/node\" --env-file-if-exists=.env apps/api/dist/index.js"
if grep -q '@[A-Z]' <<<"$gerado"; then
  echo "FALHOU: sobrou @marcador@ no arquivo do serviço" >&2
  exit 1
fi

# Torrent: só o Alpine é automatizado; nos outros sistemas o comando explica e sai com 0 sem alterar nada.
s="$(export FCINE_INIT=openrc; rodar "$temp/apk:$temp/doas:$temp/pronto" scripts/friend-cine.sh torrent)"
espera "$s" "apk add --no-cache transmission-daemon"
for chave in rpc-bind-address port-forwarding-enabled download-queue-size preallocation rpc-authentication-required ratio-limit; do
  espera "$s" "\"$chave\""
done
espera "$s" "friend-cine-torrent"
espera "$s" "TRANSMISSION_URL=http://127.0.0.1:9091/transmission/rpc"
espera "$s" "TRANSMISSION_USER=friend-cine"
espera "$s" "TRANSMISSION_PASSWORD"
if grep -qE '(rpc-password|TRANSMISSION_PASSWORD)"?[=:] *"?[A-Za-z0-9]{24}' <<<"$s"; then
  echo "FALHOU: a simulação do torrent mostrou uma senha" >&2
  exit 1
fi
for so in apt-get dnf pacman mac; do
  s="$(rodar "$temp/$so" scripts/friend-cine.sh torrent)"
  espera "$s" "docs/instalacao.md"
  if grep -qF "[simulação]" <<<"$s"; then
    echo "FALHOU: o torrent mexeu no sistema em $so" >&2
    exit 1
  fi
done
s="$(rodar "$temp/apk" scripts/friend-cine.sh ajuda)"
espera "$s" "torrent"

# Torrent de verdade (sem --dry-run) numa árvore falsa: sudo/doas, rc-service e id são dublês que só registram, nada toca o sistema.
tor="$temp/tor"
mkdir -p "$tor/scripts/unix/servico"
cp scripts/unix/torrent.sh scripts/unix/comum.sh "$tor/scripts/unix/"
cp scripts/unix/servico/friend-cine-torrent.openrc "$tor/scripts/unix/servico/"
falso tid id 'if [ "$1" = -u ]; then echo 1000; else echo friend; fi'
falso tdoas doas "echo \"\$*\" >>\"$temp/doas.log\""
falso trc rc-service 'exit 0'
falso trc rc-update 'exit 0'
falso tchmod chmod "echo \"\$*\" >>\"$temp/chmod.log\"; exec \"$(command -v chmod)\" \"\$@\""

torrent_real() { # lê o .env de $tor; deixa a saída em $s e o status em $st
  st=0
  s="$(PATH="$temp/tid:$temp/apk:$temp/tdoas:$temp/trc:$temp/tchmod:$temp/base" HOME="$temp/home" "$temp/base/sh" "$tor/scripts/unix/torrent.sh" <<<"s" 2>&1)" || st=$?
}

no_arquivo() { # arquivo linha inteira
  if ! grep -qxF -- "$2" "$1"; then
    printf 'FALHOU: faltou a linha "%s" em %s:\n' "$2" "$1" >&2
    cat "$1" >&2
    exit 1
  fi
}

senha_valida() { [[ "$1" =~ ^[A-Za-z0-9]{24}$ ]]; }

cfg="$tor/data/transmission/settings.json"
printf 'FOO=1\nDATA_DIR=%s/data\nTRANSMISSION_URL=velho\n' "$tor" >"$tor/.env"
: >"$temp/chmod.log"
: >"$temp/doas.log"
torrent_real
if [ "$st" != 0 ]; then
  printf 'FALHOU: o torrent saiu com %s:\n%s\n' "$st" "$s" >&2
  exit 1
fi
# valores, não só nomes de chave: bind em 127.0.0.1, login exigido, sem semear, sem abrir porta no roteador
for linha in \
  "\"download-dir\": \"$tor/data/torrents\"," '"download-queue-enabled": true,' '"download-queue-size": 2,' \
  '"incomplete-dir-enabled": false,' '"port-forwarding-enabled": false,' '"preallocation": 0,' '"ratio-limit": 0,' \
  '"ratio-limit-enabled": true,' '"rename-partial-files": true,' '"rpc-authentication-required": true,' \
  '"rpc-bind-address": "127.0.0.1",' '"rpc-enabled": true,' '"rpc-username": "friend-cine",'; do
  no_arquivo "$cfg" "    $linha"
done
no_arquivo "$cfg" '    "umask": 18'
if [ "$(grep -c '^    "' "$cfg")" != 15 ]; then
  echo "FALHOU: o settings.json não tem as 15 chaves conferidas" >&2
  exit 1
fi
senha="$(sed -n 's/^    "rpc-password": "\(.*\)",$/\1/p' "$cfg")"
if ! senha_valida "$senha"; then
  echo "FALHOU: a senha gerada não tem 24 letras e números" >&2
  exit 1
fi
no_arquivo "$tor/.env" "TRANSMISSION_PASSWORD=$senha"
no_arquivo "$tor/.env" "FOO=1"
no_arquivo "$tor/.env" "TRANSMISSION_USER=friend-cine"
if [ "$(grep -c '^TRANSMISSION_' "$tor/.env")" != 3 ]; then
  echo "FALHOU: o .env não ficou com as três chaves do torrent, uma vez cada" >&2
  exit 1
fi
no_arquivo "$temp/doas.log" "apk add --no-cache transmission-daemon"
no_arquivo "$temp/chmod.log" "700 $tor/data/transmission"
# o filtro do .env é POSIX: nada de \| em expressão básica (extensão do GNU)
if grep -qF '\|' scripts/unix/torrent.sh; then
  echo "FALHOU: torrent.sh usa \| em expressão básica (não é POSIX)" >&2
  exit 1
fi

# Rodar de novo mantém a senha e volta a pôr 0600 num settings.json que já existia
: >"$temp/chmod.log"
torrent_real
[ "$st" = 0 ] || { printf 'FALHOU: a segunda rodada saiu com %s:\n%s\n' "$st" "$s" >&2; exit 1; }
no_arquivo "$cfg" "    \"rpc-password\": \"$senha\","
no_arquivo "$tor/.env" "TRANSMISSION_PASSWORD=$senha"
no_arquivo "$temp/chmod.log" "600 $cfg"

# Senha do .env fora do formato do script (aspas, curta) é trocada por uma nova, com aviso, e o settings.json fica íntegro
for ruim in '"Abcdefghijklmnopqrstuvwxyz0123"' 'curta123'; do
  printf 'DATA_DIR=%s/data\nTRANSMISSION_PASSWORD=%s\n' "$tor" "$ruim" >"$tor/.env"
  torrent_real
  [ "$st" = 0 ] || { printf 'FALHOU: com a senha %s o torrent saiu com %s:\n%s\n' "$ruim" "$st" "$s" >&2; exit 1; }
  espera "$s" "[AVISO]"
  senha="$(sed -n 's/^    "rpc-password": "\(.*\)",$/\1/p' "$cfg")"
  if ! senha_valida "$senha"; then
    echo "FALHOU: a senha do settings.json ficou fora do formato com a senha $ruim no .env" >&2
    exit 1
  fi
  no_arquivo "$tor/.env" "TRANSMISSION_PASSWORD=$senha"
done

# DATA_DIR com espaço, $, crase, aspas, apóstrofo, barra invertida, | ou &: aborta antes de gravar qualquer coisa
for suf in 'a b' 'a$b' 'a`b' 'a"b' "a'b" 'a\b' 'a|b' 'a&b'; do
  printf 'DATA_DIR=%s\n' "$tor/$suf" >"$tor/.env"
  cp "$tor/.env" "$temp/env.antes"
  : >"$temp/doas.log"
  torrent_real
  if [ "$st" = 0 ]; then
    printf 'FALHOU: aceitou DATA_DIR com "%s":\n%s\n' "$suf" "$s" >&2
    exit 1
  fi
  espera "$s" "tem espaço"
  if [ -s "$temp/doas.log" ] || [ -e "$tor/$suf" ] || ! cmp -s "$tor/.env" "$temp/env.antes"; then
    printf 'FALHOU: gravou algo antes de recusar DATA_DIR com "%s"\n' "$suf" >&2
    exit 1
  fi
done

# Usuário do serviço (preparar): numa árvore falsa, com o id trocado. Root ganha o usuário de fábrica; quem não é
# root continua sendo o dono do serviço; FCINE_USER escrita vale; root e nome estranho são recusados.
prep="$temp/prep"
mkdir -p "$prep/scripts/unix"
cp scripts/friend-cine.sh "$prep/scripts/"
cp -r scripts/unix/. "$prep/scripts/unix/"
falso rid id 'case "$1" in -u) echo 0 ;; -un) echo root ;; -gn) echo "$2" ;; *) exit 1 ;; esac'
prep_roda() { # pastas do PATH; deixa a saída em $s e o status em $st
  st=0
  s="$(export FCINE_INIT=openrc; PATH="$1:$temp/base" HOME="$temp/home" "$temp/base/sh" "$prep/scripts/friend-cine.sh" preparar --dry-run 2>&1)" || st=$?
}
printf 'DATA_DIR=%s/dados\n' "$prep" >"$prep/.env"
prep_roda "$temp/rid:$temp/apk:$temp/pronto"
[ "$st" = 0 ] || { printf 'FALHOU: o preparar como root saiu com %s:\n%s\n' "$st" "$s" >&2; exit 1; }
espera "$s" "[simulação] adduser -S -D -H -h /nonexistent -s /sbin/nologin -G friend-cine friend-cine"
espera "$s" "[simulação] find $prep/dados ! -user friend-cine -exec chown -h friend-cine:friend-cine {} +"
espera "$s" "[simulação] chmod 751 $prep/dados"
espera "$s" "[simulação] chmod 700 $prep/dados/backups"
espera "$s" "[simulação] chown root:friend-cine .env"
espera "$s" "[simulação] chmod 640 .env"
espera "$s" "roda como friend-cine"
if grep -qF "restart" <<<"$s"; then
  echo "FALHOU: o preparar reiniciou um serviço que não mudou" >&2
  exit 1
fi
prep_roda "$temp/apk:$temp/doas:$temp/pronto"
espera "$s" "nada a preparar"
if grep -qF "[simulação]" <<<"$s"; then
  echo "FALHOU: o preparar mexeu no sistema para quem não é root e não pediu outro usuário" >&2
  exit 1
fi
printf 'DATA_DIR=%s/dados\nFCINE_USER=cinema\n' "$prep" >"$prep/.env"
prep_roda "$temp/apk:$temp/doas:$temp/pronto"
espera "$s" "[simulação] doas adduser -S -D -H -h /nonexistent -s /sbin/nologin -G cinema cinema"
espera "$s" "roda como cinema"
for ruim in root Cinema 'ci nema' '9cine'; do
  printf 'DATA_DIR=%s/dados\nFCINE_USER=%s\n' "$prep" "$ruim" >"$prep/.env"
  prep_roda "$temp/rid:$temp/apk:$temp/pronto"
  if [ "$st" = 0 ] || grep -qF "[simulação]" <<<"$s"; then
    printf 'FALHOU: o preparar aceitou FCINE_USER=%s:\n%s\n' "$ruim" "$s" >&2
    exit 1
  fi
done
# pasta de dados do sistema, de primeiro nível ou com caractere que escaparia no arquivo de serviço: recusa antes de trocar dono
for ruim in /etc /etc/friend /opt /var/lib /var/spool/cron "$prep" "$temp" '/srv/a|b' '/srv/a b' '/srv/a$(id)' /srv/../etc/x; do
  printf 'DATA_DIR=%s\n' "$ruim" >"$prep/.env"
  prep_roda "$temp/rid:$temp/apk:$temp/pronto"
  if [ "$st" = 0 ] || grep -qF "[simulação]" <<<"$s"; then
    printf 'FALHOU: o preparar aceitou DATA_DIR=%s:\n%s\n' "$ruim" "$s" >&2
    exit 1
  fi
done

# Servidor de mídia (apps/media/scripts): configurar gera os segredos uma vez e não os imprime; implantar --dry-run só mostra.
mid="$temp/mid"
mkdir -p "$mid/scripts/unix" "$mid/apps/media/scripts/servico"
cp scripts/unix/comum.sh "$mid/scripts/unix/"
cp apps/media/scripts/*.sh "$mid/apps/media/scripts/"
cp apps/media/scripts/servico/* "$mid/apps/media/scripts/servico/"
cp apps/media/.env.example "$mid/apps/media/"
printf 'FCINE_SSH=teste@servidor.invalido\nFCINE_DIR=/opt/friend-cine\n' >"$mid/.env.implantar"
env_mid="$mid/apps/media/.env.producao"
valor_mid() { sed -n "s/^$1=//p" "$env_mid" | tail -n 1 | tr -d '\r'; }

s="$(sh "$mid/apps/media/scripts/configurar.sh" 2>&1)"
chave="$(valor_mid MEDIA_SIGNING_KEY)"
token="$(valor_mid MEDIA_CONTROL_TOKEN)"
for v in "$chave" "$token"; do
  [[ "$v" =~ ^[0-9a-f]{64}$ ]] || { echo "FALHOU: segredo da peça não tem 64 hexadecimais" >&2; exit 1; }
done
[ "$chave" != "$token" ] || { echo "FALHOU: os dois segredos da peça são iguais" >&2; exit 1; }
no_arquivo "$env_mid" "MEDIA_DIR=/opt/friend-cine/data/media"
no_arquivo "$env_mid" "MEDIA_LISTEN=127.0.0.1:4100"
no_arquivo "$env_mid" "MEDIA_CONTROL_LISTEN=127.0.0.1:4101"
espera "$s" "MEDIA_SIGNING_KEY, MEDIA_SIGNING_KEY_ID e MEDIA_CONTROL_TOKEN"
espera "$s" ".env.producao"
if grep -qF -e "$chave" -e "$token" <<<"$s"; then
  echo "FALHOU: o configurar imprimiu um segredo" >&2
  exit 1
fi
case "$(uname -s)" in MINGW* | MSYS* | CYGWIN*) ;; *) [ "$(stat -c %a "$env_mid")" = 600 ] || { echo "FALHOU: .env da peça sem permissão 600" >&2; exit 1; } ;; esac

cp "$env_mid" "$temp/env.mid.antes"
s="$(sh "$mid/apps/media/scripts/configurar.sh" 2>&1)"
cmp -s "$env_mid" "$temp/env.mid.antes" || { echo "FALHOU: a segunda rodada do configurar mudou o .env da peça" >&2; exit 1; }
espera "$s" "nada foi trocado"
if grep -qF -e "$chave" -e "$token" <<<"$s"; then
  echo "FALHOU: a segunda rodada do configurar imprimiu um segredo" >&2
  exit 1
fi

# token em branco volta a ser gerado; a chave que já existia fica
sed -i 's/^MEDIA_CONTROL_TOKEN=.*/MEDIA_CONTROL_TOKEN=/' "$env_mid"
sh "$mid/apps/media/scripts/configurar.sh" >/dev/null 2>&1
[ "$(valor_mid MEDIA_SIGNING_KEY)" = "$chave" ] || { echo "FALHOU: o configurar trocou a chave que já existia" >&2; exit 1; }
novo_token="$(valor_mid MEDIA_CONTROL_TOKEN)"
[[ "$novo_token" =~ ^[0-9a-f]{64}$ ]] && [ "$novo_token" != "$token" ] || { echo "FALHOU: o token em branco não foi regerado" >&2; exit 1; }
no_arquivo "$env_mid" "MEDIA_DIR=/opt/friend-cine/data/media"

# pasta de mídia estranha ou relativa: recusa antes de gravar
rm -f "$env_mid"
for ruim in 'relativa/pasta' '/opt/a b'; do
  if sh "$mid/apps/media/scripts/configurar.sh" --dir "$ruim" >/dev/null 2>&1 || [ -e "$env_mid" ]; then
    printf 'FALHOU: o configurar aceitou --dir "%s"\n' "$ruim" >&2
    exit 1
  fi
done
sh "$mid/apps/media/scripts/configurar.sh" --dir /srv/midia >/dev/null 2>&1
no_arquivo "$env_mid" "MEDIA_DIR=/srv/midia"

# implantar --dry-run: mostra tudo, não compila, não envia, não mostra segredo (o ssh do destino não existe: se tentasse, falharia)
s="$(sh "$mid/apps/media/scripts/implantar.sh" --dry-run 2>&1)"
espera "$s" "[simulação] env GOOS=linux GOARCH=amd64 CGO_ENABLED=0 go build -trimpath"
espera "$s" "-o "
espera "$s" "[simulação] scp -q -o BatchMode=yes"
espera "$s" "teste@servidor.invalido:/opt/friend-cine/apps/media/dist/friend-cine-media.novo"
espera "$s" "teste@servidor.invalido:/opt/friend-cine/apps/media/.env.novo"
espera "$s" "/opt/friend-cine/apps/media/friend-cine-media.openrc.novo"
espera "$s" "cmp -s .env.tmp .env"
espera "$s" 'rc-update add "$SERVICO" default'
espera "$s" 'rc-service "$SERVICO" restart'
if grep -qF -e "$(valor_mid MEDIA_SIGNING_KEY)" -e "$(valor_mid MEDIA_CONTROL_TOKEN)" <<<"$s"; then
  echo "FALHOU: o implantar --dry-run imprimiu um segredo" >&2
  exit 1
fi
[ ! -e "$mid/apps/media/dist" ] || { echo "FALHOU: o implantar --dry-run compilou" >&2; exit 1; }
s="$(MEDIA_ARQ=arm64 sh "$mid/apps/media/scripts/implantar.sh" --dry-run 2>&1)"
espera "$s" "GOARCH=arm64"
if MEDIA_ARQ=mips sh "$mid/apps/media/scripts/implantar.sh" --dry-run >/dev/null 2>&1; then
  echo "FALHOU: o implantar aceitou uma arquitetura desconhecida" >&2
  exit 1
fi
# usuário do serviço: de fábrica friend-cine-media; MEDIA_USER vale quando escrita; root é recusado
s="$(sh "$mid/apps/media/scripts/implantar.sh" --dry-run 2>&1)"
espera "$s" "USUARIO='friend-cine-media'"
espera "$s" 'preparar_midia "$DEST" "$USUARIO"'
printf 'MEDIA_USER=cinema\n' >>"$env_mid"
s="$(sh "$mid/apps/media/scripts/implantar.sh" --dry-run 2>&1)"
espera "$s" "USUARIO='cinema'"
for ruim in root Cinema ci.nema 9cine; do
  sed -i "s/^MEDIA_USER=.*/MEDIA_USER=$ruim/" "$env_mid"
  if sh "$mid/apps/media/scripts/implantar.sh" --dry-run >/dev/null 2>&1; then
    echo "FALHOU: o implantar aceitou MEDIA_USER=$ruim" >&2
    exit 1
  fi
done
sed -i '/^MEDIA_USER=/d' "$env_mid"
sed -i 's/^MEDIA_LISTEN=.*/MEDIA_LISTEN=0.0.0.0:4100/' "$env_mid"
s="$(sh "$mid/apps/media/scripts/implantar.sh" --dry-run 2>&1)"
espera "$s" "ficaria exposta"

# O roteiro que roda no servidor, executado aqui numa pasta falsa: doas, rc-service e curl são dublês que só registram
roteiro="$(sh "$mid/apps/media/scripts/implantar.sh" --dry-run 2>&1 | sed -n '/com este roteiro:/,/^Pronto/p' | sed '1d;$d;s/^    //')"
srv="$temp/srv"
roteiro="${roteiro//\/opt\/friend-cine\/apps\/media/$srv}"
falso rdoas doas "echo \"\$*\" >>\"$temp/rdoas.log\"; if [ \"\$1\" = sed ]; then exec \"\$@\"; fi"
# quem roda o roteiro não é root e o usuário do serviço já existe: o preparo só acerta .env, log e leitura
falso rdoas id 'case "$*" in -u) echo 1000 ;; -un) echo teste ;; "-gn friend-cine-media") echo friend-cine-media ;; friend-cine-media) exit 0 ;; *) exit 1 ;; esac'
falso rcurl curl 'printf 401'
falso rcurl500 curl 'printf 500'
roda_srv() { # pasta do curl; deixa a saída em $s e o status em $st
  mkdir -p "$srv/dist"
  printf 'MEDIA_DIR=/srv/midia\r\nMEDIA_CONTROL_LISTEN=127.0.0.1:4101\r\nMEDIA_X=%s\r\n' "$2" >"$srv/.env.novo"
  : >"$srv/dist/friend-cine-media.novo"
  echo modelo >"$srv/friend-cine-media.openrc.novo"
  st=0
  s="$(PATH="$temp/rdoas:$1:$PATH" sh -s <<<"$roteiro" 2>&1)" || st=$?
}
: >"$temp/rdoas.log"
roda_srv "$temp/rcurl" 1
[ "$st" = 0 ] || { printf 'FALHOU: o roteiro do servidor saiu com %s:\n%s\n' "$st" "$s" >&2; exit 1; }
espera "$s" ".env: atualizado"
espera "$s" "responde (401"
no_arquivo "$srv/.env" "MEDIA_X=1"
if grep -q $'\r' "$srv/.env" || [ -e "$srv/.env.novo" ] || [ -e "$srv/dist/friend-cine-media.novo" ] || [ -e "$srv/friend-cine-media.openrc.novo" ]; then
  echo "FALHOU: o roteiro do servidor deixou CRLF ou arquivo .novo" >&2
  exit 1
fi
[ -f "$srv/dist/friend-cine-media" ] || { echo "FALHOU: o binário não foi para dist/" >&2; exit 1; }
no_arquivo "$temp/rdoas.log" "install -m 755 friend-cine-media.openrc.novo /etc/init.d/friend-cine-media"
no_arquivo "$temp/rdoas.log" "rc-update add friend-cine-media default"
no_arquivo "$temp/rdoas.log" "rc-service friend-cine-media restart"
# usuário do serviço: .env para root e o grupo dele, log dele, prova de leitura da mídia, e só então o restart
espera "$s" "usuário: friend-cine-media (grupo friend-cine-media) lê /srv/midia"
no_arquivo "$temp/rdoas.log" "su -s /bin/sh friend-cine-media -c ls '/srv/midia' >/dev/null 2>&1"
no_arquivo "$temp/rdoas.log" "chown root:friend-cine-media $srv/.env"
no_arquivo "$temp/rdoas.log" "chmod 640 $srv/.env"
no_arquivo "$temp/rdoas.log" "chown friend-cine-media:friend-cine-media /var/log/friend-cine-media.log"
grep -qF "su -s /bin/sh friend-cine-media -c ls" "$temp/rdoas.log" || { echo "FALHOU: o roteiro não provou a leitura da mídia como o usuário do serviço" >&2; exit 1; }
[ "$(grep -n 'chown root:friend-cine-media' "$temp/rdoas.log" | head -n 1 | cut -d: -f1)" -lt "$(grep -n 'rc-service friend-cine-media restart' "$temp/rdoas.log" | head -n 1 | cut -d: -f1)" ] \
  || { echo "FALHOU: o serviço reiniciou antes de o usuário estar pronto" >&2; exit 1; }
[ "$(grep -n 'chown root:friend-cine-media' "$temp/rdoas.log" | head -n 1 | cut -d: -f1)" -lt "$(grep -n 'install -m 755 friend-cine-media.openrc.novo' "$temp/rdoas.log" | head -n 1 | cut -d: -f1)" ] \
  || { echo "FALHOU: o arquivo do serviço foi instalado antes de o usuário estar pronto" >&2; exit 1; }
roda_srv "$temp/rcurl" 1
espera "$s" ".env: igual, mantido"
[ "$(find "$srv" -maxdepth 1 -name '.env.bak-*' | wc -l)" = 0 ] || { echo "FALHOU: copiou o .env sem mudança" >&2; exit 1; }
roda_srv "$temp/rcurl" 2
espera "$s" ".env: atualizado"
[ "$(find "$srv" -maxdepth 1 -name '.env.bak-*' | wc -l)" = 1 ] || { echo "FALHOU: não guardou uma cópia do .env anterior" >&2; exit 1; }
roda_srv "$temp/rcurl500" 2
[ "$st" != 0 ] || { echo "FALHOU: o roteiro deu certo com o controle respondendo 500" >&2; exit 1; }
espera "$s" "não respondeu como esperado"

# O modelo do serviço: sem @marcador@ sobrando, binário e .env da peça, supervisão e log
modelo="$(sed -e 's|@DIR@|/opt/friend-cine|g' -e 's|@USUARIO@|root|g' apps/media/scripts/servico/friend-cine-media.openrc)"
if grep -q '@[A-Z]' <<<"$modelo"; then
  echo "FALHOU: sobrou @marcador@ no modelo do serviço da mídia" >&2
  exit 1
fi
espera "$modelo" 'command="/opt/friend-cine/apps/media/dist/friend-cine-media"'
espera "$modelo" 'command_args="--env /opt/friend-cine/apps/media/.env"'
espera "$modelo" "supervisor=supervise-daemon"
espera "$modelo" 'output_log="/var/log/${RC_SVCNAME}.log"'
espera "$modelo" "need net"

echo "Instaladores .sh: ok"
