@echo off
rem Lets the app talk to Claude through your Claude Code login (no API key).
rem Then in the app: Settings -> AI brain -> Provider -> "Claude (bridge)".
cd /d "%~dp0"
where node >nul 2>nul || (echo Node.js is needed for the bridge: https://nodejs.org & pause & exit /b 1)
node bridge\claude-bridge.mjs
pause
