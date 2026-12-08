@echo off
chcp 65001 >nul
cd /d "%~dp0"
echo ============================================================
echo  Spectra-Web - expose the local recognizer to the internet
echo ============================================================
echo.
echo Purpose: let the hosted site recognize screenshots while this machine is on.
echo Path:    decimer_service.py (127.0.0.1:5001) --^> cloudflared tunnel --^> public https URL
echo.
echo Step 0 (first time only): download cloudflared.exe into this folder
echo     https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-windows-amd64.exe
echo     and rename it to cloudflared.exe
echo.

if not exist "cloudflared.exe" (
  echo [error] cloudflared.exe not found. Follow step 0 above first.
  pause
  exit /b 1
)

echo [1/2] Starting the local recognizer (port 5001)...
start "Spectra Recognizer" cmd /k "python decimer_service.py"

echo [2/2] Waiting for the service, then opening the tunnel...
timeout /t 12 /nobreak >nul
echo.
echo The address printed below, of the form https://xxxx-xxxx.trycloudflare.com,
echo is the public recognizer endpoint. Put it (with /predict, or just the root)
echo into the site's recognizer settings and save.
echo Closing this window closes the tunnel.
echo.
cloudflared.exe tunnel --url http://127.0.0.1:5001
pause
