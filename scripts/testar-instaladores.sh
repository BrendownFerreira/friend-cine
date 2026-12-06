#!/usr/bin/env bash
# Confere sintaxe e simula instalar.sh / iniciar.sh em Linux e macOS com comandos falsos.
# Não instala nada. Roda também no Git Bash do Windows.
set -euo pipefail

cd "$(dirname "${BASH_SOURCE[0]}")/.."
for f in instalar.sh iniciar.sh scripts/unix/comum.sh; do bash -n "$f"; done

temp="$(mktemp -d)"
trap 'rm -rf "$temp"' EXIT

falso() { # pasta nome saida
  mkdir -p "$temp/$1"
  printf '#!/bin/sh\n%s\n' "$3" >"$temp/$1/$2"
  chmod +x "$temp/$1/$2"
}

# PATH mínimo: só as ferramentas básicas, para o Node e o FFmpeg reais não aparecerem
for cmd in bash sh dirname sed grep tail id; do
  falso base "$cmd" "exec \"$(command -v "$cmd")\" \"\$@\""
done

for g in apt-get dnf pacman; do
  falso "$g" "$g" 'exit 1'
  falso "$g" uname 'if [ "$1" = -m ]; then echo x86_64; else echo Linux; fi'
done
falso mac uname 'echo Darwin'
falso mac brew 'exit 1'
falso pronto node 'echo v24.1.0'
falso pronto npm 'exit 99'
falso pronto ffprobe 'exit 0'
falso pronto ffmpeg 'echo "ffmpeg version falso"; echo " V..... libx264"; echo " V..... h264_nvenc"'
falso velho node 'echo v18.19.0'

rodar() { # caminhos script
  PATH="$1:$temp/base" HOME="$temp/home" "$temp/base/bash" "$2" --dry-run 2>&1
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

# package-lock.json mais novo que a última montagem: reinstala e remonta
if [ -f apps/api/dist/index.js ] && [ -d node_modules ]; then
  touch package-lock.json
  s="$(rodar "$temp/apt-get:$temp/pronto" iniciar.sh)"
  espera "$s" "Atualizando dependências"
  espera "$s" "[simulação] npm install"
fi

echo "Instaladores .sh: ok"
