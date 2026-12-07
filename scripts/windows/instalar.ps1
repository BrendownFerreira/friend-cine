# Instala o Friend Cine no Windows. Pode ser rodado de novo sem problema.
param([switch]$DryRun)

. (Join-Path $PSScriptRoot 'comum.ps1')

try {
  Write-Host 'Friend Cine — instalação' -ForegroundColor Green
  if ($DryRun) { Write-Host 'Modo simulação: nada será instalado nem alterado.' -ForegroundColor Yellow }
  Update-Path

  $faltam = @()
  if (Test-Node) { Write-Host "Node.js $(Get-VersaoNode): ok" }
  else {
    $atual = Get-VersaoNode
    if ($atual) { Write-Host "Node.js $atual é antigo (preciso da versão 24 ou mais nova)." }
    else { Write-Host 'Node.js: não encontrado.' }
    $faltam += 'OpenJS.NodeJS.LTS'
  }
  if (Test-FFmpeg) { Write-Host 'FFmpeg: ok' }
  else {
    Write-Host 'FFmpeg: não encontrado.'
    $faltam += 'Gyan.FFmpeg'
  }

  if ($faltam.Count -gt 0) {
    if (-not (Test-Comando winget)) {
      throw 'O winget não foi encontrado. Instale o "Instalador de Aplicativo" pela Microsoft Store e rode este instalador de novo.'
    }
    Write-Host ''
    Write-Host "Vou instalar com o winget: $($faltam -join ', ')"
    Write-Host 'Ao confirmar, você aceita os termos desses pacotes e do winget. O Windows pode pedir permissão de administrador.'
    if (-not $DryRun) {
      $resposta = Read-Host 'Instalar agora? [s/N]'
      if ($resposta -notmatch '^\s*s(im)?\s*$') { throw 'Instalação cancelada. Nada foi instalado.' }
    }
    foreach ($pacote in $faltam) {
      # sem checar o código de saída: o winget devolve erro quando o pacote já está em dia; quem decide é a checagem abaixo
      $argumentos = @('install', '--id', $pacote, '--exact', '--source', 'winget', '--accept-source-agreements', '--accept-package-agreements')
      Write-Host ''
      if ($DryRun) { Write-Host "[simulação] winget $($argumentos -join ' ')" }
      else { & winget @argumentos }
    }
    if (-not $DryRun) {
      Update-Path
      if (-not (Test-Node)) { throw 'O Node.js 24+ ainda não aparece. Feche esta janela e rode o instalador de novo. Se continuar, remova versões antigas do Node (ou do nvm) e instale a LTS de https://nodejs.org.' }
      if (-not (Test-FFmpeg)) { throw 'O FFmpeg ainda não aparece. Feche esta janela e rode o instalador de novo.' }
    }
  }

  Write-Host ''
  if (Test-Path -LiteralPath '.env') { Write-Host '.env já existe: mantido.' }
  elseif ($DryRun) { Write-Host '[simulação] copiar .env.example para .env' }
  else {
    Copy-Item -LiteralPath '.env.example' -Destination '.env'
    Write-Host '.env criado a partir do .env.example.'
  }

  Invoke-Passo 'Instalando dependências (feche o Friend Cine se ele estiver aberto)' npm @('ci') -DryRun:$DryRun
  Invoke-Passo 'Montando o aplicativo' npm @('run', 'build:quieto') -DryRun:$DryRun
  if (-not $DryRun) { [IO.File]::WriteAllText((Join-Path (Resolve-Path -LiteralPath 'node_modules').Path '.fcine-montado'), '') }

  Write-Host ''
  Write-Host '=== FFmpeg ===' -ForegroundColor Cyan
  if (Test-FFmpeg) {
    Write-Host (& ffmpeg -hide_banner -version | Select-Object -First 1)
    $codificadores = (& ffmpeg -hide_banner -encoders) -join "`n"
    $hardware = @('h264_nvenc', 'h264_qsv', 'h264_amf') | Where-Object { $codificadores -match "\b$_\b" }
    if ($hardware) {
      Write-Host "Codificadores de hardware incluídos: $($hardware -join ', ')"
      Write-Host 'O servidor testa qual deles funciona na sua placa; sem nenhum, usa o processador.'
    }
    else {
      Write-Warning 'Este FFmpeg não tem codificador de hardware: a conversão vai usar o processador (lenta). Para obter um completo: winget install Gyan.FFmpeg'
    }
    if ($codificadores -notmatch '\blibx264\b') {
      Write-Warning 'Este FFmpeg não tem libx264. Instale o completo: winget install Gyan.FFmpeg'
    }
  }
  else { Write-Host '[simulação] ffmpeg -hide_banner -encoders (depois de instalado)' }

  Write-Host ''
  if ($DryRun) { Write-Host 'Simulação concluída.' -ForegroundColor Green }
  else { Write-Host 'Pronto! Agora use o scripts\windows\iniciar.bat.' -ForegroundColor Green }
}
catch {
  Write-Host ''
  Write-Host "[ERRO] $($_.Exception.Message)" -ForegroundColor Red
  exit 1
}
