@echo off
setlocal
chcp 65001 >nul
cd /d "%~dp0"
if not exist "build\server.js" cd /d "%~dp0..\.."
if not exist "build\server.js" (
  echo Extraia o pacote completo antes de executar este assistente.
  pause
  exit /b 1
)
powershell.exe -NoProfile -Command "$principal = New-Object Security.Principal.WindowsPrincipal([Security.Principal.WindowsIdentity]::GetCurrent()); if (-not $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) { exit 1 }"
if errorlevel 1 (
  echo Clique com o botao direito e escolha Executar como administrador.
  pause
  exit /b 1
)
where node >nul 2>&1
if errorlevel 1 (
  echo Instale Node.js 22.12 ou superior e PostgreSQL neste servidor.
  pause
  exit /b 1
)
if exist ".env" (
  echo Ja existe uma configuracao .env. Ela foi preservada.
  echo Para atualizar, execute npm ci --omit=dev e npm run db:migrate.
  echo Consulte embedded\konica\README.md ou docs\PUBLICACAO.md.
  pause
  exit /b 1
)
echo Instalando dependencias de producao...
call npm ci --omit=dev --no-audit --no-fund
if errorlevel 1 goto falha
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "deploy\windows\ConfigurarServidor.ps1" -InstallTask
if errorlevel 1 goto falha
echo.
echo Cadastro inicial da Santa Print. A senha sera solicitada com entrada oculta.
call node build\cli\provision-company.js --cnpj 18798287000102 --company "Santa Print Comércio e Serviços Ltda" --username admin --name "Administrador"
if errorlevel 1 goto falha
echo.
echo Servidor preparado. Configure o tunel e publique o gateway antes de usar as multifuncionais.
echo Guia: embedded\konica\README.md
pause
exit /b 0
:falha
echo.
echo Instalacao interrompida. Confira a mensagem acima. Nenhuma senha padrao foi criada.
pause
exit /b 1
