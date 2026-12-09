#!/bin/sh
# Configura o servidor de mídia: cria apps/media/.env.producao (permissão 600, fora do git) a partir do .env.example e
# gera, uma vez, os dois segredos (assinatura dos links e controle) com /dev/urandom. Rodar de novo não troca nada.
# Os segredos nunca são impressos: passam só por redirecionamento de arquivo.
#
# Uso: apps/media/scripts/configurar.sh [--dir /pasta/da/midia/no/servidor]
# Sem --dir, a pasta é FCINE_DIR/data/media (FCINE_DIR vem de .env.implantar); confira com o DATA_DIR do .env da API.
set -eu

cd "$(dirname "$0")/../../.."
# shellcheck source=comum.sh
. apps/media/scripts/comum.sh

DIR_MIDIA=''
while [ $# -gt 0 ]; do
  case "$1" in
    --dir)
      [ $# -ge 2 ] || erro "--dir pede a pasta de mídia do servidor."
      DIR_MIDIA="$2"
      shift
      ;;
    *) erro "Opção desconhecida: $1 (use --dir /pasta/da/midia)" ;;
  esac
  shift
done

ARQ="$PECA/.env.producao"
NOVO=1
if [ -f "$ARQ" ]; then NOVO=0; fi

if [ "$NOVO" = 1 ]; then
  if [ -z "$DIR_MIDIA" ]; then
    _base="$(destino_valor FCINE_DIR)"
    [ -n "$_base" ] || erro "Diga a pasta de mídia do servidor com --dir /caminho (ou crie .env.implantar com FCINE_DIR)."
    DIR_MIDIA="$_base/data/media"
  fi
  destino_dir "$DIR_MIDIA"
fi

segredo() {
  _s="$(head -c 32 /dev/urandom | od -An -tx1 | tr -d ' \n')"
  [ "${#_s}" = 64 ] || erro "Não consegui ler bytes aleatórios de /dev/urandom."
  printf '%s' "$_s"
}

if [ "$NOVO" = 0 ] && grep -q '^MEDIA_SIGNING_KEY=.' "$ARQ" && grep -q '^MEDIA_CONTROL_TOKEN=.' "$ARQ"; then
  echo "$ARQ já tem os dois segredos: nada foi trocado."
else
  _chave="$(segredo)"
  _token="$(segredo)"
  _fonte="$PECA/.env.example"
  if [ "$NOVO" = 0 ]; then _fonte="$ARQ"; fi
  _cr="$(printf '\r')"
  umask 077
  while IFS= read -r _linha || [ -n "$_linha" ]; do
    _linha="${_linha%"$_cr"}"
    case "$_linha" in
      MEDIA_SIGNING_KEY=) printf 'MEDIA_SIGNING_KEY=%s\n' "$_chave" ;;
      MEDIA_CONTROL_TOKEN=) printf 'MEDIA_CONTROL_TOKEN=%s\n' "$_token" ;;
      MEDIA_DIR=*) if [ "$NOVO" = 1 ]; then printf 'MEDIA_DIR=%s\n' "$DIR_MIDIA"; else printf '%s\n' "$_linha"; fi ;;
      *) printf '%s\n' "$_linha" ;;
    esac
  done <"$_fonte" >"$ARQ.tmp"
  mv "$ARQ.tmp" "$ARQ"
  grep -q '^MEDIA_SIGNING_KEY=.' "$ARQ" && grep -q '^MEDIA_CONTROL_TOKEN=.' "$ARQ" \
    || erro "O $ARQ não tem as linhas MEDIA_SIGNING_KEY e MEDIA_CONTROL_TOKEN: acrescente-as vazias e rode de novo."
  echo "Gerei os segredos e gravei $ARQ."
fi
chmod 600 "$ARQ"

cat <<FIM

A API precisa destas linhas no .env.producao dela (na raiz do repositório), com o mesmo valor:
  MEDIA_SIGNING_KEY, MEDIA_SIGNING_KEY_ID e MEDIA_CONTROL_TOKEN  (copie de $ARQ, sem mostrar na tela:)
    grep -E '^MEDIA_(SIGNING_KEY|SIGNING_KEY_ID|CONTROL_TOKEN)=' $ARQ >> .env.producao
  MEDIA_URL=http://127.0.0.1:4100  MEDIA_CONTROL_URL=http://127.0.0.1:4101  MEDIA_PUBLIC_URL=  (sem segredo; escreva à mão)
A API não lê MEDIA_DIR: ela grava em DATA_DIR/media. A saúde dela (mediaServer: dir_mismatch) avisa se as duas peças veem pastas diferentes.
Depois: apps/media/scripts/implantar.sh
FIM
