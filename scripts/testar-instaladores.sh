#!/usr/bin/env bash
# Confere sintaxe e simula friend-cine.sh (instalar, executar, serviço, update) em Linux (apt, dnf, pacman, apk/Alpine) e macOS com comandos falsos.
# Os scripts são POSIX sh; se houver busybox, a sintaxe também é conferida com o ash dele (o shell do Alpine).
# Não instala nada. Roda também no Git Bash do Windows.
set -euo pipefail

cd "$(dirname "${BASH_SOURCE[0]}")/.."
for f in scripts/friend-cine.sh scripts/unix/*.sh scripts/unix/servico/*.openrc; do
  sh -n "$f"
  if command -v busybox >/dev/null 2>&1; then busybox sh -n "$f"; fi
done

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
no_arquivo "$cfg" '    "umask": 2'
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

echo "Instaladores .sh: ok"
