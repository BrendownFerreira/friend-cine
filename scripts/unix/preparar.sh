#!/bin/sh
# Prepara o usuário do serviço (API e torrent): cria o usuário, acerta o dono de DATA_DIR, do .env e dos logs e
# regrava os arquivos de serviço. Roda quantas vezes quiser e só faz o que falta; só reinicia se o serviço mudou.
# O instalar --servico, o update e o torrent já chamam isto. POSIX sh. Uso: scripts/friend-cine.sh preparar [--dry-run]
set -eu

cd "$(dirname "$0")/../.."
# shellcheck source=scripts/unix/comum.sh
. scripts/unix/comum.sh
# shellcheck source=scripts/unix/servico.sh
. scripts/unix/servico.sh

SIMULAR=0
for arg in "$@"; do
  case "$arg" in
    --dry-run) SIMULAR=1 ;;
    *) erro "Opção desconhecida: $arg (use --dry-run)" ;;
  esac
done
exigir_sistema
carregar_path

preparar_dono
if [ "$USUARIO_SERVICO" = "$(id -un)" ]; then
  echo "O serviço roda como $USUARIO_SERVICO, quem chamou o script: nada a preparar."
  echo "Para um usuário próprio, rode como root (o de fábrica é friend-cine) ou escreva FCINE_USER no .env."
  exit 0
fi
servico_sincronizar
if [ "$SERVICO_MUDOU" = 1 ]; then
  echo "=== O serviço mudou de usuário: reiniciando ==="
  servico_acao restart
  acertar_dono # o que o serviço antigo gravou enquanto o dono era trocado
fi
echo "Pronto: o Friend Cine roda como $USUARIO_SERVICO (grupo $GRUPO_SERVICO); dados em $PASTA_DADOS."
