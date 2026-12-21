' tools/watchdog_run.vbs -- run the watchdog with NO window (used by the scheduled task)
' ASCII ONLY: VBScript reads this file as ANSI, Chinese text here would break parsing.
Option Explicit
Dim fso, sh, root, cmd
Set fso = CreateObject("Scripting.FileSystemObject")
Set sh = CreateObject("WScript.Shell")
root = fso.GetParentFolderName(fso.GetParentFolderName(WScript.ScriptFullName))
sh.CurrentDirectory = root
cmd = "cmd /c cd /d """ & root & """ && node tools\watchdog.mjs --why scheduled-task"
sh.Run cmd, 0, False
