@echo off
cd /d "%~dp0"
echo Starting local server on port 8000...
start "" py -m http.server 8000
timeout /t 2 >nul
start "" http://localhost:8000/index.html
