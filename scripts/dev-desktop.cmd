@echo off
rem Desktop dev launcher: serve the engine over plain HTTP on :4000 and open it.
rem Calls vite under bun on purpose -- `bun run dev` runs vite under Node, and
rem vite 8 needs Node 20.19+/22.12+ (kflow/tasks/BACKLOG/dev-script-node-floor).
rem Optional argument: `shell` boots the ?shell=1 iOS asset-seeding path.
setlocal
title RA2/YR dev server - http://localhost:4000
set "REPO=%~dp0.."
set "URL=http://localhost:4000/"
if /i "%~1"=="shell" set "URL=http://localhost:4000/?shell=1"
set "RA2_HTTP=1"

cd /d "%REPO%\redalert2" || (echo Cannot enter "%REPO%\redalert2" & pause & exit /b 1)

netstat -ano | findstr /r /c:":4000 .*LISTENING" >nul
if not errorlevel 1 (
  echo Port 4000 already has a server - opening the browser only.
  start "" "%URL%"
  exit /b 0
)

if not exist "node_modules\vite\package.json" (
  echo Installing dependencies ^(first run^)...
  call bun install || (echo bun install failed & pause & exit /b 1)
)

rem Open the browser as soon as the port answers; vite keeps this window.
start "" /b powershell -NoProfile -ExecutionPolicy Bypass -Command "for($i=0;$i -lt 180;$i++){try{$c=New-Object Net.Sockets.TcpClient('127.0.0.1',4000);$c.Close();Start-Process '%URL%';break}catch{Start-Sleep -Milliseconds 500}}"

echo Serving %REPO%\redalert2 at %URL%
echo Close this window or press Ctrl+C to stop the server.
call bun --bun vite
pause
