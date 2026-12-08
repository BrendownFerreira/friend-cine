#!/bin/sh
# Instala e configura o Transmission (motor de torrent) no Alpine e liga o Friend Cine a ele pelo .env.
# Uso: scripts/friend-cine.sh torrent [--dry-run]. POSIX sh (ash do Alpine).
# A senha do RPC é gerada aqui e só trafega por redirecionamento de arquivo: nunca é impressa nem vai em argumento de comando.
set -eu

cd "$(dirname "$0")/../.."
# shellcheck source=comum.sh
. scripts/unix/comum.sh

SIMULAR=0
for arg in "$@"; do
  case "$arg" in
    --dry-run) SIMULAR=1 ;;
    *) erro "Opção desconhecida: $arg (use --dry-run)" ;;
  esac
done
exigir_sistema

TORRENT_SERVICO=friend-cine-torrent
TORRENT_URL=http://127.0.0.1:9091/transmission/rpc
TORRENT_USUARIO=friend-cine

if [ "$(gerenciador)" != apk ]; then
  cat <<FIM
Este comando só automatiza o Alpine (apk). Neste sistema, a configuração do torrent é manual:
  - instale o Transmission (transmission-daemon) e rode-o como o mesmo usuário do Friend Cine;
  - RPC só em 127.0.0.1:9091, com usuário e senha, porta de entrada fechada (port-forwarding-enabled falso),
    2 downloads ao mesmo tempo, sem pré-alocação e sem semear (ratio-limit 0);
  - ponha TRANSMISSION_URL, TRANSMISSION_USER e TRANSMISSION_PASSWORD no .env e reinicie o Friend Cine.
Os valores exatos estão na seção "Torrent" de docs/instalacao.md. Nada foi alterado.
FIM
  exit 0
fi

# Pasta de dados: DATA_DIR do .env (padrão ./data), em caminho absoluto
valor_env() { [ -f .env ] && sed -n "s/^$1=//p" .env | tail -n 1 || true; }
DADOS="$(valor_env DATA_DIR)"
DADOS="${DADOS:-./data}"
case "$DADOS" in /*) ;; *) DADOS="$(pwd -P)/${DADOS#./}" ;; esac
USUARIO="$(id -un)"
case "$DADOS$USUARIO" in
  *'|'* | *'&'* | *'\'* | *'"'*) erro "O caminho dos dados ou o usuário tem um caractere (| & \ \") que o modelo não aceita: $DADOS" ;;
esac
ARQUIVO_SERVICO="/etc/init.d/$TORRENT_SERVICO"

# Escreve o settings.json em stdout; a senha vem da variável SENHA
settings() {
  cat <<FIM
{
    "download-dir": "$DADOS/torrents",
    "download-queue-enabled": true,
    "download-queue-size": 2,
    "incomplete-dir-enabled": false,
    "port-forwarding-enabled": false,
    "preallocation": 0,
    "ratio-limit": 0,
    "ratio-limit-enabled": true,
    "rename-partial-files": true,
    "rpc-authentication-required": true,
    "rpc-bind-address": "127.0.0.1",
    "rpc-enabled": true,
    "rpc-password": "$SENHA",
    "rpc-username": "$TORRENT_USUARIO",
    "umask": 2
}
FIM
}

if [ "$SIMULAR" = 1 ]; then
  SENHA='<senha aleatória de 24 caracteres, não mostrada>'
  echo "=== Torrent (simulação: nada é alterado) ==="
  como_root apk add --no-cache transmission-daemon
  echo "[simulação] parar o serviço $TORRENT_SERVICO, se existir (o Transmission regrava o settings.json ao sair)"
  echo "[simulação] criar $DADOS/transmission e $DADOS/torrents"
  echo "[simulação] gravar $DADOS/transmission/settings.json (modo 0600):"
  settings
  echo "[simulação] instalar o serviço OpenRC em $ARQUIVO_SERVICO, ligar no boot e iniciar"
  echo "[simulação] gravar no .env (a senha já gravada ali é mantida; senão, é gerada agora):"
  echo "  TRANSMISSION_URL=$TORRENT_URL"
  echo "  TRANSMISSION_USER=$TORRENT_USUARIO"
  echo "  TRANSMISSION_PASSWORD=<senha>"
  echo "Depois: scripts/friend-cine.sh restart"
  exit 0
fi

[ -f .env ] || erro "Não achei o .env. Rode scripts/friend-cine.sh instalar primeiro."
tem rc-service || erro "O Alpine precisa do OpenRC (rc-service); não encontrei."
if [ "$(id -u)" = 0 ]; then aviso "Rodando como root: o Transmission também vai rodar como root. Prefira chamar o script com o usuário do Friend Cine."; fi
confirmar "Instalar o Transmission com o apk e configurá-lo para o Friend Cine (usuário $USUARIO, dados em $DADOS)?" || erro "Cancelado."

como_root apk add --no-cache transmission-daemon
if [ -f "$ARQUIVO_SERVICO" ]; then como_root rc-service "$TORRENT_SERVICO" stop || true; fi

# Rodar de novo não troca a senha que já está no .env
SENHA="$(valor_env TRANSMISSION_PASSWORD)"
if [ -z "$SENHA" ]; then
  SENHA="$(head -c 512 /dev/urandom | tr -dc 'A-Za-z0-9' | head -c 24)"
fi
[ "${#SENHA}" -ge 24 ] || erro "Não consegui gerar a senha do Transmission."

mkdir -p "$DADOS/transmission" "$DADOS/torrents"
(umask 077 && settings >"$DADOS/transmission/settings.json")

_tmp="$(mktemp)"
trap 'rm -f "$_tmp"' EXIT
sed -e "s|@DATA@|$DADOS|g" -e "s|@USUARIO@|$USUARIO|g" "scripts/unix/servico/$TORRENT_SERVICO.openrc" >"$_tmp"
como_root install -m 755 "$_tmp" "$ARQUIVO_SERVICO"
como_root rc-update add "$TORRENT_SERVICO" default
como_root rc-service "$TORRENT_SERVICO" restart

# .env: troca as linhas antigas e acrescenta as três (por arquivo, a senha não vira argumento de comando)
{
  grep -v '^TRANSMISSION_\(URL\|USER\|PASSWORD\)=' .env || true
  cat <<FIM
TRANSMISSION_URL=$TORRENT_URL
TRANSMISSION_USER=$TORRENT_USUARIO
TRANSMISSION_PASSWORD=$SENHA
FIM
} >"$_tmp"
cat "$_tmp" >.env

echo
echo "Transmission pronto (RPC em 127.0.0.1:9091, serviço $TORRENT_SERVICO). A senha está só no .env e no settings.json."
echo "Confira: rc-service $TORRENT_SERVICO status. Para o Friend Cine passar a usar o torrent: scripts/friend-cine.sh restart"
