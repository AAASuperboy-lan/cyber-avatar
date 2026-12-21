' 启动 NapCat（2026-10-31）：WSL 发行版 napcat-docker → dockerd → napcat 容器
' 为什么单独一个脚本：NapCat 跑在 WSL 里，重启电脑后它不会自己起来（发行版是 Stopped），
'   必须有人把 WSL + docker + 容器依次拉一遍。总看门 20 秒一轮会调这个脚本（见 services_watch.mjs）。
Option Explicit
Dim fso, sh, root, cmd
Set fso = CreateObject("Scripting.FileSystemObject")
Set sh = CreateObject("WScript.Shell")
root = fso.GetParentFolderName(fso.GetParentFolderName(WScript.ScriptFullName))
sh.CurrentDirectory = root
' WSL 里的路径（脚本本身放在项目 data\tmp 里，通过 /mnt/c 访问）
cmd = "cmd /c wsl -d napcat-docker -e sh /mnt/c/Users/Administrator/Desktop/cyber-avatar/data/tmp/napcat_boot.sh"
sh.Run cmd, 0, False
