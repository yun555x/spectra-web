@echo off
chcp 65001 >nul
cd /d "%~dp0"
echo ============================================
echo  Spectra-Web 波谱分析工作台 - 一键启动
echo ============================================
echo.
echo [1/3] 启动网站服务 (端口 3000)...
start "Spectra-Web Server" cmd /k "node server.js"
echo [2/3] 启动图像识别服务 (端口 5001)...
start "Spectra-Web Decimer" cmd /k ""C:\Users\15023\.workbuddy\binaries\python\envs\decimer\Scripts\python.exe" decimer_service.py"
echo [3/3] 等待服务就绪 (约 10 秒，识别模型首次加载稍慢)...
timeout /t 10 /nobreak >nul
start http://localhost:3000
echo.
echo 已在浏览器打开 http://localhost:3000
echo 关闭本窗口不影响服务；如需停止服务，请关闭那两个命令行窗口。
