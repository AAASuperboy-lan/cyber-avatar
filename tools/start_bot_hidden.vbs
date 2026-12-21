' tools/start_bot_hidden.vbs —— 用 wscript 把剑灵拉起来（隐藏窗口、独立进程，不受启动终端影响）
' 用法：双击本文件，或 explorer.exe "tools\start_bot_hidden.vbs"，或 wscript //B //Nologo "tools\start_bot_hidden.vbs"
'
' ⚠ 这条就是**程序自动拉起 / 自重启**走的那条路（见 src/hidden_launch.js）：
'   全程不产生任何可见窗口 —— explorer.exe/wscript.exe 都是 GUI 进程，
'   而里面的 sh.Run cmd, 0, False 又把 cmd/node 的窗口设成"隐藏"（SW_HIDE）。
'   手动双击这个文件同样有效（主人主动操作），行为一致：剑灵在后台跑，不弹窗口。
Option Explicit
Dim fso, sh, root, cmd, ts, logFile
Set fso = CreateObject("Scripting.FileSystemObject")
Set sh = CreateObject("WScript.Shell")
root = fso.GetParentFolderName(fso.GetParentFolderName(WScript.ScriptFullName))
sh.CurrentDirectory = root
' 2026-10-17: NO shell redirection here. `cmd /c ... >> data\bot_out.log` opens the log
' EXCLUSIVELY on Windows, so a self-restart (new instance starts while the old one still
' holds bot_out.log) died with EBUSY before node even ran -> restart always failed.
' The bot now appends its own stdout/stderr to those files (src/boot_log.js).
cmd = "cmd /c cd /d """ & root & """ && node --max-old-space-size=768 src\index.js"

' 留一行痕迹（纯 ASCII，VBS 按 ANSI 解析，别写中文/表情，免得面板日志出乱码）
On Error Resume Next
ts = Now
Set logFile = fso.OpenTextFile(root & "\data\panel_log.txt", 8, True)
logFile.WriteLine "[" & Right("0" & Hour(ts), 2) & ":" & Right("0" & Minute(ts), 2) & ":" & Right("0" & Second(ts), 2) & "] [hidden] start_bot_hidden.vbs -> node --max-old-space-size=768 src\index.js"
logFile.Close
On Error GoTo 0

sh.Run cmd, 0, False
