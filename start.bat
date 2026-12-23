@echo off
cd /d "%~dp0"
if exist ".venv\Scripts\python.exe" goto install
where py >nul 2>&1
if errorlevel 1 (
  python -m venv .venv
) else (
  py -3 -m venv .venv
)
if errorlevel 1 goto error
:install
".venv\Scripts\python.exe" -m pip install -r requirements.txt
if errorlevel 1 goto error
echo.
if not defined PORT set "PORT=8000"
echo Open http://127.0.0.1:%PORT% in Chrome or Edge. Press Ctrl+C to stop.
".venv\Scripts\python.exe" server.py
if errorlevel 1 (
  echo LifeOS could not start. Check the error above and whether port %PORT% is in use.
  pause
  exit /b 1
)
exit /b 0
:error
echo Setup failed. Install Python 3.11 or later, then try again.
pause
exit /b 1
