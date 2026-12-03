@echo off
chcp 936 >nul
rem 取消「识别服务守护」的开机自启（新版 VBS 启动器 + 旧版复制脚本都清掉）
set "STARTUP=%APPDATA%\Microsoft\Windows\Start Menu\Programs\Startup"
set "DST=%STARTUP%\Spectra-Web-Recognizer.vbs"
set "OLD=%STARTUP%\Spectra-Web-Recognizer.cmd"

set "FOUND="
if exist "%DST%" ( del /q "%DST%" && set "FOUND=1" )
if exist "%OLD%" ( del /q "%OLD%" && set "FOUND=1" )

if defined FOUND (
  echo [完成] 已取消开机自启。下次开机不会再自动共享识别服务。
) else (
  echo [提示] 本来就没有安装自启。
)
echo.
echo 注意：这次开机已经在跑的服务不会自动停止，需要的话手动关闭那个命令行窗口。
pause
