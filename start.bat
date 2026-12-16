@echo off
chcp 65001 >nul
cd /d "%~dp0"
set "UV_BIN=%USERPROFILE%\.local\bin\uv.exe"
if exist "%UV_BIN%" (
    "%UV_BIN%" run server.py --open
) else (
    .venv\Scripts\python.exe server.py --open
)
pause
