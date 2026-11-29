# Packages desktop\ as a standalone Windows application with the GeoGebra icon.
#
#   pwsh -File tools\package-desktop.ps1
#
# Result: dist\GeoGebra Classic-win32-x64\GeoGebra Classic.exe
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
        --app-version=6.0.0
    if ($LASTEXITCODE -ne 0) { throw "packager failed ($LASTEXITCODE)" }
} finally {
    Pop-Location
}

$exe = Join-Path $out "$Name-win32-x64\$Name.exe"
if (-not (Test-Path $exe)) { throw "expected launcher not found: $exe" }

$size = (Get-ChildItem (Split-Path $exe -Parent) -Recurse -File | Measure-Object Length -Sum).Sum
Write-Host ''
Write-Host "launcher: $exe"
Write-Host "size:     $([math]::Round($size / 1MB, 1)) MB"
