#!/bin/sh
# Inicia o Friend Cine no Linux (incluindo Alpine) e no macOS. Ctrl+C encerra.
# POSIX sh: não precisa de bash. Uso: scripts/friend-cine.sh executar [--dry-run]
# Para rodar em segundo plano, como serviço: scripts/friend-cine.sh instalar --servico
set -eu

cd "$(dirname "$0")/../.."
# shellcheck source=scripts/unix/comum.sh
. scripts/unix/comum.sh

SIMULAR=0
for arg in "$@"; do
  case "$arg" in
    --dry-run) SIMULAR=1 ;;
    *) erro "Opção desconhecida: $arg (use --dry-run)" ;;
  esac
done

exigir_sistema
carregar_path
node_ok || erro "Node.js 24 ou mais novo não encontrado. Rode scripts/friend-cine.sh instalar primeiro."
ffmpeg_ok || aviso "FFmpeg não encontrado: a conversão de vídeos não vai funcionar. Rode scripts/friend-cine.sh instalar"
if [ ! -d node_modules ]; then
  if [ "$SIMULAR" = 1 ]; then
    echo "[simulação] dependências ausentes: o início real pediria o scripts/friend-cine.sh instalar"
  else
    erro "Dependências não instaladas. Rode scripts/friend-cine.sh instalar primeiro."
  fi
fi

# Atualização do app (git pull): se o package-lock.json é mais novo que o selo da última montagem (ou não há selo),
# reinstala e remonta uma vez. O selo é do início/instalador, não do dist: o tsc não reescreve o que não mudou.
# Código mais novo que o selo (atualização sem dependência nova) só remonta.
selo=node_modules/.fcine-montado
# algum arquivo de código mais novo que o selo? pula o que a montagem gera e as dependências
codigo_novo() {
  [ -f "$selo" ] && [ -n "$(find apps packages \( -name node_modules -o -name dist -o -name build -o -name .svelte-kit -o -name generated \) -prune \
    -o -type f -newer "$selo" -print 2>/dev/null | head -n 1)" ]
}
if [ -d node_modules ] && [ -f apps/api/dist/index.js ] && [ -f package-lock.json ] && { [ ! -f "$selo" ] || [ package-lock.json -nt "$selo" ]; }; then
  echo "=== Atualizando dependências (feche o Friend Cine se ele estiver aberto) ==="
  if [ "$SIMULAR" = 1 ]; then
    echo "[simulação] npm ci"
    echo "[simulação] npm run build"
  else
    npm ci || erro "Falhou: atualizar dependências. Se o Friend Cine estava aberto, feche-o (a outra janela do executar, o serviço ou o npm start) e inicie de novo."
    npm run build
    touch "$selo"
  fi
elif [ ! -f packages/shared/dist/index.js ] || [ ! -f apps/web/build/index.html ] || [ ! -f apps/api/dist/index.js ]; then
  echo "=== Montando o aplicativo (só na primeira vez) ==="
  if [ "$SIMULAR" = 1 ]; then
    echo "[simulação] npm run build"
  else
    npm run build
    [ -d node_modules ] && touch "$selo"
  fi
elif codigo_novo; then
  echo "=== Montando o aplicativo (código novo) ==="
  if [ "$SIMULAR" = 1 ]; then
    echo "[simulação] npm run build"
  else
    npm run build
    touch "$selo"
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
  echo "(No Alpine não há firewall ativo por padrão; se você ativou um, como o nftables, libere a porta nele.)"
fi
echo "Para encerrar: Ctrl+C."
echo

if [ "$SIMULAR" = 1 ]; then
  echo "[simulação] npm start"
else
  # exec: o Ctrl+C vai direto para o npm e o servidor encerra
  exec npm start
fi
