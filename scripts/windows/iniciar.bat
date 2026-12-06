@echo off
chcp 65001 >nul
rem funciona em scripts\windows e copiado para a raiz do projeto
set "PS1=%~dp0iniciar.ps1"
if not exist "%PS1%" set "PS1=%~dp0scripts\windows\iniciar.ps1"
rem janela própria: no Ctrl+C o cmd não pergunta "Deseja finalizar o arquivo em lotes?"
start "Friend Cine" powershell -NoProfile -ExecutionPolicy Bypass -File "%PS1%" %*
