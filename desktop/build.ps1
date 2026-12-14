param([string]$NsisPath)
$ErrorActionPreference = 'Stop'
$projectRoot = Split-Path -Parent $PSScriptRoot
$binaryDir = Join-Path $PSScriptRoot 'bin'
$releaseDir = Join-Path $projectRoot 'release'
New-Item -ItemType Directory -Path $binaryDir, $releaseDir -Force | Out-Null

# Pin and verify the portable installer compiler before extracting it.
if (-not $NsisPath) {
    $NsisPath = Join-Path $projectRoot '.tools/nsis-3.13/makensis.exe'
    if (-not (Test-Path -LiteralPath $NsisPath)) {
        $toolDir = Join-Path $projectRoot '.tools'
        New-Item -ItemType Directory -Path $toolDir -Force | Out-Null
        $zipPath = Join-Path $toolDir 'nsis-3.13.zip'
        $verified = $false
        $sources = @(
            'https://downloads.sourceforge.net/project/nsis/NSIS%203/3.13/nsis-3.13.zip',
            'https://phoenixnap.dl.sourceforge.net/project/nsis/NSIS%203/3.13/nsis-3.13.zip',
            'https://netix.dl.sourceforge.net/project/nsis/NSIS%203/3.13/nsis-3.13.zip'
        )
        foreach ($sourceUrl in $sources) {
            try {
                # SourceForge serves an HTML page to the legacy Windows PowerShell user agent.
                Invoke-WebRequest -UseBasicParsing -UserAgent 'node' -Uri $sourceUrl -OutFile $zipPath -TimeoutSec 45
                $hashAlgorithm = [Security.Cryptography.SHA256]::Create()
                try { $archiveHash = [BitConverter]::ToString($hashAlgorithm.ComputeHash([IO.File]::ReadAllBytes($zipPath))).Replace('-', '') }
                finally { $hashAlgorithm.Dispose() }
                if ($archiveHash -eq 'BA63DFFC4410EE89193E1CB5A41989991BD77C61068DA17E3156D136B7B0B3D8') { $verified = $true; break }
                Write-Warning ('Espelho NSIS retornou arquivo diferente do SHA256 esperado: ' + ([Uri]$sourceUrl).Host)
            } catch { Write-Warning ('Espelho NSIS indisponivel: ' + ([Uri]$sourceUrl).Host) }
        }
        if (-not $verified) { throw 'Nenhum espelho forneceu o NSIS com o SHA256 esperado. Compilacao interrompida.' }
        Add-Type -AssemblyName System.IO.Compression.FileSystem
        [IO.Compression.ZipFile]::ExtractToDirectory($zipPath, $toolDir)
    }
}

Add-Type -AssemblyName System.Drawing
$bitmap = New-Object Drawing.Bitmap 512, 512
$graphics = [Drawing.Graphics]::FromImage($bitmap)
$graphics.SmoothingMode = [Drawing.Drawing2D.SmoothingMode]::AntiAlias
$graphics.Clear([Drawing.Color]::FromArgb(1, 98, 147))
$pen = New-Object Drawing.Pen ([Drawing.Color]::White), 20
$graphics.DrawRectangle($pen, 151, 105, 210, 295)
$pen.Width = 14
$graphics.DrawLine($pen, 191, 165, 285, 165)
$graphics.DrawLine($pen, 191, 318, 322, 318)
$graphics.DrawLine($pen, 191, 356, 279, 356)
$beam = New-Object Drawing.Pen ([Drawing.Color]::FromArgb(125, 211, 252)), 22
$graphics.DrawLine($beam, 90, 254, 422, 254)
foreach ($size in @(192, 512)) {
    $resized = New-Object Drawing.Bitmap $bitmap, $size, $size
    $resized.Save((Join-Path $projectRoot "public/icon-$size.png"), [Drawing.Imaging.ImageFormat]::Png)
    $resized.Dispose()
}
$iconBitmap = New-Object Drawing.Bitmap $bitmap, 256, 256
$pngStream = New-Object IO.MemoryStream
$iconBitmap.Save($pngStream, [Drawing.Imaging.ImageFormat]::Png)
$pngBytes = $pngStream.ToArray()
$iconStream = [IO.File]::Create((Join-Path $binaryDir 'SantaScan.ico'))
$writer = New-Object IO.BinaryWriter $iconStream
$writer.Write([UInt16]0); $writer.Write([UInt16]1); $writer.Write([UInt16]1)
$writer.Write([byte]0); $writer.Write([byte]0); $writer.Write([byte]0); $writer.Write([byte]0)
$writer.Write([UInt16]1); $writer.Write([UInt16]32); $writer.Write([UInt32]$pngBytes.Length); $writer.Write([UInt32]22)
$writer.Write($pngBytes); $writer.Dispose()
$pngStream.Dispose(); $iconBitmap.Dispose(); $beam.Dispose(); $pen.Dispose(); $graphics.Dispose(); $bitmap.Dispose()

$compilerPath = Join-Path $env:WINDIR 'Microsoft.NET/Framework64/v4.0.30319/csc.exe'
if (-not (Test-Path -LiteralPath $compilerPath)) { throw 'Compilador .NET Framework 4.x não encontrado.' }
$outputExe = Join-Path $binaryDir 'SantaScan.exe'
$outputIcon = Join-Path $binaryDir 'SantaScan.ico'
$appManifest = Join-Path $PSScriptRoot 'app.manifest'
$sourceFile = Join-Path $PSScriptRoot 'SantaScan.cs'
& $compilerPath /nologo /codepage:65001 /target:winexe /platform:x64 /optimize+ "/out:$outputExe" "/win32icon:$outputIcon" "/win32manifest:$appManifest" /reference:System.Windows.Forms.dll /reference:System.Drawing.dll /reference:System.Xml.Linq.dll /reference:System.Core.dll $sourceFile
if ($LASTEXITCODE -ne 0) { throw 'Falha ao compilar o aplicativo Windows.' }
Copy-Item -LiteralPath "$PSScriptRoot/SantaScan.exe.config" -Destination $binaryDir
Push-Location $PSScriptRoot
try {
    & $NsisPath /V2 installer.nsi
    if ($LASTEXITCODE -ne 0) { throw 'Falha ao gerar instalador por usuário.' }
    & $NsisPath /V2 /DALLUSERS installer.nsi
    if ($LASTEXITCODE -ne 0) { throw 'Falha ao gerar instalador empresarial.' }
} finally { Pop-Location }
Copy-Item -LiteralPath "$binaryDir/SantaScan.exe", "$binaryDir/SantaScan.exe.config" -Destination $releaseDir
Write-Host "Aplicativos Windows gerados em $releaseDir"
