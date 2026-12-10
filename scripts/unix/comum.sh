# shellcheck shell=sh
# Funções usadas por instalar.sh, executar.sh, servico.sh e atualizar.sh (carregado com ".").
# POSIX sh puro: roda no ash do Alpine (busybox), no dash, no bash e no zsh.

# root instala para o sistema: o usuário do serviço não entra em /root
if [ "$(id -u)" = 0 ]; then NODE_LOCAL=/usr/local/lib/friend-cine/node; else NODE_LOCAL="$HOME/.local/share/friend-cine/node"; fi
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
  if [ -f "$1" ] && [ ! -r "$1" ]; then erro "Não consigo ler $1 (ele é do root e do grupo do serviço): rode este comando como root, com sudo ou com doas."; fi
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
    if grep -q "^$1:" /etc/group 2>/dev/null; then _grupo="-g $1"; else _grupo=--user-group; fi
    # shellcheck disable=SC2086
    como_root useradd --system $_grupo --no-create-home --home-dir /nonexistent --shell /sbin/nologin "$1"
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

# Passa DATA_DIR para o usuário do serviço. A árvore inteira só na primeira vez (a pasta ainda é de outro dono);
# depois, só o que o update e o torrent gravam como administrador, sem descer nem seguir link: o root não sai
# trocando dono numa árvore em que o serviço já escreve.
# shortcut: entre o find e o chown um serviço invadido ainda pode trocar um arquivo dessas três pastas; fecha de vez quando a cópia do banco rodar como o usuário do serviço.
acertar_dono() {
  if [ "${USUARIO_SERVICO:-}" = "$(id -un)" ] || [ -z "${USUARIO_SERVICO:-}" ]; then return 0; fi
  if [ "$SIMULAR" = 1 ] || [ "${DONO_MIGRADO:-0}" = 1 ] || [ "$(como_root stat -c %U "$PASTA_DADOS")" != "$USUARIO_SERVICO" ]; then
    DONO_MIGRADO=1 # a chamada depois do reinício pega o que o serviço antigo gravou durante a troca
    # o serviço ainda no ar apaga e renomeia arquivo durante a varredura: isso não derruba o update, a segunda passada pega o resto
    como_root find "$PASTA_DADOS" ! -user "$USUARIO_SERVICO" -exec chown -h "$USUARIO_SERVICO:$GRUPO_SERVICO" {} + \
      || aviso "Alguns arquivos de $PASTA_DADOS mudaram durante a troca de dono; rode scripts/friend-cine.sh preparar de novo se o serviço reclamar de permissão."
  else
    for _sub in backups transmission torrents; do
      [ -d "$PASTA_DADOS/$_sub" ] || continue
      como_root find "$PASTA_DADOS/$_sub" -maxdepth 1 -xdev \( -type d -o -type f -links 1 \) ! -user "$USUARIO_SERVICO" -exec chown -h "$USUARIO_SERVICO:$GRUPO_SERVICO" {} +
    done
  fi
  # 751: o servidor de vídeo atravessa a pasta para ler a mídia, sem listar o resto e sem entrar no grupo da API
  como_root chmod 751 "$PASTA_DADOS"
  # as cópias do banco não são para mais ninguém
  if [ "$SIMULAR" = 1 ] || [ -d "$PASTA_DADOS/backups" ]; then como_root chmod 700 "$PASTA_DADOS/backups"; fi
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
  # o caminho vai para o arquivo de serviço e para um chown do root: resolvido, sem caractere estranho e fundo o bastante
  if tem readlink; then PASTA_DADOS="$(readlink -f "$PASTA_DADOS" 2>/dev/null || echo "$PASTA_DADOS")"; fi
  case "$PASTA_DADOS" in
    *[!A-Za-z0-9._/-]* | *..*) erro "DATA_DIR=$PASTA_DADOS: o caminho só pode ter letras, números, ponto, _, - e /. Nada foi alterado." ;;
  esac
  case "$PASTA_DADOS" in
    /*/*) ;;
    *) erro "DATA_DIR=$PASTA_DADOS é uma pasta de primeiro nível: não vou trocar o dono dela. Aponte DATA_DIR para uma pasta só do Friend Cine." ;;
  esac
  case "$PASTA_DADOS" in
    /bin* | /boot* | /dev* | /etc* | /lib* | /proc* | /root* | /run* | /sbin* | /sys* | /usr* | /var/lib | /var/log* | /var/run* | /var/spool* | /var/tmp)
      erro "DATA_DIR=$PASTA_DADOS é uma pasta do sistema: não vou trocar o dono dela. Aponte DATA_DIR para uma pasta só do Friend Cine." ;;
  esac
  case "$(pwd -P)/" in
    "$PASTA_DADOS"/*) erro "DATA_DIR=$PASTA_DADOS contém a pasta do projeto: o serviço viraria dono do próprio código. Aponte DATA_DIR para uma pasta só de dados. Nada foi alterado." ;;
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
  if [ "$SIMULAR" = 0 ]; then
    como_root su -s /bin/sh "$USUARIO_SERVICO" -c "test -w '$PASTA_DADOS'" \
      || erro "O usuário $USUARIO_SERVICO não consegue gravar em $PASTA_DADOS (uma pasta acima fechada para outros usuários?). O serviço não foi reiniciado."
  fi
  if [ -f .env ]; then
    # do root: o serviço lê pelo grupo e não consegue reescrever o que os scripts do root confiam (FCINE_USER, DATA_DIR)
    como_root chown "root:$GRUPO_SERVICO" .env
    como_root chmod 640 .env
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
