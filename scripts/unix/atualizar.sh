#!/bin/sh
# Atualiza o Friend Cine pelo GitHub (git pull), reinstala o que mudou, remonta e reinicia o serviço, se houver.
# POSIX sh: não precisa de bash. Uso: scripts/friend-cine.sh update [--dry-run]
set -eu

cd "$(dirname "$0")/../.."
# shellcheck source=scripts/unix/comum.sh
. scripts/unix/comum.sh

SIMULAR=0
DEPOIS=0
for arg in "$@"; do
  case "$arg" in
    --dry-run) SIMULAR=1 ;;
    --depois-do-pull) DEPOIS=1 ;; # interno: segunda fase, já com os scripts novos
    *) erro "Opção desconhecida: $arg (use --dry-run)" ;;
  esac
done

exigir_sistema
carregar_path
node_ok || erro "Node.js 24 ou mais novo não encontrado. Rode scripts/friend-cine.sh instalar primeiro."

if [ "$DEPOIS" = 0 ]; then
  if ! tem git || [ ! -e .git ]; then erro "Esta pasta não é um clone do git: só dá para atualizar quem baixou o projeto com git clone."; fi
  echo "=== Baixando a versão nova do GitHub ==="
  rodar git pull --ff-only || erro "O git pull não conseguiu avançar (alterações locais ou histórico divergente). Resolva no git e rode de novo."
  # o sh lê o script aos poucos: continua num processo novo, com os scripts já atualizados
  if [ "$SIMULAR" = 0 ]; then exec sh scripts/unix/atualizar.sh --depois-do-pull; fi
fi

echo "=== Copiando o banco (DATA_DIR/backups) ==="
rodar node --disable-warning=ExperimentalWarning scripts/copiar-banco.mjs \
  || erro "A cópia do banco falhou (mensagem acima): o update parou antes de reinstalar, montar e reiniciar. Resolva e rode scripts/friend-cine.sh update de novo."
echo "=== Atualizando dependências ==="
rodar npm ci
echo "=== Montando o aplicativo ==="
rodar npm run build
if [ "$SIMULAR" = 0 ]; then touch node_modules/.fcine-montado; fi

# .env com TRANSMISSION_URL num Alpine sem o Transmission: instala e configura (a senha do .env é mantida)
if [ "$(gerenciador)" = apk ] && [ -f .env ] && grep -q '^TRANSMISSION_URL=.' .env && ! tem transmission-daemon; then
  echo "=== Instalando o Transmission (o .env pede o torrent) ==="
  if [ "$SIMULAR" = 1 ]; then sh scripts/unix/torrent.sh --dry-run; else sh scripts/unix/torrent.sh --sim; fi
fi

# shellcheck source=scripts/unix/servico.sh
. scripts/unix/servico.sh
# usuário do serviço e permissões: a cópia do banco e a montagem acima rodaram como quem atualiza
preparar_dono
servico_sincronizar
if [ "$SIMULAR" = 1 ] || servico_instalado; then
  echo "=== Reiniciando o serviço ==="
  servico_acao restart
  acertar_dono
else
  echo "Pronto. Sem serviço instalado: reinicie com scripts/friend-cine.sh executar."
fi
