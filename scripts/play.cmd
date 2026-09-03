@echo off
rem Play the game -- one command from a fresh clone to a running match on
rem Windows. Every step is skipped when it is already done, so this is also the
rem everyday "start the game" command, not just a first-run installer.
rem
rem   scripts\play.cmd          play
rem   scripts\play.cmd shell    boot the ?shell=1 path, the one the iOS build uses
rem
rem macOS and Linux have their own copy: scripts/play.sh.
rem
rem Nothing is installed behind your back: a missing prerequisite is named, with
rem the exact command, and installed only if you say yes.
rem
rem vite is called under bun on purpose -- `bun run dev` runs it under Node, and
rem vite 8 needs Node 20.19+/22.12+, which is a floor a player should not have
rem to care about.
rem
rem Written as labels rather than parenthesised blocks: cmd expands %VAR% when it
rem parses a block, so a variable set and read inside one reads as empty.
setlocal EnableExtensions
title Red Alert 2: Yuri's Revenge - dev server on http://localhost:4000
set "ROOT=%~dp0.."
set "URL=http://localhost:4000/"
if /i "%~1"=="shell" set "URL=http://localhost:4000/?shell=1"

cd /d "%ROOT%" || goto :bad_root

rem ------------------------------------------------------------------- bun
where bun >nul 2>&1
if not errorlevel 1 goto :bun_ok
echo bun is required - it runs the dev server and the asset import.
echo   powershell -c "irm bun.sh/install.ps1 ^| iex"
call :ask "  Install it now?"
if errorlevel 1 goto :bun_recheck
powershell -NoProfile -ExecutionPolicy Bypass -Command "irm bun.sh/install.ps1 | iex"
set "PATH=%USERPROFILE%\.bun\bin;%PATH%"
:bun_recheck
where bun >nul 2>&1
if not errorlevel 1 goto :bun_ok
echo.
echo bun is not on PATH. Install it from https://bun.sh and run this again.
goto :fail
:bun_ok

rem ---------------------------------------------------------------- ffmpeg
rem Only the soundtrack and the intro clip need it, and only during the first
rem import -- so it is offered, never demanded.
if exist "gameres-export\ra2.mix" goto :assets_ok
where ffmpeg >nul 2>&1
if not errorlevel 1 goto :ffmpeg_done
echo.
echo ffmpeg is missing. Without it the game plays, but with no music and no intro video.
where winget >nul 2>&1
if not errorlevel 1 goto :ffmpeg_winget
echo   Install it and re-run this to add them: https://ffmpeg.org/download.html
goto :ffmpeg_done
:ffmpeg_winget
echo   winget install -e --id Gyan.FFmpeg
call :ask "  Install it now?"
if errorlevel 1 goto :ffmpeg_done
winget install -e --id Gyan.FFmpeg
:ffmpeg_done

rem ---------------------------------------------------------------- assets
rem ra2.mix is the last big file the import copies, so its presence means a run
rem that finished rather than one that died halfway.
echo.
echo First run: importing the game from your own Red Alert 2 install.
set "RETAIL="
for /f "usebackq delims=" %%i in (`bun scripts\detect-retail.ts`) do set "RETAIL=%%i"
if not defined RETAIL goto :no_retail
echo   found: %RETAIL%
cd /d "%ROOT%\redalert2"
call bun install || goto :fail
cd /d "%ROOT%"
set "RA2_RETAIL_DIR=%RETAIL%"
call bun scripts\prepare-gameres.ts || goto :fail
echo Import done - everything lives in gameres-export\ and never leaves this machine.
:assets_ok

rem ------------------------------------------------------------------ deps
if exist "redalert2\node_modules\vite\package.json" goto :deps_ok
echo Installing web dependencies ^(first run^)...
cd /d "%ROOT%\redalert2"
call bun install || goto :fail
cd /d "%ROOT%"
:deps_ok

rem ----------------------------------------------------------------- serve
netstat -ano | findstr /r /c:":4000 .*LISTENING" >nul
if errorlevel 1 goto :serve
echo Port 4000 already has a server - opening the browser only.
start "" "%URL%"
exit /b 0

:serve
rem Open the browser as soon as the port answers; vite keeps this window.
start "" /b powershell -NoProfile -ExecutionPolicy Bypass -Command "for($i=0;$i -lt 180;$i++){try{$c=New-Object Net.Sockets.TcpClient('127.0.0.1',4000);$c.Close();Start-Process '%URL%';break}catch{Start-Sleep -Milliseconds 500}}"

rem Plain HTTP: localhost is still a secure context, so SharedArrayBuffer keeps
rem working, and the player is not asked to trust a self-signed certificate.
set "RA2_HTTP=1"
cd /d "%ROOT%\redalert2"
echo.
echo Serving %ROOT%\redalert2 at %URL%
echo Close this window or press Ctrl+C to stop the server.
call bun --bun vite
pause
exit /b 0

:no_retail
echo.
echo No Red Alert 2 install found.
echo Set RA2_RETAIL_DIR to the folder that holds ra2.mix, then run this again.
goto :fail

:bad_root
echo Cannot enter "%ROOT%"
goto :fail

:fail
echo.
pause
exit /b 1

:ask
rem Answers 0 for yes, 1 for anything else. A double-clicked window has a
rem console, so there is always somewhere to ask.
set "REPLY="
set /p "REPLY=%~1 [y/N] "
if /i "%REPLY%"=="y" exit /b 0
if /i "%REPLY%"=="yes" exit /b 0
exit /b 1
