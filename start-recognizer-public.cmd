@echo off
chcp 65001 >nul
cd /d "%~dp0"
echo ============================================================
echo  Spectra-Web - 把本机识别服务开放到公网（内网穿透）
echo ============================================================
echo.
echo 用途：让"在线版"网站在你本机开机时也能截屏识别。
echo 原理：本机 decimer_service.py (127.0.0.1:5001) --^> cloudflared 隧道 --^> 公网 https 地址
echo.
echo 第 0 步（仅首次）：下载 cloudflared.exe 放到本目录
echo     https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-windows-amd64.exe
echo     并重命名为 cloudflared.exe
echo.

if not exist "cloudflared.exe" (
  echo [错误] 未找到 cloudflared.exe，请先按上面第 0 步下载。
  pause
  exit /b 1
)

echo [1/2] 启动本机识别服务 (端口 5001)...
start "Spectra Recognizer" cmd /k ""C:\Users\15023\.workbuddy\binaries\python\envs\decimer\Scripts\python.exe" decimer_service.py"

echo [2/2] 等待服务就绪并建立公网隧道...
timeout /t 12 /nobreak >nul
echo.
echo 下面输出中形如 https://xxxx-xxxx.trycloudflare.com 的地址即公网识别服务地址，
echo 把它（末尾加上 /predict，或直接填根地址也可以）填入网站「识别服务设置」并保存。
echo 关闭本窗口即断开隧道。
echo.
cloudflared.exe tunnel --url http://127.0.0.1:5001
pause
