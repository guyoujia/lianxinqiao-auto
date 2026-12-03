@echo off
chcp 65001 >nul
cd /d "%~dp0"
rem ===== 按需修改下面三行 =====
set LXQ_URL=https://wlxy.nmgdj.gov.cn/
set LXQ_HOST=nmgdj.gov.cn
rem 登录态放在版本目录之外，升级删旧版不会丢
set LXQ_PROFILE=%~dp0..\..\lianxinqiao-profile
set LXQ_RATE=2
rem ============================
set LXQ_TICK=60000
echo 启动中（无界面）。日志里会每分钟打印一行巡检结果。
echo 关闭本窗口即停止。
echo.
node runner.mjs
pause
