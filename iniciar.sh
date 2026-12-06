#!/usr/bin/env bash
# Inicia o Friend Cine no Linux e no macOS. Ctrl+C encerra.
# Uso: ./iniciar.sh [--dry-run]
set -euo pipefail

cd "$(dirname "${BASH_SOURCE[0]}")"
# shellcheck source=scripts/unix/comum.sh
source scripts/unix/comum.sh

SIMULAR=0
for arg in "$@"; do
  case "$arg" in
    --dry-run) SIMULAR=1 ;;
    *) erro "Opção desconhecida: $arg (use --dry-run)" ;;
  esac
done

exigir_sistema
carregar_path
node_ok || erro "Node.js 24 ou mais novo não encontrado. Rode ./instalar.sh primeiro."
ffmpeg_ok || aviso "FFmpeg não encontrado: a conversão de vídeos não vai funcionar. Rode ./instalar.sh"
if [ ! -d node_modules ]; then
  if [ "$SIMULAR" = 1 ]; then
    echo "[simulação] dependências ausentes: o início real pediria o ./instalar.sh"
  else
    erro "Dependências não instaladas. Rode ./instalar.sh primeiro."
  fi
fi

# atualização do app (git pull): dependências novas pedem npm install e uma montagem nova
if [ -d node_modules ] && [ -f apps/api/dist/index.js ] && [ package-lock.json -nt apps/api/dist/index.js ]; then
  echo "=== Atualizando dependências ==="
  if [ "$SIMULAR" = 1 ]; then
    echo "[simulação] npm install"
    echo "[simulação] npm run build"
  else
    npm install
    npm run build
  fi
elif [ ! -f packages/shared/dist/index.js ] || [ ! -f apps/web/build/index.html ] || [ ! -f apps/api/dist/index.js ]; then
  echo "=== Montando o aplicativo (só na primeira vez) ==="
  if [ "$SIMULAR" = 1 ]; then
    echo "[simulação] npm run build"
  else
    npm run build
  fi
fi

porta="${PORT:-}"
if [ -z "$porta" ] && [ -f .env ]; then
  porta="$(sed -n 's/^[[:space:]]*PORT[[:space:]]*=[[:space:]]*\([0-9][0-9]*\).*/\1/p' .env | tail -n 1)"
fi
porta="${porta:-4000}"

echo
echo 'Os endereços para acessar aparecem abaixo ("local" neste computador, "rede" nos outros aparelhos).'
if [ "$SISTEMA" = Darwin ]; then
  echo "Se outro aparelho não abrir: quando o macOS perguntar, permita conexões de entrada para o node"
  echo "(Ajustes do Sistema > Rede > Firewall)."
else
  echo "Se outro aparelho não abrir, libere a porta $porta no firewall, por exemplo:"
  echo "  sudo ufw allow $porta/tcp"
  echo "  sudo firewall-cmd --add-port=$porta/tcp --permanent && sudo firewall-cmd --reload"
fi
echo "Para encerrar: Ctrl+C."
echo

if [ "$SIMULAR" = 1 ]; then
  echo "[simulação] npm start"
else
  # exec: o Ctrl+C vai direto para o npm e o servidor encerra
  exec npm start
fi
