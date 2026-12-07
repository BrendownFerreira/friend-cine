# shellcheck shell=sh
# Funções usadas por instalar.sh e iniciar.sh (carregado com ".").
# POSIX sh puro: roda no ash do Alpine (busybox), no dash, no bash e no zsh.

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
  if [ "$SISTEMA" = Darwin ]; then
    for _pasta in /opt/homebrew/bin /usr/local/bin; do
      if [ -x "$_pasta/brew" ]; then PATH="$PATH:$_pasta"; fi
    done
    if tem brew && ! node_ok; then
      _pasta="$(brew --prefix node@24 2>/dev/null || true)"
      if [ -x "$_pasta/bin/node" ]; then PATH="$_pasta/bin:$PATH"; fi
    fi
  elif ! node_ok && [ -x "$NODE_LOCAL/bin/node" ]; then
    PATH="$NODE_LOCAL/bin:$PATH"
  fi
  export PATH
  hash -r
}

versao_node() { node --version 2>/dev/null || true; }

node_ok() {
  _v="$(versao_node)"
  _v="${_v#v}"
  _v="${_v%%.*}"
  case "$_v" in '' | *[!0-9]*) return 1 ;; esac
  [ "$_v" -ge 24 ] && tem npm
}

# Gerenciador de pacotes da distro, pelo que existe no PATH (vazio se nenhum conhecido)
gerenciador() {
  for _g in apk apt-get dnf pacman; do
    if tem "$_g"; then
      echo "$_g"
      return
    fi
  done
}

ffmpeg_ok() { tem ffmpeg && tem ffprobe; }
