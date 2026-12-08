@echo off
chcp 65001 >nul
cd /d "%~dp0"
echo ============================================
echo  Spectra-Web NMR Workbench - one-click start
echo ============================================
echo.
echo [1/3] Starting the web server (port 3000)...
start "Spectra-Web Server" cmd /k "node server.js"
echo [2/3] Starting the recognizer (port 5001)...
start "Spectra-Web Decimer" cmd /k "python decimer_service.py"
echo [3/3] Waiting for the services (about 10 s; the first model load is slower)...
timeout /t 10 /nobreak >nul
start http://localhost:3000
echo.
echo Opened http://localhost:3000 in your browser.
echo Closing this window does not stop the services; close the two console windows instead.
