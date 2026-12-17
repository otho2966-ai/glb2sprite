@echo off
setlocal
cd /d "%~dp0"
title glb2sprite
where node >nul 2>nul
if errorlevel 1 (
  echo Node.js 18+ was not found. Please install Node.js and run this file again.
  pause
  exit /b 1
)
node server.mjs --open
if errorlevel 1 (
  echo.
  echo The server exited with an error. Press any key to close this window...
  pause
)
endlocal

