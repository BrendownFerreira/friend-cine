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

# ---- Usuário do serviço (docs/instalacao.md, "Usuário e permissões") ----

# A chave do .env; sem ela, o padrão quando quem chama é root e o próprio usuário nos demais casos.
usuario_servico() { # arquivo chave padrão
  _u=''
  if [ -f "$1" ] && [ ! -r "$1" ]; then erro "Não consigo ler $1 (ele é do usuário do serviço): rode este comando como root, com sudo ou com doas."; fi
  if [ -f "$1" ]; then _u="$(sed -n "s/^$2=//p" "$1" | tail -n 1 | tr -d '\r')"; fi
  if [ -z "$_u" ]; then
    if [ "$(id -u)" != 0 ]; then
      id -un
      return
    fi
    _u="$3"
  fi
  case "$_u" in
    root) erro "$2=root: o serviço não roda como root. Escolha outro nome (o de fábrica é $3)." ;;
    [a-z]*) ;;
    *) erro "$2=$_u: o nome do usuário começa por letra minúscula." ;;
  esac
  case "$_u" in *[!a-z0-9_-]*) erro "$2=$_u: o nome do usuário só leva letras minúsculas, números, _ e -." ;; esac
  echo "$_u"
}

# Usuário e grupo de sistema, sem senha e sem shell; não mexe em quem já existe
criar_usuario() { # nome
  if id "$1" >/dev/null 2>&1; then return 0; fi
  echo "Criando o usuário de sistema $1 (sem senha e sem shell)"
  if tem useradd; then
    como_root useradd --system --user-group --no-create-home --home-dir /nonexistent --shell /sbin/nologin "$1"
  else
    if ! grep -q "^$1:" /etc/group 2>/dev/null; then como_root addgroup -S "$1"; fi
    como_root adduser -S -D -H -h /nonexistent -s /sbin/nologin -G "$1" "$1"
  fi
}

# Põe o usuário num grupo que a máquina tem (video e render: aceleração por placa de vídeo)
entrar_no_grupo() { # usuário grupo
  grep -q "^$2:" /etc/group 2>/dev/null || return 0
  if id -nG "$1" 2>/dev/null | tr ' ' '\n' | grep -qx "$2"; then return 0; fi
  if tem usermod; then como_root usermod -aG "$2" "$1"; else como_root addgroup "$1" "$2"; fi
}

# Pasta de dados: DATA_DIR do .env (padrão ./data), em caminho absoluto
pasta_dados() {
  _d=''
  if [ -f .env ]; then _d="$(sed -n 's/^DATA_DIR=//p' .env | tail -n 1 | tr -d '\r')"; fi
  _d="${_d:-./data}"
  case "$_d" in /*) ;; *) _d="$(pwd -P)/${_d#./}" ;; esac
  echo "$_d"
}

# Passa para o usuário do serviço o que em DATA_DIR ainda não é dele (o update e o torrent gravam como quem os chama)
acertar_dono() {
  if [ "${USUARIO_SERVICO:-}" = "$(id -un)" ] || [ -z "${USUARIO_SERVICO:-}" ]; then return 0; fi
  como_root find "$PASTA_DADOS" ! -user "$USUARIO_SERVICO" -exec chown -h "$USUARIO_SERVICO:$GRUPO_SERVICO" {} +
  como_root chmod 750 "$PASTA_DADOS"
}

# Deixa o usuário do serviço pronto: cria, confere que ele alcança o programa, e acerta dados, .env e logs.
# Define USUARIO_SERVICO, GRUPO_SERVICO e PASTA_DADOS. Pode rodar quantas vezes quiser. O código continua do root.
preparar_dono() {
  PASTA_DADOS="$(pasta_dados)"
  if [ "$SISTEMA" != Linux ]; then
    USUARIO_SERVICO="$(id -un)" # macOS: o launchd roda como o usuário da sessão
    return 0
  fi
  USUARIO_SERVICO="$(usuario_servico .env FCINE_USER friend-cine)"
  if [ "$USUARIO_SERVICO" = "$(id -un)" ]; then return 0; fi
  case "$PASTA_DADOS" in
    / | /bin* | /boot* | /dev* | /etc* | /lib* | /proc* | /root | /sbin* | /sys* | /usr* | /var)
      erro "DATA_DIR=$PASTA_DADOS é uma pasta do sistema: não vou trocar o dono dela. Aponte DATA_DIR para uma pasta só do Friend Cine." ;;
  esac
  criar_usuario "$USUARIO_SERVICO"
  entrar_no_grupo "$USUARIO_SERVICO" video
  entrar_no_grupo "$USUARIO_SERVICO" render
  GRUPO_SERVICO="$(id -gn "$USUARIO_SERVICO" 2>/dev/null || echo "$USUARIO_SERVICO")"
  # confere antes de mexer: o usuário novo precisa executar o Node e o FFmpeg e ler o projeto
  if [ "$SIMULAR" = 0 ]; then
    _aqui="$(pwd -P)"
    for _alvo in "$(command -v node || true)" "$(command -v ffmpeg || true)"; do
      [ -n "$_alvo" ] || continue
      como_root su -s /bin/sh "$USUARIO_SERVICO" -c "test -x '$_alvo'" \
        || erro "O usuário $USUARIO_SERVICO não consegue executar $_alvo (instalado na pasta de outro usuário?). Instale-o para o sistema todo ou escolha outro FCINE_USER. Nada foi alterado."
    done
    como_root su -s /bin/sh "$USUARIO_SERVICO" -c "test -r '$_aqui/package.json'" \
      || erro "O usuário $USUARIO_SERVICO não consegue ler $_aqui (pasta dentro de uma /home fechada?). Mova o projeto para /opt ou /srv, ou escolha outro FCINE_USER. Nada foi alterado."
  fi
  como_root mkdir -p "$PASTA_DADOS"
  acertar_dono
  if [ -f .env ]; then
    # do usuário do serviço e de mais ninguém: o grupo dele também tem o servidor de vídeo, que só precisa ler a mídia
    como_root chown "$USUARIO_SERVICO:root" .env
    como_root chmod 400 .env
  fi
  # OpenRC grava o log em arquivo (o systemd usa o journal): o arquivo nasce com o dono certo
  if [ -x /sbin/openrc-run ]; then
    for _log in /var/log/friend-cine.log /var/log/friend-cine-torrent.log; do
      como_root touch "$_log"
      como_root chown "$USUARIO_SERVICO:$GRUPO_SERVICO" "$_log"
      como_root chmod 600 "$_log"
    done
  fi
}
