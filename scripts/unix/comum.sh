# shellcheck shell=bash
# Funções usadas por instalar.sh e iniciar.sh (carregado com "source").

NODE_LOCAL="$HOME/.local/share/friend-cine/node"
SISTEMA="$(uname -s)"

erro() {
  printf '\n[ERRO] %s\n' "$*" >&2
  exit 1
}

aviso() { printf '[AVISO] %s\n' "$*"; }

tem() { command -v "$1" >/dev/null 2>&1; }

exigir_sistema() {
  case "$SISTEMA" in
    Linux | Darwin) ;;
    *) erro "Sistema não suportado por este script: $SISTEMA. No Windows use o instalar.bat / iniciar.bat." ;;
  esac
}

# Inclui no PATH o Node instalado por nós (Linux) ou o node@24 do Homebrew, que não entra no PATH sozinho
carregar_path() {
  local brew_bin dir
  if [ "$SISTEMA" = Darwin ]; then
    for brew_bin in /opt/homebrew/bin /usr/local/bin; do
      if [ -x "$brew_bin/brew" ]; then PATH="$PATH:$brew_bin"; fi
    done
    if tem brew && ! node_ok; then
      dir="$(brew --prefix node@24 2>/dev/null || true)"
      if [ -x "$dir/bin/node" ]; then PATH="$dir/bin:$PATH"; fi
    fi
  elif ! node_ok && [ -x "$NODE_LOCAL/bin/node" ]; then
    PATH="$NODE_LOCAL/bin:$PATH"
  fi
  export PATH
  hash -r
}

versao_node() { node --version 2>/dev/null || true; }

node_ok() {
  local v
  v="$(versao_node)"
  v="${v#v}"
  v="${v%%.*}"
  [[ "$v" =~ ^[0-9]+$ ]] && [ "$v" -ge 24 ] && tem npm
}

ffmpeg_ok() { tem ffmpeg && tem ffprobe; }
