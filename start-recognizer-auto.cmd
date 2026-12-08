@echo off
chcp 65001 >nul
title Spectra-Web recognizer daemon (auto address sync)
cd /d "%~dp0"
echo ============================================================
echo   Spectra-Web NMR Workbench - recognizer daemon
echo   Keep this window open so others can recognize structures.
echo   Closing this window stops sharing the recognizer.
echo ============================================================
node scripts/sync-recognizer.mjs
pause
