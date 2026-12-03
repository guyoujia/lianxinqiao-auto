@echo off
chcp 65001 >nul
cd /d "%~dp0"
echo ============================================
echo  连心桥自动学习 - 环境安装（只需跑一次）
echo ============================================
echo.

where node >nul 2>nul
if errorlevel 1 (
  echo [!] 没检测到 Node.js
  echo     请先装 Node.js LTS： https://nodejs.org/zh-cn/download
  echo     装完重新运行本文件。
  pause
  exit /b 1
)

echo [1/3] Node.js 版本：
node -v

echo [2/3] 安装 playwright 依赖（首次较慢，约 1-2 分钟）...
call npm init -y >nul 2>nul
call npm i --no-audit --no-fund playwright
if errorlevel 1 ( echo [!] npm 安装失败，检查网络/代理 & pause & exit /b 1 )

echo [3/3] 下载 Chromium 内核（约 130MB）...
call npx playwright install chromium
if errorlevel 1 ( echo [!] Chromium 下载失败，检查网络 & pause & exit /b 1 )

echo.
echo 安装完成。下一步：
echo   1) 双击「首次登录.bat」登录一次账号（登录态会保存在 profile 目录）
echo   2) 之后双击「启动.bat」即可无人值守运行
echo.
pause
