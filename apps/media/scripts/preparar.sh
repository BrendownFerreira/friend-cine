#!/bin/sh
# Prepara o usuário do servidor de mídia no servidor: cria o usuário de sistema, acerta o .env e o log da peça e
# garante que ele lê a pasta de mídia (entra no grupo dono dela, se precisar). Não conhece a API: serve para a peça
# instalada sozinha em outra máquina. Roda quantas vezes quiser. O implantar.sh já usa a função daqui.
#
# Uso, no servidor, como root (ou com doas/sudo): sh apps/media/scripts/preparar.sh [--dir /pasta/da/peça] [--user nome]
#   --dir   pasta da peça, onde estão o .env e dist/ (padrão: a pasta acima deste script)
#   --user  usuário do serviço (padrão: MEDIA_USER do .env; sem ela, friend-cine-media para root e quem chamou nos demais)
set -eu

preparar_midia() { # pasta-da-peça usuário
  _dest="$1"
  _u="$2"
  _servico=friend-cine-media
  if [ "$_u" = "$(id -un)" ]; then
    echo "usuário: o serviço roda como $_u, quem chamou"
    return 0
  fi
  case "$_u" in
    root | '' | [!a-z]* | *[!a-z0-9_-]*)
      echo "Usuário inválido para o serviço: '$_u' (letras minúsculas, números, _ e -, começando por letra; root não vale)." >&2
      return 1
      ;;
  esac
  if [ "$(id -u)" = 0 ]; then _r=''; elif command -v doas >/dev/null 2>&1; then _r=doas; elif command -v sudo >/dev/null 2>&1; then _r='sudo -n'; else
    echo 'Preciso de root, doas ou sudo para preparar o usuário do serviço.' >&2
    return 1
  fi
  # lido antes de fechar o .env para o grupo do serviço
  _midia="$($_r sed -n 's/^MEDIA_DIR=//p' "$_dest/.env" | tail -n 1)"
  if ! id "$_u" >/dev/null 2>&1; then
    if command -v useradd >/dev/null 2>&1; then
      $_r useradd --system --user-group --no-create-home --home-dir /nonexistent --shell /sbin/nologin "$_u"
    else
      grep -q "^$_u:" /etc/group 2>/dev/null || $_r addgroup -S "$_u"
      $_r adduser -S -D -H -h /nonexistent -s /sbin/nologin -G "$_u" "$_u"
    fi
    echo "usuário: $_u criado (sem senha e sem shell)"
  fi
  _g="$(id -gn "$_u")"
  $_r chown "root:$_g" "$_dest/.env"
  $_r chmod 640 "$_dest/.env"
  $_r touch "/var/log/$_servico.log"
  $_r chown "$_u:$_g" "/var/log/$_servico.log"
  $_r chmod 600 "/var/log/$_servico.log"
  _le() { $_r su -s /bin/sh "$_u" -c "ls '$_midia' >/dev/null 2>&1"; }
  if ! _le; then
    # a pasta é de outro usuário (a API): o serviço entra no grupo dono dela, só para ler
    _gm="$($_r stat -c %G "$_midia" 2>/dev/null || true)"
    case "$_gm" in
      '' | root | UNKNOWN) ;;
      *) if command -v usermod >/dev/null 2>&1; then $_r usermod -aG "$_gm" "$_u"; else $_r addgroup "$_u" "$_gm"; fi ;;
    esac
    if ! _le; then
      echo "O usuário $_u não consegue ler a pasta de mídia ($_midia, grupo ${_gm:-desconhecido})." >&2
      echo "Dê leitura ao grupo dele (chgrp -R $_g e chmod -R g+rX nessa pasta) ou, com a API na mesma máquina, rode antes scripts/friend-cine.sh preparar." >&2
      return 1
    fi
  fi
  if ! $_r su -s /bin/sh "$_u" -c "test -x '$_dest/dist/$_servico'"; then
    echo "O usuário $_u não consegue executar $_dest/dist/$_servico (pasta fechada para outros usuários?)." >&2
    return 1
  fi
  echo "usuário: $_u (grupo $_g) lê $_midia"
}

# o implantar.sh cola este arquivo no roteiro que roda no servidor e só quer a função
if [ "${PREPARAR_SO_FUNCAO:-0}" != 1 ]; then
  DEST="$(cd "$(dirname "$0")/.." && pwd -P)"
  USUARIO=''
  while [ $# -gt 0 ]; do
    case "$1" in
      --dir | --user)
        [ $# -ge 2 ] || { echo "$1 pede um valor." >&2; exit 1; }
        if [ "$1" = --dir ]; then DEST="$2"; else USUARIO="$2"; fi
        shift
        ;;
      *) echo "Opção desconhecida: $1 (use --dir /pasta ou --user nome)" >&2; exit 1 ;;
    esac
    shift
  done
  [ -f "$DEST/.env" ] || { echo "Não achei $DEST/.env: aponte a pasta da peça com --dir." >&2; exit 1; }
  if [ -z "$USUARIO" ]; then USUARIO="$(sed -n 's/^MEDIA_USER=//p' "$DEST/.env" 2>/dev/null | tail -n 1)"; fi
  if [ -z "$USUARIO" ]; then if [ "$(id -u)" = 0 ]; then USUARIO=friend-cine-media; else USUARIO="$(id -un)"; fi; fi
  preparar_midia "$DEST" "$USUARIO"
  # serviço já instalado com outro usuário: troca a linha e reinicia
  INIT=/etc/init.d/friend-cine-media
  if [ -f "$INIT" ] && ! grep -qx "command_user=\"$USUARIO\"" "$INIT"; then
    if [ "$(id -u)" = 0 ]; then R=''; elif command -v doas >/dev/null 2>&1; then R=doas; else R='sudo -n'; fi
    TMP="$(mktemp)"
    sed "s|^command_user=.*|command_user=\"$USUARIO\"|" "$INIT" >"$TMP"
    $R install -m 755 "$TMP" "$INIT"
    rm -f "$TMP"
    $R rc-service friend-cine-media restart
    echo "serviço: passou a rodar como $USUARIO"
  fi
fi
