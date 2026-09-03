<#
.SYNOPSIS
    Put a "play the game" shortcut on the Desktop, wearing the retail Yuri's
    Revenge icon.
.DESCRIPTION
    Points a .lnk at scripts/play.cmd in THIS clone, so the shortcut does the
    whole first run (prerequisites, asset import, server, browser) and, after
    that, just starts the game. The icon is ripped out of the retail gamemd.exe
    (the YR "Y" logo, 16x16 and 32x32 as it shipped in 2001) and gets a
    nearest-neighbour 256x256 entry appended, so
    large-icon views get crisp pixel art instead of a stretched 32. Falls back
    to the iOS AppIcon when no retail install is around. The .ico lands under
    %LOCALAPPDATA% - a generated artifact, deliberately outside the repo.
    Idempotent - re-run to repoint the shortcut after moving the clone, or with
    -Force to rebuild the icon.
#>
[CmdletBinding()]
param(
    [string]$Name = "Red Alert 2 - Yuri's Revenge",
    [string]$Destination = [Environment]::GetFolderPath('Desktop'),
    [string]$GamemdPath,
    [switch]$Force
)
$ErrorActionPreference = 'Stop'

$repo = Split-Path -Parent $PSScriptRoot
$launcher = Join-Path $PSScriptRoot 'play.cmd'
if (-not (Test-Path $launcher)) { throw "launcher missing: $launcher" }

$iconDir = Join-Path $env:LOCALAPPDATA 'ra2yr-dev'
$icon = Join-Path $iconDir 'yr.ico'
New-Item -ItemType Directory -Force -Path $iconDir | Out-Null

# Where the retail YR executable may sit: an explicit argument, then whatever
# scripts/detect-retail.ts finds - the one place that knows about Steam
# libraries, the EA folders and Wine prefixes. No bun, or no install on this
# machine, is not an error here: the AppIcon fallback below covers it.
# $ErrorActionPreference is Stop above, and in 5.1 a native command's stderr
# redirected inside PowerShell surfaces as a terminating NativeCommandError even
# on exit code 0 - hence Continue for the duration of the call, and $LASTEXITCODE
# rather than $? to read the verdict.
$detected = $null
$prevEap = $ErrorActionPreference
$ErrorActionPreference = 'Continue'
try {
    $out = & bun (Join-Path $PSScriptRoot 'detect-retail.ts') 2>$null
    if ($LASTEXITCODE -eq 0) { $detected = $out | Select-Object -First 1 }
} catch {
    Write-Verbose "detect-retail.ts unavailable: $($_.Exception.Message)"
} finally {
    $ErrorActionPreference = $prevEap
}
$gamemd = @(
    $GamemdPath,
    $(if ($detected) { Join-Path $detected 'gamemd.exe' })
) | Where-Object { $_ -and (Test-Path $_) } | Select-Object -First 1

Add-Type -TypeDefinition @"
using System;
using System.Collections.Generic;
using System.IO;
using System.Runtime.InteropServices;

public static class IconRip {
    const int LOAD_LIBRARY_AS_DATAFILE = 0x2;
    [DllImport("kernel32", SetLastError=true, CharSet=CharSet.Unicode)]
    static extern IntPtr LoadLibraryEx(string f, IntPtr h, int flags);
    [DllImport("kernel32", SetLastError=true)] static extern bool FreeLibrary(IntPtr h);
    delegate bool EnumResNameProc(IntPtr hModule, IntPtr type, IntPtr name, IntPtr lParam);
    [DllImport("kernel32", SetLastError=true)]
    static extern bool EnumResourceNames(IntPtr h, IntPtr type, EnumResNameProc cb, IntPtr lp);
    [DllImport("kernel32", SetLastError=true)]
    static extern IntPtr FindResource(IntPtr h, IntPtr name, IntPtr type);
    [DllImport("kernel32", SetLastError=true)] static extern IntPtr LoadResource(IntPtr h, IntPtr res);
    [DllImport("kernel32")] static extern IntPtr LockResource(IntPtr data);
    [DllImport("kernel32", SetLastError=true)] static extern uint SizeofResource(IntPtr h, IntPtr res);

    static byte[] Res(IntPtr h, IntPtr type, IntPtr name) {
        IntPtr info = FindResource(h, name, type);
        if (info == IntPtr.Zero) throw new Exception("resource not found");
        uint size = SizeofResource(h, info);
        IntPtr p = LockResource(LoadResource(h, info));
        byte[] b = new byte[size];
        Marshal.Copy(p, b, 0, (int)size);
        return b;
    }

    // Rebuild an .ico from the module's first RT_GROUP_ICON: the group
    // directory lists its members by RT_ICON id, which the on-disk .ico format
    // replaces with a byte offset. The rest of each 14-byte entry (dimensions,
    // planes, bit count, length) carries over unchanged.
    public static void Extract(string exe, string outPath) {
        IntPtr h = LoadLibraryEx(exe, IntPtr.Zero, LOAD_LIBRARY_AS_DATAFILE);
        if (h == IntPtr.Zero) throw new Exception("LoadLibraryEx failed: " + Marshal.GetLastWin32Error());
        try {
            IntPtr first = IntPtr.Zero;
            EnumResourceNames(h, (IntPtr)14, delegate(IntPtr m, IntPtr t, IntPtr n, IntPtr l) {
                first = n; return false;
            }, IntPtr.Zero);
            if (first == IntPtr.Zero) throw new Exception("no RT_GROUP_ICON in " + exe);

            byte[] grp = Res(h, (IntPtr)14, first);
            int count = BitConverter.ToUInt16(grp, 4);
            List<byte[]> images = new List<byte[]>();
            for (int i = 0; i < count; i++)
                images.Add(Res(h, (IntPtr)3, (IntPtr)BitConverter.ToUInt16(grp, 6 + i * 14 + 12)));

            using (MemoryStream ms = new MemoryStream())
            using (BinaryWriter w = new BinaryWriter(ms)) {
                w.Write((ushort)0); w.Write((ushort)1); w.Write((ushort)count);
                int offset = 6 + count * 16;
                for (int i = 0; i < count; i++) {
                    int e = 6 + i * 14;
                    w.Write(grp[e]); w.Write(grp[e+1]); w.Write(grp[e+2]); w.Write(grp[e+3]);
                    w.Write(BitConverter.ToUInt16(grp, e + 4));
                    w.Write(BitConverter.ToUInt16(grp, e + 6));
                    w.Write((uint)images[i].Length);
                    w.Write((uint)offset);
                    offset += images[i].Length;
                }
                foreach (byte[] img in images) w.Write(img);
                File.WriteAllBytes(outPath, ms.ToArray());
            }
        } finally { FreeLibrary(h); }
    }
}
"@

Add-Type -AssemblyName System.Drawing

function Get-PngBytes([System.Drawing.Bitmap]$bmp) {
    $ms = New-Object System.IO.MemoryStream
    $bmp.Save($ms, [System.Drawing.Imaging.ImageFormat]::Png)
    $bytes = $ms.ToArray()
    $ms.Dispose()
    return , $bytes
}

# Append one PNG-compressed 256x256 entry to an .ico (Vista+ reads those
# directly; a 0 in the width/height byte means 256).
function Add-IcoEntry([byte[]]$ico, [byte[]]$png, [string]$outPath) {
    $count = [BitConverter]::ToUInt16($ico, 4)
    # An ICONDIRENTRY is 16 bytes: 8 of description (w, h, colours, reserved,
    # planes, bit count) then length + offset, which are rewritten below. Every
    # slice is cast back to byte[] - BinaryWriter.Write would otherwise bind a
    # PowerShell Object[] to its char[] overload and re-encode the bytes.
    $dirs = New-Object 'System.Collections.Generic.List[byte[]]'
    $blobs = New-Object 'System.Collections.Generic.List[byte[]]'
    for ($i = 0; $i -lt $count; $i++) {
        $e = 6 + $i * 16
        $dirs.Add([byte[]]$ico[$e..($e + 7)])
        $len = [BitConverter]::ToUInt32($ico, $e + 8)
        $off = [BitConverter]::ToUInt32($ico, $e + 12)
        $blobs.Add([byte[]]$ico[$off..($off + $len - 1)])
    }
    $dirs.Add([byte[]](0, 0, 0, 0, 1, 0, 32, 0))
    $blobs.Add($png)

    $out = New-Object System.IO.MemoryStream
    $w = New-Object System.IO.BinaryWriter $out
    $w.Write([uint16]0); $w.Write([uint16]1); $w.Write([uint16]($count + 1))
    $offset = 6 + ($count + 1) * 16
    for ($i = 0; $i -lt $dirs.Count; $i++) {
        $w.Write($dirs[$i])
        $w.Write([uint32]$blobs[$i].Length)
        $w.Write([uint32]$offset)
        $offset += $blobs[$i].Length
    }
    foreach ($b in $blobs) { $w.Write($b) }
    $w.Flush()
    [System.IO.File]::WriteAllBytes($outPath, $out.ToArray())
    $w.Dispose(); $out.Dispose()
}

if ($Force -or -not (Test-Path $icon)) {
    if ($gamemd) {
        $raw = Join-Path $iconDir 'yr-raw.ico'
        [IconRip]::Extract($gamemd, $raw)
        # Nearest-neighbour, so the 2001 pixel art stays pixel art at 256.
        $src = New-Object System.Drawing.Icon($raw, 32, 32)
        $srcBmp = $src.ToBitmap()
        $big = New-Object System.Drawing.Bitmap 256, 256
        $g = [System.Drawing.Graphics]::FromImage($big)
        $g.InterpolationMode = 'NearestNeighbor'
        $g.PixelOffsetMode = 'Half'
        $g.DrawImage($srcBmp, 0, 0, 256, 256)
        $g.Dispose(); $srcBmp.Dispose(); $src.Dispose()
        Add-IcoEntry ([System.IO.File]::ReadAllBytes($raw)) (Get-PngBytes $big) $icon
        $big.Dispose()
        Remove-Item $raw
        Write-Host "icon:     $icon (from $gamemd)"
    }
    else {
        $fallback = Join-Path $repo 'ios\Resources\Assets.xcassets\AppIcon.appiconset\AppIcon.png'
        if (-not (Test-Path $fallback)) { throw "no gamemd.exe found and no $fallback to fall back on" }
        $img = [System.Drawing.Image]::FromFile($fallback)
        $bmp = New-Object System.Drawing.Bitmap 256, 256
        $g = [System.Drawing.Graphics]::FromImage($bmp)
        $g.InterpolationMode = 'HighQualityBicubic'
        $g.DrawImage($img, 0, 0, 256, 256)
        $g.Dispose(); $img.Dispose()
        $png = Get-PngBytes $bmp
        $bmp.Dispose()
        Add-IcoEntry ([byte[]](0, 0, 1, 0, 0, 0)) $png $icon
        Write-Host "icon:     $icon (fallback - no retail gamemd.exe found)"
    }
}

$lnk = Join-Path $Destination "$Name.lnk"
# WScript.Shell marshals the shortcut path through the ANSI codepage, so a
# non-cp1252 character in $Name reaches it as "?" and the save fails on an
# illegal filename. Write it under an ASCII name, then rename through .NET.
$tmpLnk = Join-Path $env:TEMP ('ra2yr-dev-' + [guid]::NewGuid().ToString('N') + '.lnk')
$shell = New-Object -ComObject WScript.Shell
$sc = $shell.CreateShortcut($tmpLnk)
$sc.TargetPath = $launcher
$sc.WorkingDirectory = $repo
$sc.Description = 'Red Alert 2 + Yuri''s Revenge in the browser - starts the local server on :4000 and opens the game'
$sc.IconLocation = $icon
$sc.Save()
Move-Item -LiteralPath $tmpLnk -Destination $lnk -Force

Write-Host "shortcut: $lnk"
Write-Host "  target: $launcher"
