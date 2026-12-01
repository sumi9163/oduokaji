@echo off
cd /d "%~dp0"

if not exist "node_modules\electron\dist\electron.exe" (
  echo.
  echo   Electron not found. Please run: npm install
  echo.
  pause
  exit /b 1
)

rem start = run detached, so closing this window won't kill the pet
start "" "node_modules\electron\dist\electron.exe" "%~dp0."
exit
