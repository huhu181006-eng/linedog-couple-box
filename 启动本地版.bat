@echo off
chcp 65001 >nul
cd /d "%~dp0"
echo 🐶 正在启动「线条小狗恋爱百宝箱」（含本地后端记忆存储）...
start "" "http://localhost:8788"
node dev-server.mjs
pause
