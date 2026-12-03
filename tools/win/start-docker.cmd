@echo off
chcp 65001 >nul
setlocal
if exist "%SystemRoot%\System32\WindowsPowerShell\v1.0\powershell.exe" goto ps
echo ??? PowerShell
pause
exit /b 1
:ps
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0start-docker.ps1" %*
endlocal
