param([switch]$InstallTask)
$ErrorActionPreference = 'Stop'
$projectRoot = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '../..'))
Set-Location -LiteralPath $projectRoot
$envPath = Join-Path $projectRoot '.env'
if (Test-Path -LiteralPath $envPath) { throw 'Já existe .env. Edite a configuração existente para preservar a chave e o banco.' }
$nodePath = Join-Path $env:ProgramFiles 'nodejs/node.exe'
if (-not (Test-Path -LiteralPath $nodePath)) { $nodePath = (Get-Command node -ErrorAction Stop).Source }
$major = [int]((& $nodePath --version).TrimStart('v').Split('.')[0])
if ($major -lt 22) { throw 'Instale Node.js 22 ou superior.' }
if (-not (Test-Path -LiteralPath (Join-Path $projectRoot 'build/server.js'))) { throw 'Use o pacote completo com a pasta build ou execute npm run build.' }
$dbHost = Read-Host 'Endereço PostgreSQL [127.0.0.1]'
if (-not $dbHost) { $dbHost = '127.0.0.1' }
if ($dbHost -notmatch '^[a-zA-Z0-9.-]+$') { throw 'Endereço inválido.' }
$dbPort = Read-Host 'Porta PostgreSQL [5432]'
if (-not $dbPort) { $dbPort = '5432' }
if ($dbPort -notmatch '^\d{1,5}$' -or [int]$dbPort -gt 65535) { throw 'Porta inválida.' }
$dbName = Read-Host 'Nome do banco [santa_scan]'
if (-not $dbName) { $dbName = 'santa_scan' }
$dbUser = Read-Host 'Usuário PostgreSQL [santa_scan]'
if (-not $dbUser) { $dbUser = 'santa_scan' }
$securePassword = Read-Host 'Senha PostgreSQL (entrada oculta)' -AsSecureString
$pointer = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($securePassword)
try { $dbPassword = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($pointer) }
finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($pointer) }
$publicUrl = Read-Host 'URL HTTPS do gateway Cloudflare (deixe vazio para configurar depois)'
if ($publicUrl -and $publicUrl -notmatch '^https://[a-zA-Z0-9.-]+/?$') { throw 'URL HTTPS inválida.' }
$dataDir = Join-Path $env:ProgramData 'SantaScan'
New-Item -ItemType Directory -Path $dataDir -Force | Out-Null
$random = [Security.Cryptography.RandomNumberGenerator]::Create()
$keyBytes = New-Object byte[] 48
$random.GetBytes($keyBytes); $random.Dispose()
$signingKey = [Convert]::ToBase64String($keyBytes)
$connection = 'postgresql://{0}:{1}@{2}:{3}/{4}' -f [Uri]::EscapeDataString($dbUser), [Uri]::EscapeDataString($dbPassword), $dbHost, $dbPort, [Uri]::EscapeDataString($dbName)
$dbPassword = $null
$lines = @(
    "DATABASE_URL=$connection", "SANTA_SCAN_DATA_DIR=$($dataDir.Replace('\','/'))", "SANTA_SCAN_SIGNING_KEY=$signingKey",
    'WEB_ORIGIN=https://santa-scan.vercel.app', "PUBLIC_API_URL=$($publicUrl.TrimEnd('/'))", "SANTA_SCAN_PANEL_ORIGIN=$($publicUrl.TrimEnd('/'))", 'HOST=127.0.0.1', 'PORT=3000', 'NODE_ENV=production',
    'GEMINI_API_KEY=', 'GEMINI_MODEL=gemini-2.5-flash', 'SANTA_SCAN_TIMEZONE=America/Sao_Paulo'
)
[IO.File]::WriteAllLines($envPath, $lines, (New-Object Text.UTF8Encoding $false))
$acl = New-Object Security.AccessControl.FileSecurity
$acl.SetAccessRuleProtection($true, $false)
$identity = [Security.Principal.WindowsIdentity]::GetCurrent().User
$systemSid = New-Object Security.Principal.SecurityIdentifier 'S-1-5-18'
$adminSid = New-Object Security.Principal.SecurityIdentifier 'S-1-5-32-544'
foreach ($principal in @($identity, $systemSid, $adminSid)) {
    $rule = New-Object Security.AccessControl.FileSystemAccessRule($principal, 'FullControl', 'Allow')
    $acl.AddAccessRule($rule)
}
Set-Acl -LiteralPath $envPath -AclObject $acl
$directoryAcl = New-Object Security.AccessControl.DirectorySecurity
$directoryAcl.SetAccessRuleProtection($true, $false)
foreach ($principal in @($identity, $systemSid, $adminSid)) {
    $rule = New-Object Security.AccessControl.FileSystemAccessRule($principal, 'FullControl', 'ContainerInherit,ObjectInherit', 'None', 'Allow')
    $directoryAcl.AddAccessRule($rule)
}
Set-Acl -LiteralPath $dataDir -AclObject $directoryAcl
& $nodePath build/cli/migrate.js
if ($LASTEXITCODE -ne 0) { throw 'Falha ao preparar o banco. A configuração foi preservada em .env; confira os dados.' }
if ($InstallTask) {
    $admin = New-Object Security.Principal.WindowsPrincipal([Security.Principal.WindowsIdentity]::GetCurrent())
    if (-not $admin.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) { throw 'Para instalar a tarefa automática, execute como administrador.' }
    $action = New-ScheduledTaskAction -Execute $nodePath -Argument ('"' + (Join-Path $projectRoot 'build/server.js') + '"') -WorkingDirectory $projectRoot
    $trigger = New-ScheduledTaskTrigger -AtStartup
    $principal = New-ScheduledTaskPrincipal -UserId 'SYSTEM' -LogonType ServiceAccount -RunLevel Highest
    $settings = New-ScheduledTaskSettingsSet -RestartCount 999 -RestartInterval (New-TimeSpan -Minutes 1) -ExecutionTimeLimit ([TimeSpan]::Zero) -MultipleInstances IgnoreNew
    Register-ScheduledTask -TaskName 'SantaScanServidor' -Action $action -Trigger $trigger -Principal $principal -Settings $settings -Description 'API Santa Scan PostgreSQL local' | Out-Null
    Start-ScheduledTask -TaskName 'SantaScanServidor'
}
Write-Host 'Banco preparado. Cadastre agora a empresa e o administrador pelo comando provision:company.'
