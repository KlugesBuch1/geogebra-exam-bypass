# Compiles the GeoGebra Classic 6 web app (GWT) and stages it for the desktop shell.
#
#   pwsh -File tools\build-web.ps1              # full: GWT compile + html + stage
#   pwsh -File tools\build-web.ps1 -SkipGwt     # re-run html/stage only
#
# Result: desktop\war\classic.html + desktop\war\web3d\  (a servable Classic 6)
#
# Two things this script exists to work around:
#
# 1. GWT needs a short, space-free build path. The compiler runs with a
#    Gradle-shortened classpath jar; on Windows any entry that contains a space,
#    or is long enough to overflow that manifest, silently drops out, and
#    gwtCompile fails with the misleading "Check that your module inherits
#    'com.google.gwt.core.Core'" error. When the checkout path is long or has a
#    space in it, the build is mirrored to a short scratch directory first and
#    only the compiled war is copied back.
#
# 2. Only the SuperWeb module is compiled (it produces war\web3d, which is what
#    classic.html boots). Upstream's default builds four modules; that is 4x the
#    compile time for apps this fork does not ship.

[CmdletBinding()]
param(
    [string]$Module = 'org.geogebra.web.SuperWeb',
    [switch]$SkipGwt,
    [string]$Scratch
)

$ErrorActionPreference = 'Stop'
$root = Split-Path $PSScriptRoot -Parent

$buildRoot = $root
if ($root -match '\s' -or $root.Length -gt 45) {
    if (-not $Scratch) { $Scratch = 'C:\ggb6-build' }
    Write-Host "==> checkout path is long or contains a space; mirroring to $Scratch"
    if (Test-Path $Scratch) { Remove-Item $Scratch -Recurse -Force }
    robocopy $root $Scratch /E /XD build .gradle node_modules dist /NFL /NDL /NJH /NJS /NP | Out-Null
    if ($LASTEXITCODE -ge 8) { throw "robocopy failed ($LASTEXITCODE)" }
    $buildRoot = $Scratch
}

$webBuild = Join-Path $buildRoot 'source\web'
$war = Join-Path $webBuild 'web\war'

if (-not $SkipGwt) {
    # Project property, not -Pgmodule=... on the command line: cmd.exe eats the
    # "org" segment and Gradle then treats the rest as a task name.
    $env:ORG_GRADLE_PROJECT_gmodule = $Module
    Write-Host "==> gwtCompile ($Module)"
    & (Join-Path $buildRoot 'gradlew.bat') -p $webBuild ':web:gwtCompile' --console=plain
    if ($LASTEXITCODE -ne 0) { throw "gwtCompile failed ($LASTEXITCODE)" }
    Remove-Item Env:\ORG_GRADLE_PROJECT_gmodule -ErrorAction SilentlyContinue
}

Write-Host '==> copyHtml'
& (Join-Path $buildRoot 'gradlew.bat') -p $webBuild ':web:copyHtml' --console=plain
if ($LASTEXITCODE -ne 0) { throw "copyHtml failed ($LASTEXITCODE)" }

$entry = Join-Path $war 'classic.html'
$nocache = Join-Path $war 'web3d\web3d.nocache.js'
if (-not (Test-Path $entry)) { throw "missing $entry" }
if (-not (Test-Path $nocache)) { throw "missing $nocache - the GWT compile did not produce web3d" }

$stage = Join-Path $root 'desktop\war'
Write-Host "==> staging to $stage"
if (Test-Path $stage) { Remove-Item $stage -Recurse -Force }
Copy-Item $war $stage -Recurse -Force

$size = (Get-ChildItem $stage -Recurse -File | Measure-Object Length -Sum).Sum
Write-Host ''
Write-Host "entry: $stage\classic.html"
Write-Host "size:  $([math]::Round($size / 1MB, 1)) MB"
Write-Host 'next:  pwsh -File tools\package-desktop.ps1'
