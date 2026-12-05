@echo off
chcp 65001 >nul
cd /d "%~dp0"
title Friend Cine - Link para a internet

set PORTA=4000
for /f "tokens=2 delims==" %%p in ('findstr /b "PORT=" .env 2^>nul') do set PORTA=%%p

where cloudflared >nul 2>nul || (
  echo cloudflared nao encontrado. Instalando via winget...
  winget install --id Cloudflare.cloudflared -e || (
    echo [ERRO] Instale manualmente: https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/downloads/
    pause & exit /b 1
  )
  echo Instalado. Feche esta janela e abra o compartilhar-internet.bat de novo.
  pause & exit /b 0
)

rem Sobe o servidor em outra janela e espera ele responder
start "Friend Cine - Servidor" cmd /c iniciar.bat
echo Aguardando o servidor subir na porta %PORTA%...
:esperar
timeout /t 2 /nobreak >nul
curl -s -o nul http://localhost:%PORTA%/api/health || goto esperar

echo.
echo ================================================================
echo  Procure abaixo a linha com https://....trycloudflare.com
echo  Esse e o link para mandar aos amigos (muda a cada execucao).
echo  Feche esta janela para cortar o acesso pela internet.
echo ================================================================
echo.
cloudflared tunnel --url http://localhost:%PORTA%
pause
