param([switch]$CheckOnly)
$ErrorActionPreference = 'Stop'

try {
    # The launcher is distributed both at the package root and under deploy/windows.
    $localRoot = [IO.Path]::GetFullPath($PSScriptRoot)
    $parentRoot = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '../..'))
    $projectRoot = $null
    foreach ($candidate in @($localRoot, $parentRoot)) {
        if (Test-Path -LiteralPath (Join-Path $candidate 'build/server.js') -PathType Leaf) {
            $projectRoot = $candidate
            break
        }
    }
    if (-not $projectRoot) {
        throw 'Pacote incompleto. Feche o ZIP, clique em Extrair tudo e execute InstalarServidor.cmd dentro da pasta extraida.'
    }
    $required = @(
        'package.json', 'package-lock.json', 'dist/index.html', 'build/server.js',
        'build/schema.sql', 'build/cli/schema.sql', 'build/cli/migrate.js', 'build/cli/provision-company.js',
        'build/panel.css', 'build/panel.js', 'build/panel-logo.png',
        'deploy/windows/ConfigurarServidor.ps1'
    )
    foreach ($relative in $required) {
        if (-not (Test-Path -LiteralPath (Join-Path $projectRoot $relative) -PathType Leaf)) {
            throw ('Pacote incompleto: falta ' + $relative + '. Use Extrair tudo e preserve as subpastas do ZIP.')
        }
    }
    Set-Location -LiteralPath $projectRoot
    $nodeCommand = Get-Command node.exe -ErrorAction SilentlyContinue
    $npmCommand = Get-Command npm.cmd -ErrorAction SilentlyContinue
    if (-not $nodeCommand -or -not $npmCommand) {
        throw 'Instale Node.js 22.12 ou superior neste servidor e abra o assistente novamente.'
    }
    $nodeVersion = (& $nodeCommand.Source --version).Trim()
    if ($LASTEXITCODE -ne 0 -or [version]($nodeVersion.TrimStart('v')) -lt [version]'22.12.0') {
        throw 'O servidor precisa de Node.js 22.12 ou superior.'
    }
    Write-Host ('Pasta do servidor: ' + $projectRoot)
    Write-Host ('Node.js: ' + $nodeVersion)
    Write-Host 'Pacote verificado.'
    if ($CheckOnly) {
        Write-Host 'Conferencia concluida. Banco, senhas, tarefas e configuracoes nao foram alterados.'
        exit 0
    }
    $principal = New-Object Security.Principal.WindowsPrincipal([Security.Principal.WindowsIdentity]::GetCurrent())
    if (-not $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
        throw 'Clique com o botao direito em InstalarServidor.cmd e escolha Executar como administrador.'
    }
    if (Test-Path -LiteralPath (Join-Path $projectRoot '.env')) {
        throw 'Ja existe .env. A configuracao foi preservada. Para atualizar, siga o guia da Ricoh ou da Konica no pacote antes de executar npm ci --omit=dev e npm run db:migrate.'
    }
    Write-Host 'Instalando dependencias de producao...'
    & $npmCommand.Source ci --omit=dev --no-audit --no-fund
    if ($LASTEXITCODE -ne 0) { throw 'Nao foi possivel instalar as dependencias. Confira a conexao e a mensagem do npm.' }
    & (Join-Path $projectRoot 'deploy/windows/ConfigurarServidor.ps1') -InstallTask
    Write-Host 'Cadastro inicial da Santa Print. A senha sera solicitada com entrada oculta.'
    & $nodeCommand.Source (Join-Path $projectRoot 'build/cli/provision-company.js') --cnpj 18798287000102 --company 'Santa Print Comércio e Serviços Ltda' --username admin --name 'Administrador'
    if ($LASTEXITCODE -ne 0) { throw 'Nao foi possivel concluir o cadastro inicial. A configuracao do servidor foi preservada.' }
    Write-Host 'Servidor preparado. Configure o tunel e publique o gateway antes de usar as multifuncionais.'
    Write-Host 'Consulte LEIA-ME-RICOH.txt ou LEIA-ME-KONICA.md conforme o pacote. Os guias tambem ficam em embedded.'
    Read-Host 'Pressione Enter para fechar' | Out-Null
    exit 0
} catch {
    Write-Host ''
    Write-Host ('Instalacao interrompida: ' + $_.Exception.Message) -ForegroundColor Red
    exit 1
}
