@echo off
setlocal
cd /d "%~dp0"
where node >nul 2>&1 || goto missing
where npm.cmd >nul 2>&1 || goto missing
where python >nul 2>&1 || goto missing
echo [1/3] Preparing local Python dependencies...
if not exist ".venv\Scripts\python.exe" (
    python -m venv .venv
    if errorlevel 1 goto failed
)
".venv\Scripts\python.exe" -m pip install --disable-pip-version-check -r requirements.txt
if errorlevel 1 goto failed
echo [2/3] Checking Node.js dependencies...
if not exist "node_modules\three\build\three.module.js" (
    call npm.cmd ci --ignore-scripts --no-fund --no-audit
    if errorlevel 1 goto failed
)
echo [3/3] Checking the local WoW installation...
".venv\Scripts\python.exe" -B wow_client.py %*
if errorlevel 1 goto failed
exit /b 0
:missing
echo Install Python 3.12 and Node.js 24 with npm, then reopen Setup.cmd.
:failed
echo Setup did not finish. See the messages above.
pause
exit /b 1
