@echo off
chcp 65001 >nul
rem ============================================================
rem  tools\start_bot.bat —— 静默启动剑灵（命令行/排障用的小工具）
rem
rem  WARNING 2026-09-26 爸爸的要求：**程序自动拉起一律不许弹可见窗口**
rem    原来这里写的是  start "CyberAvatar" /min cmd /c "node src\index.js ..."
rem    （会在任务栏留一个最小化的黑窗，正是"控制台一直弹出"的来源之一）
rem    现在改走 tools\start_bot_hidden.vbs —— explorer.exe 拉起 wscript，
rem    VBS 里 sh.Run cmd, 0, False 把窗口设成隐藏（SW_HIDE）：全程没有可见窗口。
rem
rem  注：项目根的「启动分身.bat」**没动** —— 主人手动双击它时仍然是可见窗口（那是主动操作）。
rem ============================================================
cd /d "%~dp0.."
setlocal enabledelayedexpansion
set "PIDFILE=data\bot.pid"
set "LOGDIR=data\logs"
if not exist "%LOGDIR%" mkdir "%LOGDIR%"

set "OLDPID="
if exist "%PIDFILE%" for /f "usebackq delims=" %%p in ("%PIDFILE%") do set "OLDPID=%%p"
if defined OLDPID (
  tasklist /FI "PID eq %OLDPID%" 2>nul | find "%OLDPID%" >nul
  if errorlevel 1 (
    echo [start-bot] stale PID %OLDPID% - removing lock file
    del /f /q "%PIDFILE%"
  ) else (
    echo [start-bot] bot already running, PID=%OLDPID%
    exit /b 0
  )
)

echo [start-bot] starting node src\index.js ... (hidden, no window)
if exist "%~dp0start_bot_hidden.vbs" (
  rem explorer.exe 拉起 wscript：GUI 进程，全程没有控制台窗口（VBS 内部 sh.Run cmd, 0 = SW_HIDE）
  explorer.exe "%~dp0start_bot_hidden.vbs"
) else (
  rem 最后一招（VBS 丢了才走）：最小化窗口，已知这台机器上这样能起来
  echo [start-bot] WARN: tools\start_bot_hidden.vbs missing - fallback to minimised window
  start "CyberAvatar" /min cmd /c "node src\index.js >> %LOGDIR%\bot-run.out 2>> %LOGDIR%\bot-run.err"
)

timeout /t 8 /nobreak >nul
set "NEWPID="
if exist "%PIDFILE%" for /f "usebackq delims=" %%p in ("%PIDFILE%") do set "NEWPID=%%p"
if defined NEWPID (
  echo [start-bot] bot PID = %NEWPID%
) else (
  echo [start-bot] no PID file yet - check %LOGDIR%\bot-run.out and bot-run.err
)
