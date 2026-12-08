@echo off
chcp 65001 >nul
rem Remove the recognizer daemon from Windows startup (both the VBS launcher and the old copy)
set "STARTUP=%APPDATA%\Microsoft\Windows\Start Menu\Programs\Startup"
set "DST=%STARTUP%\Spectra-Web-Recognizer.vbs"
set "OLD=%STARTUP%\Spectra-Web-Recognizer.cmd"

set "FOUND="
if exist "%DST%" ( del /q "%DST%" && set "FOUND=1" )
if exist "%OLD%" ( del /q "%OLD%" && set "FOUND=1" )

if defined FOUND (
  echo [done] autostart removed. The recognizer will not start by itself next login.
) else (
  echo [info] autostart was not installed.
)
echo.
echo Note: a service already running from this session keeps running;
echo close its console window if you want to stop it.
pause
