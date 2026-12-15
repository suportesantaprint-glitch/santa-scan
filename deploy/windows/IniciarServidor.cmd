@echo off
cd /d "%~dp0\..\.."
"%ProgramFiles%\nodejs\node.exe" build\server.js
pause
