# Packages desktop\ as a standalone Windows application with the GeoGebra icon.
#
#   pwsh -File tools\package-desktop.ps1
#
# Result: dist\GeoGebra Classic-win32-x64\GeoGebra Classic.exe and the portable
#         dist\GeoGebra-Classic-6-win64.zip that the README links to.
#
# Requires desktop\war\ (run tools\build-web.ps1 first) and an icon at
# assets\geogebra.ico.

[CmdletBinding()]
param(
    [string]$Name = 'GeoGebra Classic',
    [switch]$SkipInstall
)

$ErrorActionPreference = 'Stop'
$root = Split-Path $PSScriptRoot -Parent
$desk = Join-Path $root 'desktop'
$war = Join-Path $desk 'war'
$ico = Join-Path $root 'assets\geogebra.ico'
$out = Join-Path $root 'dist'

if (-not (Test-Path (Join-Path $war 'classic.html'))) {
    throw "missing desktop\war\classic.html - run tools\build-web.ps1 first"
}
if (-not (Test-Path $ico)) { throw "missing $ico" }

if (-not $SkipInstall) {
    Write-Host '==> npm install'
    Push-Location $desk
    try {
        npm install --no-audit --no-fund
        if ($LASTEXITCODE -ne 0) { throw "npm install failed ($LASTEXITCODE)" }
    } finally {
        Pop-Location
    }
}

Write-Host '==> @electron/packager'
Push-Location $desk
try {
    npx --yes @electron/packager . $Name `
        --platform=win32 --arch=x64 `
        --icon=$ico `
        --out=$out `
        --overwrite `
        --app-version=6.1.0
    if ($LASTEXITCODE -ne 0) { throw "packager failed ($LASTEXITCODE)" }
} finally {
    Pop-Location
}

$appDir = Join-Path $out "$Name-win32-x64"
$exe = Join-Path $appDir "$Name.exe"
if (-not (Test-Path $exe)) { throw "expected launcher not found: $exe" }

$size = (Get-ChildItem $appDir -Recurse -File | Measure-Object Length -Sum).Sum
Write-Host ''
Write-Host "launcher: $exe"
Write-Host "size:     $([math]::Round($size / 1MB, 1)) MB"

# Portable archive: the zip holds the app folder itself, so extracting it gives
# "<extract dir>\$Name-win32-x64\$Name.exe" as described in the README.
$zip = Join-Path $out 'GeoGebra-Classic-6-win64.zip'
Write-Host ''
Write-Host "==> $zip"
if (Test-Path $zip) { Remove-Item $zip -Force }
Compress-Archive -Path $appDir -DestinationPath $zip -CompressionLevel Optimal
$zipSize = (Get-Item $zip).Length
Write-Host "archive:  $zip"
Write-Host "zipped:   $([math]::Round($zipSize / 1MB, 1)) MB"
