# Inicia o Friend Cine no Windows. Ctrl+C encerra.
param([switch]$DryRun)

. (Join-Path $PSScriptRoot 'comum.ps1')

# Algum arquivo de código mais novo que $Desde? Pula o que a montagem gera e as dependências.
function Test-CodigoNovo([string[]]$Pastas, [datetime]$Desde) {
  foreach ($pasta in $Pastas) {
    foreach ($item in Get-ChildItem -LiteralPath $pasta -Force -ErrorAction SilentlyContinue) {
      if ($item.PSIsContainer) {
        if (@('node_modules', 'dist', 'build', '.svelte-kit', 'generated') -notcontains $item.Name -and (Test-CodigoNovo @($item.FullName) $Desde)) { return $true }
      }
      elseif ($item.LastWriteTime -gt $Desde) { return $true }
    }
  }
  return $false
}

try {
  Update-Path
  if (-not (Test-Node)) { throw 'Node.js 24 ou mais novo não encontrado. Rode scripts\windows\instalar.bat primeiro.' }
  if (-not (Test-FFmpeg)) { Write-Warning 'FFmpeg não encontrado: a conversão de vídeos não vai funcionar. Rode scripts\windows\instalar.bat.' }
  if (-not (Test-Path -LiteralPath 'node_modules')) {
    if ($DryRun) { Write-Host '[simulação] dependências ausentes: o início real pediria scripts\windows\instalar.bat' }
    else { throw 'Dependências não instaladas. Rode scripts\windows\instalar.bat primeiro.' }
  }

  $saidas = 'packages\shared\dist\index.js', 'apps\web\build\index.html', 'apps\api\dist\index.js'
  # Atualização do app (git pull): se o package-lock.json é mais novo que o selo da última montagem (ou não há selo),
  # reinstala e remonta uma vez. O selo é do início/instalador, não do dist: o tsc não reescreve o que não mudou.
  # Código mais novo que o selo (atualização sem dependência nova) só remonta.
  $selo = 'node_modules\.fcine-montado'
  $atualizar = (Test-Path -LiteralPath 'node_modules') -and (Test-Path -LiteralPath 'apps\api\dist\index.js') -and (Test-Path -LiteralPath 'package-lock.json') -and
    (-not (Test-Path -LiteralPath $selo) -or ((Get-Item -LiteralPath 'package-lock.json').LastWriteTime -gt (Get-Item -LiteralPath $selo).LastWriteTime))
  $montou = $false
  if ($atualizar) {
    # com o Friend Cine aberto o Windows trava arquivos de node_modules e o npm ci para no meio
    try { Invoke-Passo 'Atualizando dependências (feche o Friend Cine se ele estiver aberto)' npm @('ci') -DryRun:$DryRun }
    catch { throw "$($_.Exception.Message) Se o Friend Cine estava aberto, feche-o (a outra janela do iniciar.bat ou o npm start) e inicie de novo." }
    Invoke-Passo 'Montando o aplicativo (versão nova)' npm @('run', 'build') -DryRun:$DryRun
    $montou = $true
  }
  elseif ($saidas | Where-Object { -not (Test-Path -LiteralPath $_) }) {
    Invoke-Passo 'Montando o aplicativo (só na primeira vez)' npm @('run', 'build') -DryRun:$DryRun
    $montou = $true
  }
  elseif (Test-CodigoNovo @('apps', 'packages') (Get-Item -LiteralPath $selo).LastWriteTime) {
    Invoke-Passo 'Montando o aplicativo (código novo)' npm @('run', 'build') -DryRun:$DryRun
    $montou = $true
  }
  if ($montou -and -not $DryRun -and (Test-Path -LiteralPath 'node_modules')) {
    [IO.File]::WriteAllText((Join-Path (Resolve-Path -LiteralPath 'node_modules').Path '.fcine-montado'), '')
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
