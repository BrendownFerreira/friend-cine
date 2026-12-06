# Funções usadas por instalar.ps1 e iniciar.ps1
$ErrorActionPreference = 'Stop'
try { [Console]::OutputEncoding = [System.Text.Encoding]::UTF8 } catch {}

$Raiz = Split-Path -Parent (Split-Path -Parent $PSScriptRoot)
Set-Location -LiteralPath $Raiz

function Test-Comando([string]$Nome) {
  [bool](Get-Command $Nome -ErrorAction SilentlyContinue)
}

# Relê o PATH do registro: o que o winget acabou de instalar aparece sem reabrir a janela
function Update-Path {
  $partes = @(
    [Environment]::GetEnvironmentVariable('Path', 'Machine')
    [Environment]::GetEnvironmentVariable('Path', 'User')
    $env:Path
  ) -join ';'
  $env:Path = (($partes -split ';' | Where-Object { $_ } | Select-Object -Unique) -join ';')
}

function Get-VersaoNode {
  if (-not (Test-Comando node)) { return $null }
  [version]((& node --version).TrimStart('v') -replace '-.*$', '')
}

function Test-Node {
  $v = Get-VersaoNode
  ($null -ne $v) -and ($v.Major -ge 24) -and (Test-Comando npm)
}

function Test-FFmpeg {
  (Test-Comando ffmpeg) -and (Test-Comando ffprobe)
}

function Invoke-Passo([string]$Descricao, [string]$Programa, [string[]]$Argumentos, [switch]$DryRun) {
  Write-Host ''
  Write-Host "=== $Descricao ===" -ForegroundColor Cyan
  if ($DryRun) {
    Write-Host "[simulação] $Programa $($Argumentos -join ' ')"
    return
  }
  & $Programa @Argumentos
  if ($LASTEXITCODE -ne 0) { throw "Falhou: $Descricao (código $LASTEXITCODE)." }
}
