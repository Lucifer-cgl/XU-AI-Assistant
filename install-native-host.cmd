@echo off
chcp 65001 >nul
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0native-host\install-native-host.ps1" %*
if errorlevel 1 (
  echo.
  echo 安装失败，请查看上面的错误。
  pause
  exit /b 1
)
echo.
pause
