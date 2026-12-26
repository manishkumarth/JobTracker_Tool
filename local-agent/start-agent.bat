@echo off
setlocal
cd /d "%~dp0"

set "NODE_BIN="
if exist "%~dp0runtime\node.exe" set "NODE_BIN=%~dp0runtime\node.exe"
if not defined NODE_BIN (
  where node >nul 2>nul
  if not errorlevel 1 set "NODE_BIN=node"
)
if not defined NODE_BIN goto :no_node
if not exist "%~dp0node_modules\playwright\package.json" goto :no_deps

if not exist "%~dp0.env" (
  echo First-time setup: enter your JobTrackr account details.
  "%NODE_BIN%" "%~dp0setup.js"
)
if not exist "%~dp0.env" goto :no_config

echo.
echo Starting JobTrackr Local Agent...
echo Keep this window open while the agent runs. Press Ctrl+C to stop it.
echo.
"%NODE_BIN%" "%~dp0index.js"
echo.
echo Agent stopped.
pause
exit /b 0

:no_node
echo Node.js was not found on this computer.
echo Use the packaged download that includes the runtime folder, or install Node.js 18+.
pause
exit /b 1

:no_deps
echo Dependencies are missing from this folder.
echo If you are running from source, run "npm install" in this folder and start again.
pause
exit /b 1

:no_config
echo Setup was not completed, so the agent cannot start.
pause
exit /b 1
