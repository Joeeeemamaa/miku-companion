@echo off
title Miku Companion
cd /d "%~dp0"
echo.
echo   Starting Miku Companion at http://localhost:8000
echo   (keep this window open while she's running - close it to stop)
echo.
rem Node first (also needed for the Claude bridge): python's server drops the big textures
node --version >nul 2>nul && (
  start "" cmd /c "timeout /t 2 >nul & start http://localhost:8000"
  node serve.mjs 8000
  goto :eof
)
python --version >nul 2>nul && (
  start "" cmd /c "timeout /t 2 >nul & start http://localhost:8000"
  python -m http.server 8000 --bind 127.0.0.1
  goto :eof
)
py --version >nul 2>nul && (
  start "" cmd /c "timeout /t 2 >nul & start http://localhost:8000"
  py -m http.server 8000 --bind 127.0.0.1
  goto :eof
)
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0serve.ps1"
