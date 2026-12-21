@echo off
chcp 65001 >nul
rem 维护用，不是日常按钮（2026-10-16 从项目根目录挪到 tools\；原来根目录那份已删）。
rem 作用：重新解析群聊导出 -> 重建她的说话风格档案 data\persona\style.md。
rem 后端脚本 tools\refresh_style.ps1 一个字没改，只是入口位置挪了。
cd /d "%~dp0.."
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0refresh_style.ps1"
pause
