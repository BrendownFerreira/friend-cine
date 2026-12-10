#!/bin/sh
# Implanta o servidor de mídia num servidor Linux por SSH, a partir da máquina de desenvolvimento (Linux, macOS ou Git Bash).
# Compila aqui (GOOS=linux, CGO_ENABLED=0), envia o binário e o .env da peça e instala ou atualiza o serviço OpenRC
# friend-cine-media (log em /var/log/friend-cine-media.log). Pode rodar quantas vezes quiser: só troca o que mudou.
#
# Uso: apps/media/scripts/implantar.sh [--dry-run] [--so-compilar]
#   --dry-run      só mostra o que faria (nada é compilado, enviado nem alterado)
#   --so-compilar  compila e para, sem ssh (a pasta de saída vem de MEDIA_SAIDA, padrão apps/media/dist)
# Variável: MEDIA_ARQ = arquitetura do servidor (amd64, padrão, ou arm64).
#
# O serviço roda como MEDIA_USER (.env da peça; de fábrica friend-cine-media quando o SSH entra como root), nunca como root:
# o roteiro cria o usuário e acerta as permissões (preparar.sh).
#
# Pré-requisitos: apps/media/scripts/configurar.sh já rodou (gera apps/media/.env.producao) e o destino está em
# .env.implantar (FCINE_SSH e FCINE_DIR, o mesmo do scripts/implantar.sh). O SSH entra por chave. Nenhum valor do .env é impresso.
set -eu

cd "$(dirname "$0")/../../.."
# shellcheck source=comum.sh
. apps/media/scripts/comum.sh

SIMULAR=0
SO_COMPILAR=0
for arg in "$@"; do
  case "$arg" in
    --dry-run) SIMULAR=1 ;;
    --so-compilar) SO_COMPILAR=1 ;;
    *) erro "Opção desconhecida: $arg (use --dry-run ou --so-compilar)" ;;
  esac
done

ARQ_GO="${MEDIA_ARQ:-amd64}"
case "$ARQ_GO" in amd64 | arm64) ;; *) erro "MEDIA_ARQ=$ARQ_GO não é suportado (use amd64 ou arm64)." ;; esac
SAIDA="${MEDIA_SAIDA:-$(pwd -P)/$PECA/dist}"
case "$SAIDA" in /* | [A-Za-z]:/*) ;; *) erro "MEDIA_SAIDA precisa ser um caminho absoluto." ;; esac
BINARIO="$SAIDA/friend-cine-media"
ENV_LOCAL="$PECA/.env.producao"

echo "=== Compilando para linux/$ARQ_GO ==="
if [ "$SIMULAR" = 0 ]; then
  tem go || erro "Go não encontrado no PATH (precisa do Go 1.27, ver apps/media/README.md)."
  mkdir -p "$SAIDA"
fi
_versao="$(git describe --always --dirty 2>/dev/null || echo dev)"
(cd "$PECA" && rodar env GOOS=linux GOARCH="$ARQ_GO" CGO_ENABLED=0 go build -trimpath \
  -ldflags "-s -w -X main.versao=$_versao" -o "$BINARIO" ./cmd/friend-cine-media)
if [ "$SIMULAR" = 0 ]; then
  # 7f 45 4c 46 = "\x7fELF": pega o engano de compilar para o sistema errado
  [ "$(od -An -tx1 -N4 "$BINARIO" | tr -d '\n')" = " 7f 45 4c 46" ] || erro "O binário gerado não é um executável Linux (ELF)."
  echo "Binário: $BINARIO ($_versao)"
fi
[ "$SO_COMPILAR" = 0 ] || exit 0

destino
DEST="$FCINE_DIR/$PECA"
[ -f "$ENV_LOCAL" ] || [ "$SIMULAR" = 1 ] || erro "Não achei $ENV_LOCAL. Rode apps/media/scripts/configurar.sh primeiro."
case "$(sed -n 's/^MEDIA_LISTEN=//p' "$ENV_LOCAL" 2>/dev/null | tail -n 1)" in
  '' | 127.0.0.1:*) ;;
  *) aviso "MEDIA_LISTEN em $ENV_LOCAL não é 127.0.0.1: a peça ficaria exposta fora da máquina, sem a API na frente." ;;
esac

# Usuário do serviço: MEDIA_USER do .env da peça; sem ela, friend-cine-media quando o SSH entra como root, senão quem entrou
USUARIO="$(sed -n 's/^MEDIA_USER=//p' "$ENV_LOCAL" 2>/dev/null | tail -n 1 | tr -d '\r')"
if [ -z "$USUARIO" ]; then
  if [ "$SIMULAR" = 1 ]; then
    USUARIO=friend-cine-media
  else
    USUARIO="$(ssh -o BatchMode=yes "$FCINE_SSH" id -un | tr -d '\r')"
    if [ "$USUARIO" = root ]; then USUARIO=friend-cine-media; fi
  fi
fi
case "$USUARIO" in '' | root | [!a-z]* | *[!a-z0-9_-]*) erro "Usuário do serviço inválido: '$USUARIO' (letras minúsculas, números, _ e -, começando por letra; root não vale)." ;; esac
MODELO="$(mktemp)"
trap 'rm -f "$MODELO"' EXIT
# tr tira o CR de um checkout com CRLF: "#!/sbin/openrc-run\r" não executaria no servidor
tr -d '\r' <"$PECA/scripts/servico/$SERVICO_MIDIA.openrc" | sed -e "s|@DIR@|$FCINE_DIR|g" -e "s|@USUARIO@|$USUARIO|g" >"$MODELO"

echo "=== Enviando para $FCINE_SSH:$DEST ==="
# O .env novo nasce com 600 antes de receber o conteúdo: o segredo nunca fica legível por outros
rodar ssh -o BatchMode=yes "$FCINE_SSH" "mkdir -p '$DEST/dist' && umask 077 && : > '$DEST/.env.novo'"
rodar scp -q -o BatchMode=yes "$BINARIO" "$FCINE_SSH:$DEST/dist/$SERVICO_MIDIA.novo"
rodar scp -q -o BatchMode=yes "$ENV_LOCAL" "$FCINE_SSH:$DEST/.env.novo"
rodar scp -q -o BatchMode=yes "$MODELO" "$FCINE_SSH:$DEST/$SERVICO_MIDIA.openrc.novo"

# Roda no servidor (sh -s); o que for do servidor fica sem expandir aqui
script_remoto() {
  printf "DEST='%s'\nSERVICO='%s'\nUSUARIO='%s'\nPREPARAR_SO_FUNCAO=1\n" "$DEST" "$SERVICO_MIDIA" "$USUARIO"
  tr -d '\r' <"$PECA/scripts/preparar.sh"
  cat <<'FIM'
cd "$DEST"
if [ "$(id -u)" = 0 ]; then R=''; elif command -v doas >/dev/null 2>&1; then R=doas; elif command -v sudo >/dev/null 2>&1; then R='sudo -n'; else echo 'Preciso de root, doas ou sudo.' >&2; exit 1; fi
# .env: só troca se mudou (CRLF do Windows quebraria a leitura), com cópia do anterior
(umask 077; tr -d '\r' < .env.novo > .env.tmp) && rm -f .env.novo && chmod 600 .env.tmp
if [ -f .env ] && cmp -s .env.tmp .env; then
  rm -f .env.tmp; echo '.env: igual, mantido'
else
  if [ -f .env ]; then cp -p .env ".env.bak-$(date +%Y%m%d-%H%M%S)"; fi
  mv .env.tmp .env; echo '.env: atualizado'
fi
chmod 755 "dist/$SERVICO.novo" && mv "dist/$SERVICO.novo" "dist/$SERVICO"
# usuário do serviço antes do arquivo de serviço: cria, acerta .env e log e prova que ele lê a mídia (preparar.sh, colado acima)
preparar_midia "$DEST" "$USUARIO"
if cmp -s "$SERVICO.openrc.novo" "/etc/init.d/$SERVICO"; then echo 'serviço: igual, mantido'; else $R install -m 755 "$SERVICO.openrc.novo" "/etc/init.d/$SERVICO"; echo 'serviço: instalado ou atualizado'; fi
rm -f "$SERVICO.openrc.novo"
$R rc-update add "$SERVICO" default >/dev/null 2>&1 || true
$R rc-service "$SERVICO" restart
# O controle responde 401 sem o token: prova que o processo subiu e escuta, sem usar o segredo
ctl="$(sed -n 's/^MEDIA_CONTROL_LISTEN=//p' .env | tail -n 1)"; ctl="${ctl:-127.0.0.1:4101}"
codigo=''
for _ in 1 2 3 4 5 6; do
  sleep 1
  if command -v curl >/dev/null 2>&1; then codigo="$(curl -s -o /dev/null -w '%{http_code}' "http://$ctl/controle/saude" || true)"
  else codigo="$(wget -q -S -O /dev/null "http://$ctl/controle/saude" 2>&1 | sed -n 's/.*HTTP\/[0-9.]* \([0-9]*\).*/\1/p' | tail -n 1)"; fi
  [ "$codigo" = 401 ] && break
done
if [ "$codigo" = 401 ]; then echo "controle em $ctl: responde (401 sem token, como esperado)"
else echo "O controle em $ctl não respondeu como esperado (código: ${codigo:-nenhum}). Fim do log:" >&2; tail -n 8 "/var/log/$SERVICO.log" >&2 || true; exit 1; fi
FIM
}

echo "=== Instalando no servidor ==="
if [ "$SIMULAR" = 1 ]; then
  echo "[simulação] ssh $FCINE_SSH sh -s, com este roteiro:"
  script_remoto | sed 's/^/    /'
else
  script_remoto | ssh -o BatchMode=yes "$FCINE_SSH" sh -s
fi
echo "Pronto. Log: tail -f /var/log/$SERVICO_MIDIA.log (no servidor)."
