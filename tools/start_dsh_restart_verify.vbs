' Relaunch the DSH desktop app WITHOUT being a child of it, then verify.
' Why: a cmd.exe child of DSH gets killed when DSH dies (that is exactly what happened
' on 2026-11-01 18:53, the verify script died at "before: 7 processes").
' wscript is parented to explorer, so it survives.
Option Explicit
Dim fso, sh, target, args, script
Set fso = CreateObject("Scripting.FileSystemObject")
Set sh = CreateObject("WScript.Shell")
script = "C:\Users\Administrator\Desktop\cyber-avatar\tools\dsh_restart_verify.ps1"
If Not fso.FileExists(script) Then WScript.Quit 1
target = "powershell.exe"
args = "-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File """ & script & """"
sh.Run target & " " & args, 0, False
