@echo off
chcp 65001 >nul
rem ============================================================
rem  Add the recognizer daemon to Windows startup
rem  Method: drop a small VBS launcher into the Startup folder that
rem          calls start-recognizer-auto.cmd with a minimised window
rem  Why:    the script itself is not copied, so later edits take
rem          effect immediately and nothing steals focus at login
rem ============================================================
set "TARGET=%~dp0start-recognizer-auto.cmd"
set "STARTUP=%APPDATA%\Microsoft\Windows\Start Menu\Programs\Startup"
set "DST=%STARTUP%\Spectra-Web-Recognizer.vbs"
set "OLD=%STARTUP%\Spectra-Web-Recognizer.cmd"

if not exist "%TARGET%" (
  echo [failed] daemon script not found: "%TARGET%"
  pause
  exit /b 1
)
if not exist "%STARTUP%" (
  echo [failed] startup folder not found: "%STARTUP%"
  pause
  exit /b 1
)

rem Remove the old copy-style launcher to avoid starting twice
if exist "%OLD%" del /q "%OLD%" >nul 2>&1

rem Generate the VBS launcher (ASCII only, to avoid encoding problems)
> "%DST%" echo ' Spectra-Web recognizer daemon - autostart launcher
>>"%DST%" echo ' Delete this file to disable autostart.
>>"%DST%" echo Set sh = CreateObject("WScript.Shell")
>>"%DST%" echo sh.Run """%TARGET%""", 7, False

if not exist "%DST%" (
  echo [failed] could not write to the startup folder: "%DST%"
  pause
  exit /b 1
)

echo [done] added to startup
echo   launcher: %DST%
echo   calls:    %TARGET%
echo.
echo Next login starts the daemon in a minimised window and syncs the address.
echo Do not close that minimised window; closing it stops sharing the recognizer.
echo To remove: run uninstall-autostart.cmd
pause
