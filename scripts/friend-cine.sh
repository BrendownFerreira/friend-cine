#!/bin/sh
# Ponto de entrada do Friend Cine no Linux (incluindo Alpine) e no macOS. POSIX sh: não precisa de bash.
# Uso: scripts/friend-cine.sh <comando> [--dry-run]
set -eu

cd "$(dirname "$0")/.."

ajuda() {
  cat <<'FIM'
Uso: scripts/friend-cine.sh <comando> [--dry-run]

  instalar [--servico]  instala Node, FFmpeg e dependências e monta o app; com --servico, registra o serviço
  executar              roda no terminal, sem serviço (Ctrl+C encerra)
  start | stop | restart | status   controlam o serviço
  update                baixa a versão nova do GitHub, remonta e reinicia o serviço
  torrent               instala e configura o Transmission (motor de torrent) no Alpine e liga o Friend Cine a ele
  preparar              cria o usuário do serviço e acerta as permissões (o instalar e o update já fazem)
  remover-servico       tira o serviço do sistema (os dados em data/ ficam)

--dry-run mostra o que seria feito sem alterar nada.
FIM
}

comando="${1:-ajuda}"
if [ $# -gt 0 ]; then shift; fi

case "$comando" in
  instalar) exec sh scripts/unix/instalar.sh "$@" ;;
  executar) exec sh scripts/unix/executar.sh "$@" ;;
  torrent) exec sh scripts/unix/torrent.sh "$@" ;;
  preparar) exec sh scripts/unix/preparar.sh "$@" ;;
  update | atualizar) exec sh scripts/unix/atualizar.sh "$@" ;;
  start | stop | restart | status | remover-servico)
    # shellcheck source=unix/comum.sh
    . scripts/unix/comum.sh
    # shellcheck source=unix/servico.sh
    . scripts/unix/servico.sh
    SIMULAR=0
    for arg in "$@"; do
      case "$arg" in
        --dry-run) SIMULAR=1 ;;
        *) erro "Opção desconhecida: $arg (use --dry-run)" ;;
      esac
    done
    exigir_sistema
    if [ "$comando" = remover-servico ]; then
      confirmar "Remover o serviço $SERVICO do sistema?" || erro "Cancelado."
      servico_acao remover
    else
      servico_acao "$comando"
    fi
    ;;
  ajuda | -h | --help) ajuda ;;
  *)
    ajuda >&2
    erro "Comando desconhecido: $comando"
    ;;
esac
