# shellcheck shell=sh
# Funções de configurar.sh e implantar.sh (carregado com "." na raiz do repositório). POSIX sh puro.
# shellcheck source=../../../scripts/unix/comum.sh
. scripts/unix/comum.sh

PECA=apps/media
SERVICO_MIDIA=friend-cine-media

# Lê uma chave de .env.implantar (o mesmo arquivo, fora do git, do scripts/implantar.sh)
destino_valor() { [ -f .env.implantar ] && sed -n "s/^$1=//p" .env.implantar | tail -n 1 | tr -d '\r' || true; }

# Confere o caminho do projeto no servidor com as mesmas regras do scripts/implantar.sh
destino_dir() {
  case "$1" in /*) ;; *) erro "O caminho no servidor precisa ser absoluto: $1" ;; esac
  case "$1" in *[!A-Za-z0-9/._-]*) erro "O caminho no servidor só pode ter letras, números, / . _ e -: $1" ;; esac
}

# Define FCINE_SSH e FCINE_DIR
destino() {
  [ -f .env.implantar ] || erro "Crie .env.implantar com FCINE_SSH=usuario@servidor e FCINE_DIR=/caminho/do/projeto (o mesmo do scripts/implantar.sh)."
  FCINE_SSH="$(destino_valor FCINE_SSH)"
  FCINE_DIR="$(destino_valor FCINE_DIR)"
  [ -n "$FCINE_SSH" ] && [ -n "$FCINE_DIR" ] || erro ".env.implantar precisa de FCINE_SSH e FCINE_DIR."
  destino_dir "$FCINE_DIR"
}
