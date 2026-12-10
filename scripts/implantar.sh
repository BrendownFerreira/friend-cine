#!/bin/sh
# Implanta o Friend Cine num servidor por SSH, a partir da máquina de desenvolvimento (Linux, macOS ou Git Bash no Windows).
# O .env do servidor é gerido aqui, em .env.producao (fora do git), e enviado por cima do de lá, com cópia antes.
#
# Uso: scripts/implantar.sh <comando>
#   puxar-env   traz o .env do servidor para .env.producao (a primeira vez, ou para rever o que está lá)
#   env         envia .env.producao ao servidor (o de lá vira .env.bak-<data>)
#   update      roda scripts/friend-cine.sh update no servidor (pull, cópia do banco, build, Transmission se faltar, restart)
#   tudo        env e depois update
#
# O destino vem de .env.implantar (fora do git): FCINE_SSH=usuario@servidor e FCINE_DIR=/caminho/do/projeto.
# Nenhum valor do .env é impresso: os arquivos só passam por scp.
set -eu

cd "$(dirname "$0")/.."

erro() { echo "Erro: $*" >&2; exit 1; }

[ -f .env.implantar ] || erro "Crie .env.implantar com FCINE_SSH=usuario@servidor e FCINE_DIR=/caminho/do/projeto."
FCINE_SSH="$(sed -n 's/^FCINE_SSH=//p' .env.implantar | tail -n 1 | tr -d '\r')"
FCINE_DIR="$(sed -n 's/^FCINE_DIR=//p' .env.implantar | tail -n 1 | tr -d '\r')"
[ -n "$FCINE_SSH" ] && [ -n "$FCINE_DIR" ] || erro ".env.implantar precisa de FCINE_SSH e FCINE_DIR."
case "$FCINE_DIR" in /*) ;; *) erro "FCINE_DIR precisa ser um caminho absoluto." ;; esac
case "$FCINE_DIR" in *[!A-Za-z0-9/._-]*) erro "FCINE_DIR só pode ter letras, números, / . _ e -." ;; esac

remoto() { ssh -o BatchMode=yes "$FCINE_SSH" "$@"; }

puxar_env() {
  if [ -f .env.producao ]; then cp .env.producao ".env.producao.bak-$(date +%Y%m%d-%H%M%S)"; fi
  (umask 077 && scp -q -o BatchMode=yes "$FCINE_SSH:$FCINE_DIR/.env" .env.producao)
  echo "Trouxe o .env do servidor para .env.producao."
}

enviar_env() {
  [ -f .env.producao ] || erro "Não achei .env.producao. Rode scripts/implantar.sh puxar-env primeiro."
  grep -q '^DB_DRIVER=' .env.producao || erro ".env.producao sem DB_DRIVER: confira o arquivo antes de enviar."
  carimbo="$(date +%Y%m%d-%H%M%S)"
  remoto "cd '$FCINE_DIR' && cp -p .env .env.bak-$carimbo"
  scp -q -o BatchMode=yes .env.producao "$FCINE_SSH:$FCINE_DIR/.env.novo"
  # CRLF do Windows quebraria a leitura do .env no servidor
  # cat por cima, e não mv: o .env mantém o dono e o modo que o preparar deixou (root, grupo do serviço, 640)
  remoto "cd '$FCINE_DIR' && (umask 077 && tr -d '\r' < .env.novo > .env.tmp) && rm -f .env.novo && cat .env.tmp > .env && rm -f .env.tmp"
  echo "Enviei .env.producao ao servidor (o anterior ficou em .env.bak-$carimbo)."
}

update() { remoto "cd '$FCINE_DIR' && sh scripts/friend-cine.sh update"; }

case "${1:-}" in
  puxar-env) puxar_env ;;
  env) enviar_env ;;
  update) update ;;
  tudo) enviar_env && update ;;
  *) sed -n '5,10p' "$0" | sed 's/^# \{0,1\}//'; exit 1 ;;
esac
