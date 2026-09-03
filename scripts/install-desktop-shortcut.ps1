<#
.SYNOPSIS
    Put a "launch the desktop dev server" shortcut on the Desktop.
.DESCRIPTION
    Points a .lnk at scripts/dev-desktop.cmd in THIS clone, with the iOS app
    icon converted once into an .ico under %LOCALAPPDATA% (a generated artifact,
    deliberately outside the repo). Idempotent - re-run to repoint the shortcut
    after moving the clone.
#>
[CmdletBinding()]
param(
    [string]$Name = 'RA2 YR (dev)',
    [string]$Destination = [Environment]::GetFolderPath('Desktop')
)
$ErrorActionPreference = 'Stop'

$repo = Split-Path -Parent $PSScriptRoot
$launcher = Join-Path $PSScriptRoot 'dev-desktop.cmd'
if (-not (Test-Path $launcher)) { throw "launcher missing: $launcher" }

$iconDir = Join-Path $env:LOCALAPPDATA 'ra2yr-dev'
$icon = Join-Path $iconDir 'ra2yr.ico'
$iconSrc = Join-Path $repo 'ios\Resources\Assets.xcassets\AppIcon.appiconset\AppIcon.png'
if ((Test-Path $iconSrc) -and -not (Test-Path $icon)) {
    New-Item -ItemType Directory -Force -Path $iconDir | Out-Null
    Add-Type -AssemblyName System.Drawing
    $img = [System.Drawing.Image]::FromFile($iconSrc)
    try {
        $bmp = New-Object System.Drawing.Bitmap 256, 256
        $g = [System.Drawing.Graphics]::FromImage($bmp)
        $g.InterpolationMode = 'HighQualityBicubic'
        $g.DrawImage($img, 0, 0, 256, 256)
        $g.Dispose()
        $ms = New-Object System.IO.MemoryStream
        $bmp.Save($ms, [System.Drawing.Imaging.ImageFormat]::Png)
        $bmp.Dispose()
        $png = $ms.ToArray()
        $ms.Dispose()
        # ICO container holding one PNG-compressed 256x256 entry (Vista+ reads
        # these directly; a 0 in the width/height byte means 256).
        $out = New-Object System.IO.MemoryStream
        $w = New-Object System.IO.BinaryWriter $out
        $w.Write([uint16]0); $w.Write([uint16]1); $w.Write([uint16]1)
        $w.Write([byte]0); $w.Write([byte]0); $w.Write([byte]0); $w.Write([byte]0)
        $w.Write([uint16]1); $w.Write([uint16]32)
        $w.Write([uint32]$png.Length); $w.Write([uint32]22)
        $w.Write($png); $w.Flush()
        [System.IO.File]::WriteAllBytes($icon, $out.ToArray())
        $w.Dispose(); $out.Dispose()
    } finally { $img.Dispose() }
}

$lnk = Join-Path $Destination "$Name.lnk"
$shell = New-Object -ComObject WScript.Shell
$sc = $shell.CreateShortcut($lnk)
$sc.TargetPath = $launcher
$sc.WorkingDirectory = $repo
$sc.Description = 'Start the RA2/YR dev server (vite on :4000) and open the game in the browser'
if (Test-Path $icon) { $sc.IconLocation = $icon }
$sc.Save()

Write-Host "Shortcut: $lnk"
Write-Host "  target: $launcher"
if (Test-Path $icon) { Write-Host "  icon:   $icon" }
