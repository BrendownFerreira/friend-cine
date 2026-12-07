#!/usr/bin/env bash
# Instala o Friend Cine no Linux e no macOS. Pode ser rodado de novo sem problema.
# Uso: ./instalar.sh [--dry-run]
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

rodar() {
  if [ "$SIMULAR" = 1 ]; then
    echo "[simulação] $*"
  else
    "$@"
  fi
}

confirmar() {
  if [ "$SIMULAR" = 1 ]; then return 0; fi
  local resposta=''
  read -r -p "$1 [s/N] " resposta || true
  [[ "$resposta" =~ ^[sS]([iI][mM])?$ ]]
}

como_root() {
  if [ "$(id -u)" = 0 ]; then
    rodar "$@"
  else
    rodar sudo "$@"
  fi
}

gerenciador() {
  local g
  for g in apt-get dnf pacman; do
    if tem "$g"; then
      echo "$g"
      return
    fi
  done
}

instalar_pacotes() {
  case "$(gerenciador)" in
    apt-get)
      como_root apt-get update
      como_root apt-get install -y "$@"
      ;;
    dnf) como_root dnf install -y "$@" ;;
    # -Syu: instalar sobre base desatualizada quebra o Arch
    pacman) como_root pacman -Syu --needed --noconfirm "$@" ;;
    *) erro "Não achei apt, dnf nem pacman. Instale manualmente: $*" ;;
  esac
}

# Pacote oficial de nodejs.org na pasta do usuário: serve em qualquer distro, sem root
instalar_node_linux() {
  local arq base temp linha arquivo
  case "$(uname -m)" in
    x86_64) arq=x64 ;;
    aarch64 | arm64) arq=arm64 ;;
    *) erro "Arquitetura $(uname -m) sem Node oficial. Instale o Node 24+ manualmente: https://nodejs.org" ;;
  esac
  base=https://nodejs.org/dist/latest-v24.x
  if [ "$SIMULAR" = 1 ]; then
    echo "[simulação] baixar $base/node-v24.*-linux-$arq.tar.gz, conferir o SHA-256 e extrair em $NODE_LOCAL"
    return
  fi
  if ! tem curl || ! tem tar; then instalar_pacotes curl tar; fi
  temp="$(mktemp -d)"
  curl -fsSL "$base/SHASUMS256.txt" -o "$temp/SHASUMS256.txt"
  linha="$(grep -E " node-v24\.[0-9.]+-linux-$arq\.tar\.gz$" "$temp/SHASUMS256.txt")" || erro "Pacote do Node para linux-$arq não encontrado em $base"
  arquivo="${linha##* }"
  curl -fL --progress-bar "$base/$arquivo" -o "$temp/$arquivo"
  (cd "$temp" && echo "$linha" | sha256sum -c -) || erro "O download do Node veio corrompido. Rode de novo."
  mkdir -p "$NODE_LOCAL.novo"
  tar -xzf "$temp/$arquivo" -C "$NODE_LOCAL.novo" --strip-components=1
  rm -rf "$NODE_LOCAL"
  mv "$NODE_LOCAL.novo" "$NODE_LOCAL"
  rm -rf "$temp"
}

instalar_homebrew() {
  local url=https://raw.githubusercontent.com/Homebrew/install/HEAD/install.sh
  echo "O Homebrew (gerenciador de pacotes do macOS) não está instalado."
  confirmar "Baixar e rodar o instalador oficial ($url)?" || erro "Instale o Homebrew em https://brew.sh e rode de novo."
  if [ "$SIMULAR" = 1 ]; then
    echo "[simulação] /bin/bash -c \"\$(curl -fsSL $url)\""
    return
  fi
  local script
  script="$(curl -fsSL "$url")" || erro "Não consegui baixar o instalador do Homebrew."
  /bin/bash -c "$script"
  carregar_path
  tem brew || erro "O Homebrew não apareceu. Abra um terminal novo e rode de novo."
}

ajuda_ffmpeg() {
  case "$SISTEMA:$(gerenciador)" in
    Darwin:*) echo "  brew reinstall ffmpeg" ;;
    *:dnf)
      echo "  O Fedora traz um FFmpeg reduzido. Ative o RPM Fusion e troque pelo completo:"
      echo "  sudo dnf install https://mirrors.rpmfusion.org/free/fedora/rpmfusion-free-release-\$(rpm -E %fedora).noarch.rpm"
      echo "  sudo dnf swap ffmpeg-free ffmpeg --allowerasing"
      ;;
    *)
      echo "  Baixe um build completo (com NVENC, QSV e VAAPI) em https://github.com/BtbN/FFmpeg-Builds/releases"
      echo "  e coloque ffmpeg e ffprobe numa pasta que venha antes no PATH, como /usr/local/bin."
      echo "  Placa NVIDIA precisa do driver proprietário; Intel e AMD precisam do driver VA-API."
      ;;
  esac
}

relatar_ffmpeg() {
  echo
  echo "=== FFmpeg ==="
  if ! ffmpeg_ok; then
    echo "[simulação] ffmpeg -hide_banner -encoders (depois de instalado)"
    return
  fi
  local codificadores nome achados=''
  codificadores="$(ffmpeg -hide_banner -encoders 2>/dev/null)"
  ffmpeg -hide_banner -version | sed -n 1p
  for nome in h264_nvenc h264_qsv h264_amf h264_videotoolbox h264_vaapi; do
    if grep -qw "$nome" <<<"$codificadores"; then achados="$achados $nome"; fi
  done
  if [ -n "$achados" ]; then
    echo "Codificadores de hardware incluídos:$achados"
    echo "O servidor testa qual deles funciona na sua placa; sem nenhum, usa o processador."
  else
    aviso "Este FFmpeg não tem codificador de hardware: a conversão vai usar o processador (lenta)."
    ajuda_ffmpeg
  fi
  if ! grep -qw libx264 <<<"$codificadores"; then
    aviso "Este FFmpeg não tem libx264, necessário para converter pelo processador."
    ajuda_ffmpeg
  fi
}

exigir_sistema
echo "Friend Cine — instalação"
if [ "$SIMULAR" = 1 ]; then echo "Modo simulação: nada será instalado nem alterado."; fi
carregar_path

falta_node=0
falta_ffmpeg=0
if node_ok; then
  echo "Node.js $(versao_node): ok"
else
  echo "Node.js 24 ou mais novo: não encontrado (atual: $(node --version 2>/dev/null || echo nenhum))"
  falta_node=1
fi
if ffmpeg_ok; then
  echo "FFmpeg: ok"
else
  echo "FFmpeg: não encontrado"
  falta_ffmpeg=1
fi

if [ "$falta_node$falta_ffmpeg" != 00 ]; then
  echo
  if [ "$SISTEMA" = Darwin ]; then
    if ! tem brew; then instalar_homebrew; fi
    pacotes=()
    if [ "$falta_node" = 1 ]; then pacotes+=(node@24); fi
    if [ "$falta_ffmpeg" = 1 ]; then pacotes+=(ffmpeg); fi
    confirmar "Instalar com o Homebrew: ${pacotes[*]}?" || erro "Instalação cancelada."
    rodar brew install "${pacotes[@]}"
  else
    if [ "$falta_node" = 1 ]; then
      confirmar "Instalar o Node.js 24 oficial (nodejs.org) em $NODE_LOCAL?" || erro "Instalação cancelada."
      instalar_node_linux
    fi
    if [ "$falta_ffmpeg" = 1 ]; then
      g="$(gerenciador)"
      [ -n "$g" ] || erro "Não achei apt, dnf nem pacman. Instale o FFmpeg manualmente e rode de novo."
      confirmar "Instalar o FFmpeg com o $g (pede a senha de administrador)?" || erro "Instalação cancelada."
      pacote=ffmpeg
      # Fedora sem RPM Fusion só oferece o ffmpeg-free
      if [ "$g" = dnf ] && ! dnf list ffmpeg >/dev/null 2>&1; then pacote=ffmpeg-free; fi
      instalar_pacotes "$pacote"
    fi
  fi
  if [ "$SIMULAR" = 0 ]; then
    carregar_path
    node_ok || erro "O Node.js 24+ ainda não aparece. Abra um terminal novo e rode de novo."
    ffmpeg_ok || erro "O FFmpeg ainda não aparece. Abra um terminal novo e rode de novo."
  fi
fi

echo
if [ -f .env ]; then
  echo ".env já existe: mantido."
else
  rodar cp .env.example .env
  if [ "$SIMULAR" = 0 ]; then echo ".env criado a partir do .env.example."; fi
fi

echo
echo "=== Instalando dependências (feche o Friend Cine se ele estiver aberto) ==="
rodar npm ci
echo
echo "=== Montando o aplicativo ==="
rodar npm run build:quieto
if [ "$SIMULAR" = 0 ]; then touch node_modules/.fcine-montado; fi

relatar_ffmpeg

echo
if [ "$SIMULAR" = 1 ]; then
  echo "Simulação concluída."
else
  echo "Pronto! Agora use ./iniciar.sh"
fi
