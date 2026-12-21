@echo off
setlocal
chcp 65001 >nul
cd /d "%~dp0"
if not exist "node_modules\electron\dist\electron.exe" (
  echo Electron runtime is missing. See README.md for setup.
  pause
  exit /b 1
)
set "ELECTRON_RUN_AS_NODE="
start "云长 AI" "%~dp0node_modules\electron\dist\electron.exe" "%~dp0."
