@echo off
chcp 65001 >nul
cd /d "%~dp0"

where node >nul 2>nul
if %errorlevel%==0 (
  node server.mjs
  goto :end
)

where py >nul 2>nul
if %errorlevel%==0 (
  py -3 server.py
  goto :end
)

where python >nul 2>nul
if %errorlevel%==0 (
  python server.py
  goto :end
)

echo 未检测到 Node.js 或 Python 3。
echo 请先安装任意一个（推荐 https://nodejs.org 或 https://python.org），然后重新双击此文件。
pause

:end
