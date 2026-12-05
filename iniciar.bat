@echo off
chcp 65001 >nul
cd /d "%~dp0"
title Friend Cine - Servidor

if not exist node_modules (
  echo Primeira vez? Rodando instalar.bat...
  call instalar.bat || exit /b 1
)
rem Sempre regera o site (leva segundos) para nunca rodar uma versao velha do frontend
echo Gerando o site...
call npx astro build >nul || (call npx astro build & pause & exit /b 1)

set NODE_ENV=production
echo.
echo Mande para os amigos o endereco "Na rede local" que aparece abaixo.
echo (Se o Windows perguntar sobre o Firewall, clique em Permitir.)
echo Feche esta janela para desligar o servidor.
echo.
node server/index.js
pause
