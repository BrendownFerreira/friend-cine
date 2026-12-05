@echo off
chcp 65001 >nul
cd /d "%~dp0"
title Friend Cine - Instalacao

where node >nul 2>nul || (
  echo [ERRO] Node.js nao encontrado. Instale a versao LTS em https://nodejs.org e rode de novo.
  pause & exit /b 1
)

if not exist .env (
  copy .env.example .env >nul
  echo .env criado a partir do .env.example
)

echo.
echo === Instalando dependencias ===
call npm install || (echo [ERRO] npm install falhou. & pause & exit /b 1)

echo.
echo === Gerando o site ===
call npx astro build || (echo [ERRO] build falhou. & pause & exit /b 1)

echo.
echo === Verificando FFmpeg (necessario para converter videos) ===
call npm run check-ffmpeg
echo Se o FFmpeg faltar: winget install Gyan.FFmpeg

echo.
echo Pronto! Agora use iniciar.bat (rede local) ou compartilhar-internet.bat (amigos pela internet).
pause
