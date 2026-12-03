@echo off
chcp 936 >nul
setlocal enabledelayedexpansion
cd /d "%~dp0"

echo ============================================================
echo   配置 Cloudflare 命名隧道（固定域名，长期方案）
echo   前提：你已有一个接入 Cloudflare 的域名（免费套餐即可）
echo ============================================================
echo.

if not exist cloudflared.exe (
  echo [错误] 当前目录找不到 cloudflared.exe
  pause & exit /b 1
)

set /p DOMAIN=请输入要用的完整域名（例如 ocr.example.com ）：
if "%DOMAIN%"=="" ( echo 未输入域名，退出。 & pause & exit /b 1 )

echo.
echo [1/5] 检查 Cloudflare 授权...
if exist "%USERPROFILE%\.cloudflared\cert.pem" (
  echo 已授权，跳过登录。
) else (
  echo 未授权，开始登录（会打开浏览器，授权后回到这里）...
  cloudflared tunnel login
  if errorlevel 1 ( echo 登录失败，退出。 & pause & exit /b 1 )
)

echo.
echo [2/5] 创建隧道 spectra-ocr ...
cloudflared tunnel create spectra-ocr
if errorlevel 1 ( echo 创建失败（若提示已存在可忽略，继续）。 )

echo.
echo [3/5] 绑定 DNS：%DOMAIN% -^> 隧道 spectra-ocr
cloudflared tunnel route dns spectra-ocr %DOMAIN%
if errorlevel 1 (
  echo.
  echo 绑定失败。常见原因：该域名还没接入 Cloudflare，或 NS 还没生效。
  echo 请到 Cloudflare 后台确认域名状态为 Active，DNS 生效可能要等几分钟到几小时。
  pause & exit /b 1
)

echo.
echo [4/5] 生成 config/config.yml ...
> config\tunnel-name.txt echo spectra-ocr
> config\tunnel-url.txt echo https://%DOMAIN%/predict
(
  echo tunnel: spectra-ocr
  echo credentials-file: %USERPROFILE%\.cloudflared\spectra-ocr.json
  echo ingress:
  echo   - hostname: %DOMAIN%
  echo     service: http://127.0.0.1:5001
  echo   - service: http_status:404
) > "%USERPROFILE%\.cloudflared\config.yml"
type "%USERPROFILE%\.cloudflared\config.yml"

echo.
echo [5/5] 启动隧道（保持窗口开着即长期在线）...
echo 之后识别地址固定为：https://%DOMAIN%/predict
echo 守护脚本会自动把这个地址写回网站云端共享表。
echo.
node scripts/sync-recognizer.mjs
pause
