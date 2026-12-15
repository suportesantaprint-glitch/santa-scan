@echo off
setlocal
if exist "%~dp0InstalarServidor.ps1" goto iniciar
echo Pacote incompleto. Clique em Extrair tudo no ZIP antes de executar o assistente.
pause
exit /b 1
:iniciar
"%SystemRoot%\System32\WindowsPowerShell\v1.0\powershell.exe" -NoLogo -NoProfile -ExecutionPolicy Bypass -File "%~dp0InstalarServidor.ps1" %*
set "SANTA_SCAN_INSTALL_EXIT=%ERRORLEVEL%"
if not "%SANTA_SCAN_INSTALL_EXIT%"=="0" pause
exit /b %SANTA_SCAN_INSTALL_EXIT%
