#!/bin/bash
cd "$(dirname "$0")"

if command -v node >/dev/null 2>&1; then
  exec node server.mjs
elif command -v python3 >/dev/null 2>&1; then
  exec python3 server.py
else
  echo "未检测到 Node.js 或 Python 3，请安装其中任意一个后重试。"
  read -r -p "按回车键退出..."
fi
