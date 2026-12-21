' tools/start_backend_hidden.vbs —— 用 wscript 把「霄的后台」拉起来（隐藏窗口、独立进程）
'
' 2026-10-21 爸爸："你先解决 8099" —— 之前它是我用 Start-Process 起的子进程，
' 我这个 agent 一收工、或者 dsh web 一重启，它就被带走 → 频道看起来"断了"。
' 走 wscript 这条路（跟 start_bot_hidden.vbs 一模一样），它就是独立的 GUI 进程树，谁的子进程都不是。
'
' 手动用：双击本文件，或  wscript //B //Nologo "tools\start_backend_hidden.vbs"
Option Explicit
Dim fso, sh, root, cmd
Set fso = CreateObject("Scripting.FileSystemObject")
Set sh = CreateObject("WScript.Shell")
root = fso.GetParentFolderName(fso.GetParentFolderName(WScript.ScriptFullName))
sh.CurrentDirectory = root

' 后台服务自己把 stdout 写进 data\backend_out.log（见 tools\xiao_backend.mjs 的启动日志），
' 这里不做 shell 重定向，避免把日志文件独占住（以前自重启就是被 EBUSY 坑死的）。
cmd = "cmd /c cd /d """ & root & """ && node tools\xiao_backend.mjs"

On Error Resume Next
Dim logFile, ts
ts = Now
Set logFile = fso.OpenTextFile(root & "\data\panel_log.txt", 8, True)
logFile.WriteLine "[" & Right("0" & Hour(ts), 2) & ":" & Right("0" & Minute(ts), 2) & ":" & Right("0" & Second(ts), 2) & "] [hidden] start_backend_hidden.vbs -> node tools\xiao_backend.mjs"
logFile.Close
On Error GoTo 0

sh.Run cmd, 0, False
