' 取帧页窗口守护启动器（2026-10-31）：被最小化就恢复，避免 Chromium 冻结渲染
Option Explicit
Dim fso, sh, root, cmd
Set fso = CreateObject("Scripting.FileSystemObject")
Set sh = CreateObject("WScript.Shell")
root = fso.GetParentFolderName(fso.GetParentFolderName(WScript.ScriptFullName))
sh.CurrentDirectory = root
cmd = "cmd /c cd /d """ & root & """ && node --max-old-space-size=64 tools\pet_window_guard.mjs"
sh.Run cmd, 0, False
