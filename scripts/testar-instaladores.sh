#!/usr/bin/env bash
# Confere sintaxe e simula instalar.sh / iniciar.sh em Linux (apt, dnf, pacman, apk/Alpine) e macOS com comandos falsos.
# Os scripts são POSIX sh; se houver busybox, a sintaxe também é conferida com o ash dele (o shell do Alpine).
# Não instala nada. Roda também no Git Bash do Windows.
set -euo pipefail

cd "$(dirname "${BASH_SOURCE[0]}")/.."
for f in instalar.sh iniciar.sh scripts/unix/comum.sh; do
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
for cmd in bash sh dirname sed grep tail id find head; do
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
falso pronto ffmpeg 'echo "ffmpeg version falso"; echo " V..... libx264"; echo " V..... h264_nvenc"'
falso velho node 'echo v18.19.0'

rodar() { # caminhos script
  PATH="$1:$temp/base" HOME="$temp/home" "$temp/base/sh" "$2" --dry-run 2>&1
}

espera() { # saida texto
  if ! grep -qF -- "$2" <<<"$1"; then
    printf 'FALHOU: faltou "%s" em:\n%s\n' "$2" "$1" >&2
    exit 1
  fi
}

s="$(rodar "$temp/apt-get:$temp/velho" instalar.sh)"
espera "$s" "(atual: v18.19.0)"
espera "$s" "node-v24.*-linux-x64.tar.gz"
espera "$s" "apt-get install -y ffmpeg"
espera "$s" "[simulação] npm ci"
espera "$s" "[simulação] npm run build"

s="$(rodar "$temp/dnf" instalar.sh)"
espera "$s" "dnf install -y ffmpeg-free"

s="$(rodar "$temp/pacman" instalar.sh)"
espera "$s" "pacman -Syu --needed --noconfirm ffmpeg"

s="$(rodar "$temp/apk:$temp/velho" instalar.sh)"
espera "$s" "[simulação] sudo apk add --no-cache openssl nodejs npm ffmpeg"
if grep -qF "nodejs.org" <<<"$s"; then
  echo "FALHOU: baixou o Node glibc no Alpine (musl)" >&2
  exit 1
fi

s="$(rodar "$temp/apk:$temp/doas:$temp/pronto" instalar.sh)"
espera "$s" "Node.js v24.1.0: ok"
if grep -qF "apk add" <<<"$s"; then
  echo "FALHOU: tentou instalar o que já existe" >&2
  exit 1
fi

s="$(rodar "$temp/apk:$temp/doas:$temp/velho" instalar.sh)"
espera "$s" "[simulação] doas apk add --no-cache openssl nodejs npm ffmpeg"

s="$(rodar "$temp/mac" instalar.sh)"
espera "$s" "[simulação] brew install node@24 ffmpeg"

s="$(rodar "$temp/apt-get:$temp/pronto" instalar.sh)"
espera "$s" "Codificadores de hardware incluídos: h264_nvenc"
if grep -qF "apt-get install" <<<"$s"; then
  echo "FALHOU: tentou instalar o que já existe" >&2
  exit 1
fi

s="$(rodar "$temp/apt-get:$temp/pronto" iniciar.sh)"
espera "$s" "[simulação] npm start"
espera "$s" "ufw allow"

s="$(rodar "$temp/mac:$temp/pronto" iniciar.sh)"
espera "$s" "macOS perguntar"

# Atualização do app: árvore falsa (cópia dos scripts, sem tocar no repositório real).
# O package-lock.json mais novo que o selo node_modules/.fcine-montado (ou sem selo) reinstala e remonta uma vez.
arv="$temp/arv"
mkdir -p "$arv/scripts/unix" "$arv/node_modules" "$arv/apps/api/dist" "$arv/apps/web/build" "$arv/packages/shared/dist"
cp iniciar.sh "$arv/iniciar.sh"
cp scripts/unix/comum.sh "$arv/scripts/unix/comum.sh"
: >"$arv/apps/api/dist/index.js"
: >"$arv/apps/web/build/index.html"
: >"$arv/packages/shared/dist/index.js"
: >"$arv/package-lock.json"
touch -t 202501010000 "$arv/package-lock.json"

s="$(rodar "$temp/apt-get:$temp/pronto" "$arv/iniciar.sh")"
espera "$s" "Atualizando dependências (feche o Friend Cine se ele estiver aberto)"
espera "$s" "[simulação] npm ci"

mkdir -p "$arv/apps/web/src"
: >"$arv/apps/web/src/app.ts"
touch -t 202501010000 "$arv/apps/web/src/app.ts"
touch -t 202502010000 "$arv/node_modules/.fcine-montado"
# o que a montagem gera (dist, build) é mais novo que o selo e não conta como código novo
s="$(rodar "$temp/apt-get:$temp/pronto" "$arv/iniciar.sh")"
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
s="$(rodar "$temp/apt-get:$temp/pronto" "$arv/iniciar.sh")"
espera "$s" "Montando o aplicativo (código novo)"
if grep -qF "Atualizando dependências" <<<"$s"; then
  echo "FALHOU: reinstalou numa atualização só de código" >&2
  exit 1
fi

touch -t 202503010000 "$arv/package-lock.json"
s="$(rodar "$temp/apt-get:$temp/pronto" "$arv/iniciar.sh")"
espera "$s" "Atualizando dependências"

echo "Instaladores .sh: ok"
