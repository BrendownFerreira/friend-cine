# Inicia o Friend Cine no Windows. Ctrl+C encerra.
param([switch]$DryRun)

. (Join-Path $PSScriptRoot 'comum.ps1')

try {
  Update-Path
  if (-not (Test-Node)) { throw 'Node.js 24 ou mais novo não encontrado. Rode o instalar.bat primeiro.' }
  if (-not (Test-FFmpeg)) { Write-Warning 'FFmpeg não encontrado: a conversão de vídeos não vai funcionar. Rode o instalar.bat.' }
  if (-not (Test-Path -LiteralPath 'node_modules')) {
    if ($DryRun) { Write-Host '[simulação] dependências ausentes: o início real pediria o instalar.bat' }
    else { throw 'Dependências não instaladas. Rode o instalar.bat primeiro.' }
  }

  $saidas = 'packages\shared\dist\index.js', 'apps\web\build\index.html', 'apps\api\dist\index.js'
  # atualização do app (git pull): dependências novas pedem npm install e uma montagem nova
  $mexeuNoLock = (Test-Path -LiteralPath 'apps\api\dist\index.js') -and (Test-Path -LiteralPath 'package-lock.json') -and
    ((Get-Item -LiteralPath 'package-lock.json').LastWriteTime -gt (Get-Item -LiteralPath 'apps\api\dist\index.js').LastWriteTime)
  if ($mexeuNoLock -and (Test-Path -LiteralPath 'node_modules')) {
    Invoke-Passo 'Atualizando dependências' npm @('install') -DryRun:$DryRun
    Invoke-Passo 'Montando o aplicativo (versão nova)' npm @('run', 'build') -DryRun:$DryRun
  }
  elseif ($saidas | Where-Object { -not (Test-Path -LiteralPath $_) }) {
    Invoke-Passo 'Montando o aplicativo (só na primeira vez)' npm @('run', 'build') -DryRun:$DryRun
  }

  $porta = $env:PORT
  if (-not $porta -and (Test-Path -LiteralPath '.env')) {
    $linha = Get-Content -LiteralPath '.env' | Where-Object { $_ -match '^\s*PORT\s*=\s*\d+' } | Select-Object -Last 1
    if ($linha) { $porta = [regex]::Match($linha, '\d+').Value }
  }
  if (-not $porta) { $porta = '4000' }

  Write-Host ''
  Write-Host 'Os endereços para acessar aparecem abaixo ("local" neste PC, "rede" nos outros aparelhos).'
  Write-Host "Se outro aparelho não abrir, libere a porta $porta no firewall: quando o Windows perguntar, permita o Node.js em redes privadas,"
  Write-Host 'ou rode uma vez num PowerShell como administrador:'
  Write-Host "  New-NetFirewallRule -DisplayName 'Friend Cine' -Direction Inbound -Protocol TCP -LocalPort $porta -Action Allow -Profile Private"
  Write-Host 'Para encerrar: Ctrl+C.'

  Invoke-Passo 'Iniciando o Friend Cine' npm @('start') -DryRun:$DryRun
}
catch {
  Write-Host ''
  Write-Host "[ERRO] $($_.Exception.Message)" -ForegroundColor Red
  # a janela aberta pelo iniciar.bat fecharia antes de alguém ler o erro
  if ([Environment]::UserInteractive -and -not $DryRun) { try { Read-Host 'Enter para fechar' | Out-Null } catch {} }
  exit 1
}
