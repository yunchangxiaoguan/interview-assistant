@echo off
setlocal
chcp 65001 >nul
set NODE_OPTIONS=
set NODE_PATH=
set ELECTRON_RUN_AS_NODE=1
echo 云长 AI - 检测文本、图片和语音服务。仅发送固定算式、测试图及合成语音，可能产生少量费用。
echo 不读取简历或面试记录，不启动麦克风，不截屏，不修改配置。预计约 30 秒。
if exist "%~dp0云长 AI.exe" (
  "%~dp0云长 AI.exe" "%~dp0resources\app\service-check.cjs" --run
) else (
  "%~dp0node_modules\electron\dist\electron.exe" "%~dp0service-check.cjs" --run
)
set "HM_EXIT=%errorlevel%"
echo.
if not "%~1"=="--batch" pause
exit /b %HM_EXIT%
