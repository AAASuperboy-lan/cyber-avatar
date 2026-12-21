' 支援服务总看门（2026-10-30）：独立进程，不属于任何会话/终端，开机自启也用它
' 每 20 秒体检：8099 后台 / 8123 serve / 皮套取帧页 / 悬浮壳（永远正好 1 个）
Option Explicit
Dim fso, sh, root, cmd
Set fso = CreateObject("Scripting.FileSystemObject")
Set sh = CreateObject("WScript.Shell")
root = fso.GetParentFolderName(fso.GetParentFolderName(WScript.ScriptFullName))
sh.CurrentDirectory = root
cmd = "cmd /c cd /d """ & root & """ && node tools\services_watch.mjs"
sh.Run cmd, 0, False
