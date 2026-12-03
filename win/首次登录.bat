@echo off
chcp 65001 >nul
cd /d "%~dp0"
set LXQ_LOGIN=1
set LXQ_URL=https://wlxy.nmgdj.gov.cn/
set LXQ_HOST=nmgdj.gov.cn
rem 登录态放在版本目录之外，升级删旧版不会丢
set LXQ_PROFILE=%~dp0..\..\lianxinqiao-profile
set LXQ_TICK=5000
echo 即将打开浏览器窗口，请在里面手动登录。
echo 登录成功、看到学习中心页面后，回到本窗口按 Ctrl+C 结束（登录态已保存）。
echo.
node runner.mjs
pause
