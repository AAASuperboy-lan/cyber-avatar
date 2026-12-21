@echo off
chcp 65001 >nul
rem 维护用，不是日常按钮（2026-10-16 从项目根目录挪到 tools\；原来根目录那份已删）。
cd /d "%~dp0.."
echo ============================================
echo  学习说话风格：解析群聊txt - 提炼说话风格档案
echo  (维护用，平时不用跑；只学群聊，私聊自动忽略，不参与学习)
echo ============================================
echo [1/2] 解析 data\exports_raw 里的 txt ...
node tools\parse_qq_export.mjs
if errorlevel 1 goto :err
echo.
echo [2/2] 用 DeepSeek 提炼大号风格档案 (style.md) ...
node tools\build_profile.mjs
if errorlevel 1 goto :err
echo.
echo ✔ 完成！剑灵说话会自动加载 data\persona\style.md
pause
exit /b 0
:err
echo.
echo ✘ 出错，请检查：txt 是否在 data\exports_raw\？config.json 是否填了 target_qq(大号)？
pause
exit /b 1
