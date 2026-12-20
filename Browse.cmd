@echo off
setlocal
cd /d "%~dp0"
if not exist "node_modules\three\build\three.module.js" goto setup
if defined WOW_HOME goto start
if exist wow.local.txt goto start
:setup
call Setup.cmd
if errorlevel 1 exit /b 1
:start
node python.mjs -m apps.asset-browser --open
if errorlevel 1 pause
