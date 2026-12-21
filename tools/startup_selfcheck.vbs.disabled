' 开机自检启动器（2026-10-31）：调 tools/startup_selfcheck.ps1，把 NapCat 拉起来并写报告
Option Explicit
Dim fso, sh, root, cmd
Set fso = CreateObject("Scripting.FileSystemObject")
Set sh = CreateObject("WScript.Shell")
root = fso.GetParentFolderName(fso.GetParentFolderName(WScript.ScriptFullName))
sh.CurrentDirectory = root
cmd = "powershell -NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File """ & root & "\tools\startup_selfcheck.ps1"""
sh.Run cmd, 0, False
