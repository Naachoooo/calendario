@echo off
rem Arranca la app y la vuelve a arrancar si se cierra. Lo usa instalar-arranque.ps1; salida en data\server.log
cd /d "%~dp0"
if not exist data mkdir data
:bucle
node server.js >> data\server.log 2>&1
timeout /t 10 /nobreak >nul
goto bucle
