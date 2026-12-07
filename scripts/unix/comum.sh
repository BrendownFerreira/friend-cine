# shellcheck shell=sh
# Funções usadas por instalar.sh, executar.sh, servico.sh e atualizar.sh (carregado com ".").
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

# Com --dry-run (SIMULAR=1) só mostra o que faria
rodar() {
  if [ "$SIMULAR" = 1 ]; then
    echo "[simulação] $*"
  else
    "$@"
  fi
}

confirmar() {
  if [ "$SIMULAR" = 1 ]; then return 0; fi
  printf '%s [s/N] ' "$1"
  resposta=''
  read -r resposta || true
  case "$resposta" in [sS] | [sS][iI][mM]) return 0 ;; *) return 1 ;; esac
}

# Sem ser root usa sudo ou, onde não há sudo (Alpine), doas
como_root() {
  if [ "$(id -u)" = 0 ]; then
    rodar "$@"
  elif tem sudo || { [ "$SIMULAR" = 1 ] && ! tem doas; }; then
    rodar sudo "$@"
  elif tem doas; then
    rodar doas "$@"
  else
    erro "Preciso de administrador para alterar o sistema e não achei sudo nem doas. Rode como root ou execute: $*"
  fi
}
