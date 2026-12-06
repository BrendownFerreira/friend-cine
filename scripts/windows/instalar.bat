@echo off
chcp 65001 >nul
title Friend Cine - Instalação
rem funciona em scripts\windows e copiado para a raiz do projeto
set "PS1=%~dp0instalar.ps1"
if not exist "%PS1%" set "PS1=%~dp0scripts\windows\instalar.ps1"
powershell -NoProfile -ExecutionPolicy Bypass -File "%PS1%" %*
set "CODIGO=%ERRORLEVEL%"
pause
exit /b %CODIGO%
