' tools/run_hidden.vbs —— 通用"隐藏窗口"执行器（爸爸 2026-09-26：不许再自己弹出控制台窗口）
'
' 用法：wscript //B //Nologo "tools\run_hidden.vbs" "<程序或脚本>" ["参数1" "参数2" ...]
'   例：wscript //B //Nologo "tools\run_hidden.vbs" "C:\...\tools\napcat\launch-qqnt.bat" "2284221948"
'   例：wscript //B //Nologo "tools\run_hidden.vbs" "powershell.exe" "-NoProfile" "-WindowStyle" "Hidden" "-File" "C:\...\tools\refresh_style.ps1"
'
' 说明：sh.Run cmd, 0, False
'   · 第 2 个参数 0 = 窗口完全隐藏（SW_HIDE）——被拉起的进程自己也不会闪控制台
'   · 第 3 个参数 False = 不等待，本 VBS 立刻退出（不占进程）
'   · WScript.Shell.Run 也能直接跑 .bat/.cmd（由 Shell 交给 cmd 执行，窗口同样是隐藏的）
' 失败不重试：跑不起来就写一行面板日志（下面的 [hidden] 行），由调用方（src/hidden_launch.js）决定退路。
Option Explicit
Dim sh, fso, args, cmd, i, root, ts, logFile
Set sh = CreateObject("WScript.Shell")
Set fso = CreateObject("Scripting.FileSystemObject")
Set args = WScript.Arguments
If args.Count < 1 Then WScript.Quit 2

cmd = """" & args(0) & """"
For i = 1 To args.Count - 1
  cmd = cmd & " """ & args(i) & """"
Next

' 记一行面板日志（纯 ASCII，VBS 按 ANSI 解析，绝不写中文/表情，免得日志里出乱码）
On Error Resume Next
root = fso.GetParentFolderName(fso.GetParentFolderName(WScript.ScriptFullName))
ts = Now
Set logFile = fso.OpenTextFile(root & "\data\panel_log.txt", 8, True)
logFile.WriteLine "[" & Right("0" & Hour(ts), 2) & ":" & Right("0" & Minute(ts), 2) & ":" & Right("0" & Second(ts), 2) & "] [hidden] run: " & cmd
logFile.Close
On Error GoTo 0

sh.Run cmd, 0, False
