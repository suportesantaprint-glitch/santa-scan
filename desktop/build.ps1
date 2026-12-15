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

# Convert the owner-provided PNG into application icon formats, retaining its artwork and aspect ratio.
Add-Type -AssemblyName System.Drawing
$logoPath = Join-Path $projectRoot 'public/santa-scan-logo.png'
if (-not (Test-Path -LiteralPath $logoPath)) { throw 'Logo oficial ausente.' }
$logoImage = [Drawing.Image]::FromFile($logoPath)
$bitmap = New-Object Drawing.Bitmap 512, 512
$graphics = [Drawing.Graphics]::FromImage($bitmap)
$graphics.Clear([Drawing.Color]::White)
$graphics.InterpolationMode = [Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
$scale = [Math]::Min(512.0 / $logoImage.Width, 512.0 / $logoImage.Height)
$logoWidth = [int]($logoImage.Width * $scale)
$logoHeight = [int]($logoImage.Height * $scale)
$graphics.DrawImage($logoImage, [int]((512 - $logoWidth) / 2), [int]((512 - $logoHeight) / 2), $logoWidth, $logoHeight)
foreach ($size in @(192, 512)) {
    $resized = New-Object Drawing.Bitmap $bitmap, $size, $size
    $resized.Save((Join-Path $projectRoot "public/icon-$size.png"), [Drawing.Imaging.ImageFormat]::Png)
    $resized.Dispose()
}
$iconBitmap = New-Object Drawing.Bitmap $bitmap, 256, 256
$pngStream = New-Object IO.MemoryStream
$iconBitmap.Save($pngStream, [Drawing.Imaging.ImageFormat]::Png)
$pngBytes = $pngStream.ToArray()
$iconPath = Join-Path $binaryDir 'SantaScan.ico'
$iconStream = [IO.File]::Create($iconPath)
$writer = New-Object IO.BinaryWriter $iconStream
$writer.Write([UInt16]0); $writer.Write([UInt16]1); $writer.Write([UInt16]1)
$writer.Write([byte]0); $writer.Write([byte]0); $writer.Write([byte]0); $writer.Write([byte]0)
$writer.Write([UInt16]1); $writer.Write([UInt16]32); $writer.Write([UInt32]$pngBytes.Length); $writer.Write([UInt32]22)
$writer.Write($pngBytes); $writer.Dispose()
Copy-Item -LiteralPath $iconPath -Destination (Join-Path $projectRoot 'public/SantaScan.ico')
Copy-Item -LiteralPath $iconPath -Destination (Join-Path $releaseDir 'SantaScan.ico')
$pngStream.Dispose(); $iconBitmap.Dispose(); $graphics.Dispose(); $bitmap.Dispose(); $logoImage.Dispose()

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
