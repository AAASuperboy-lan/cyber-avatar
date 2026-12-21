' tools/watchdog_loop.vbs -- resident watchdog: run tools\watchdog.mjs every 3 minutes, no window.
' Started at logon by tools/autostart_avatar.vbs (step 4). ASCII ONLY (VBScript reads this as ANSI).
'
' Why resident and not a scheduled task: creating a task on this machine needs administrator rights
' (C:\Windows\System32\Tasks is not writable from a normal session), and the logon autostart shortcut
' already exists. The loop dies with the session, which is exactly when it is not needed.
Option Explicit
Dim fso, sh, root, cmd, n
Set fso = CreateObject("Scripting.FileSystemObject")
Set sh = CreateObject("WScript.Shell")
root = fso.GetParentFolderName(fso.GetParentFolderName(WScript.ScriptFullName))
sh.CurrentDirectory = root
n = 0
Do
  n = n + 1
  cmd = "cmd /c cd /d """ & root & """ && node tools\watchdog.mjs --why logon-loop"
  On Error Resume Next
  sh.Run cmd, 0, True          ' 0 = hidden window, True = wait for it to finish
  On Error GoTo 0
  WScript.Sleep 180000         ' every 3 minutes
Loop
