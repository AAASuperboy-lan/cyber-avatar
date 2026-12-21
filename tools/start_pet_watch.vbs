' 皮套监工开机自启（2026-10-25）：双击即可/或放启动文件夹
' 它每 10 秒体检：seq 30 秒不动 或 queued >= 10 → 判"半死"，自动重开取帧页并收敛到 1 个壳
Option Explicit
Dim fso, sh, root, cmd
Set fso = CreateObject("Scripting.FileSystemObject")
Set sh = CreateObject("WScript.Shell")
root = fso.GetParentFolderName(fso.GetParentFolderName(WScript.ScriptFullName))
sh.CurrentDirectory = root
cmd = "cmd /c cd /d """ & root & """ && node tools\pet_watch.mjs"
sh.Run cmd, 0, False
