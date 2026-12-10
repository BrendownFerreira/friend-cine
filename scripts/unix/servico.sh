# shellcheck shell=sh
# Serviço do Friend Cine (carregado com "." depois do comum.sh, na raiz do projeto).
# O sistema de serviços é escolhido pelo que a máquina usa, não pelo nome da distro:
#   systemd (Debian, Ubuntu, Fedora, Rocky, Arch...) -> /etc/systemd/system/friend-cine.service
#   OpenRC  (Alpine, Gentoo...)                      -> /etc/init.d/friend-cine
#   launchd (macOS)                                  -> ~/Library/LaunchAgents/com.friendcine.plist (sem root)
# O serviço roda como FCINE_USER (comum.sh, usuario_servico): friend-cine quando quem instala é root, senão quem chamou.
# O código fica onde o projeto está; preparar_dono (comum.sh) acerta dados, .env e logs.

SERVICO=friend-cine
PLIST_ETIQUETA=com.friendcine

# FCINE_INIT força o tipo (usado pelo teste)
servico_tipo() {
  if [ -n "${FCINE_INIT:-}" ]; then
    echo "$FCINE_INIT"
    return
  fi
  case "$SISTEMA" in
    Darwin) echo launchd ;;
    Linux)
      if [ -d /run/systemd/system ]; then
        echo systemd
      elif [ -x /sbin/openrc-run ] && tem rc-service; then
        echo openrc
      fi
      ;;
  esac
}

servico_arquivo() {
  case "$1" in
    systemd) echo "/etc/systemd/system/$SERVICO.service" ;;
    openrc) echo "/etc/init.d/$SERVICO" ;;
    launchd) echo "$HOME/Library/LaunchAgents/$PLIST_ETIQUETA.plist" ;;
  esac
}

servico_instalado() { [ -f "$(servico_arquivo "$(servico_tipo)")" ]; }

# Gera o arquivo do serviço a partir do modelo, com a pasta onde o projeto está e o Node que está no PATH
servico_gerar() { # tipo destino
  _dir="$(pwd -P)"
  _node="$(command -v node)"
  _usuario="${USUARIO_SERVICO:-$(usuario_servico .env FCINE_USER friend-cine)}"
  _log="$HOME/Library/Logs/friend-cine.log"
  case "$_dir$_node$_usuario" in
    *'|'* | *'&'* | *'\'*) erro "O caminho do projeto ou do Node tem um caractere (| & \\) que o modelo do serviço não aceita: $_dir" ;;
  esac
  case "$1" in systemd) _modelo=friend-cine.service ;; openrc) _modelo=friend-cine.openrc ;; launchd) _modelo=friend-cine.plist ;; esac
  sed -e "s|@DIR@|$_dir|g" -e "s|@NODE@|$_node|g" -e "s|@USUARIO@|$_usuario|g" -e "s|@LOG@|$_log|g" \
    "scripts/unix/servico/$_modelo" >"$2"
}

instalar_servico() {
  _tipo="$(servico_tipo)"
  [ -n "$_tipo" ] || erro "Não reconheço o sistema de serviços (systemd, OpenRC ou launchd). Use scripts/friend-cine.sh executar."
  tem node || erro "Node.js não encontrado: instale o Node antes do serviço."
  if [ "$SIMULAR" = 0 ] && [ ! -f apps/api/dist/index.js ]; then erro "O app não está montado. Rode scripts/friend-cine.sh instalar primeiro."; fi
  if tem getenforce && [ "$(getenforce 2>/dev/null)" = Enforcing ]; then
    aviso "SELinux ativo: ele pode impedir o serviço de executar o Node ou ler a pasta se ela estiver em /home. Se o serviço não subir, veja: journalctl -u $SERVICO e ausearch -m avc."
  fi
  _alvo="$(servico_arquivo "$_tipo")"
  _quem="$(usuario_servico .env FCINE_USER friend-cine)"
  confirmar "Registrar o serviço $_tipo em $_alvo, rodando como $_quem em $(pwd -P)?" || erro "Instalação do serviço cancelada."
  preparar_dono
  _tmp="$(mktemp)"
  servico_gerar "$_tipo" "$_tmp"
  case "$_tipo" in
    systemd)
      como_root install -m 644 "$_tmp" "$_alvo"
      como_root systemctl daemon-reload
      como_root systemctl enable --now "$SERVICO"
      echo "Logs: journalctl -u $SERVICO -f"
      ;;
    openrc)
      como_root install -m 755 "$_tmp" "$_alvo"
      como_root rc-update add "$SERVICO" default
      como_root rc-service "$SERVICO" restart
      echo "Logs: tail -f /var/log/$SERVICO.log"
      ;;
    launchd)
      rodar mkdir -p "$HOME/Library/LaunchAgents" "$HOME/Library/Logs"
      rodar install -m 644 "$_tmp" "$_alvo"
      rodar launchctl bootout "gui/$(id -u)/$PLIST_ETIQUETA" 2>/dev/null || true
      rodar launchctl bootstrap "gui/$(id -u)" "$_alvo"
      echo "Logs: tail -f ~/Library/Logs/friend-cine.log"
      ;;
    *)
      rm -f "$_tmp"
      erro "Tipo de serviço desconhecido: $_tipo"
      ;;
  esac
  rm -f "$_tmp"
  acertar_dono
}

# Regrava os arquivos de serviço já instalados (API e torrent) quando o conteúdo mudou, por exemplo o usuário.
# Reinicia o torrent se o arquivo dele mudou; a API fica para quem chamou (SERVICO_MUDOU=1 avisa).
servico_sincronizar() {
  SERVICO_MUDOU=0
  _tipo="$(servico_tipo)"
  case "$_tipo" in systemd | openrc) ;; *) return 0 ;; esac
  _tmp="$(mktemp)"
  _alvo="$(servico_arquivo "$_tipo")"
  if [ -f "$_alvo" ]; then
    servico_gerar "$_tipo" "$_tmp"
    if ! cmp -s "$_tmp" "$_alvo"; then
      # para com o arquivo antigo: o novo, com outro usuário, não acha o processo que está no ar
      servico_acao stop || true
      if [ "$_tipo" = systemd ]; then
        como_root install -m 644 "$_tmp" "$_alvo"
        como_root systemctl daemon-reload
      else
        como_root install -m 755 "$_tmp" "$_alvo"
      fi
      SERVICO_MUDOU=1
    fi
  fi
  _torrent=/etc/init.d/friend-cine-torrent
  if [ "$_tipo" = openrc ] && [ -f "$_torrent" ]; then
    sed -e "s|@DATA@|$PASTA_DADOS|g" -e "s|@USUARIO@|$USUARIO_SERVICO|g" scripts/unix/servico/friend-cine-torrent.openrc >"$_tmp"
    if ! cmp -s "$_tmp" "$_torrent"; then
      como_root rc-service friend-cine-torrent stop || true # o Transmission demora a sair; o start abaixo espera
      como_root install -m 755 "$_tmp" "$_torrent"
      como_root rc-service friend-cine-torrent start
    fi
  fi
  rm -f "$_tmp"
}

servico_acao() { # start | stop | restart | status | remover
  _tipo="$(servico_tipo)"
  [ -n "$_tipo" ] || erro "Não reconheço o sistema de serviços (systemd, OpenRC ou launchd)."
  if [ "$SIMULAR" = 0 ] && ! servico_instalado; then erro "O serviço não está instalado. Rode scripts/friend-cine.sh instalar --servico"; fi
  _acao="$1"
  _alvo="$(servico_arquivo "$_tipo")"
  _alvo_launchd="gui/$(id -u)/$PLIST_ETIQUETA"
  case "$_tipo:$_acao" in
    systemd:status) rodar systemctl status "$SERVICO" --no-pager ;;
    systemd:remover)
      como_root systemctl disable --now "$SERVICO"
      como_root rm -f "$_alvo"
      como_root systemctl daemon-reload
      ;;
    systemd:*) como_root systemctl "$_acao" "$SERVICO" ;;
    openrc:status) rodar rc-service "$SERVICO" status ;;
    openrc:remover)
      como_root rc-service "$SERVICO" stop || true
      como_root rc-update del "$SERVICO" default
      como_root rm -f "$_alvo"
      ;;
    openrc:*) como_root rc-service "$SERVICO" "$_acao" ;;
    launchd:start) rodar launchctl bootstrap "gui/$(id -u)" "$_alvo" ;;
    launchd:stop) rodar launchctl bootout "$_alvo_launchd" ;;
    launchd:restart) rodar launchctl kickstart -k "$_alvo_launchd" ;;
    launchd:status) rodar launchctl print "$_alvo_launchd" ;;
    launchd:remover)
      rodar launchctl bootout "$_alvo_launchd" || true
      rodar rm -f "$_alvo"
      ;;
    *) erro "Tipo de serviço desconhecido: $_tipo" ;;
  esac
}
