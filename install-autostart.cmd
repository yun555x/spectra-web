@echo off
chcp 936 >nul
rem ============================================================
rem  把「识别服务守护」加入 Windows 开机自启
rem  做法：在「启动」文件夹放一个 VBS 启动器，以最小化窗口调用
rem        项目里的 start-recognizer-auto.cmd
rem  好处：不复制脚本本体（以后改脚本立即生效），开机不弹窗抢焦点
rem ============================================================
set "TARGET=%~dp0start-recognizer-auto.cmd"
set "STARTUP=%APPDATA%\Microsoft\Windows\Start Menu\Programs\Startup"
set "DST=%STARTUP%\Spectra-Web-Recognizer.vbs"
set "OLD=%STARTUP%\Spectra-Web-Recognizer.cmd"

if not exist "%TARGET%" (
  echo [失败] 找不到守护脚本: "%TARGET%"
  pause
  exit /b 1
)
if not exist "%STARTUP%" (
  echo [失败] 找不到启动文件夹: "%STARTUP%"
  pause
  exit /b 1
)

rem 清掉旧版（复制式）自启，避免重复启动
if exist "%OLD%" del /q "%OLD%" >nul 2>&1

rem 生成 VBS 启动器（内容全为 ASCII，避免编码问题）
> "%DST%" echo ' Spectra-Web recognizer daemon - autostart launcher
>>"%DST%" echo ' Delete this file to disable autostart.
>>"%DST%" echo Set sh = CreateObject("WScript.Shell")
>>"%DST%" echo sh.Run """%TARGET%""", 7, False

if not exist "%DST%" (
  echo [失败] 无法写入启动文件夹: "%DST%"
  pause
  exit /b 1
)

echo [完成] 已加入开机自启
echo   启动器: %DST%
echo   调用:   %TARGET%
echo.
echo 下次开机将自动以「最小化窗口」启动识别服务守护并同步地址。
echo 窗口最小化到任务栏后别关它，关掉就等于停止对外共享识别服务。
echo 取消自启: 运行 uninstall-autostart.cmd
pause
