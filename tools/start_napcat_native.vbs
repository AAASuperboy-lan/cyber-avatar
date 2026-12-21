' 启动 Windows 原生 NapCat（2026-10-31）：不再依赖 WSL
' 前置：Windows 版 QQNT 已安装并**登录过一次**（NapCat 注入到 QQ 里，QQ 没登录它就不会开 3001）
Option Explicit
Dim fso, sh, cmd
Set fso = CreateObject("Scripting.FileSystemObject")
Set sh = CreateObject("WScript.Shell")
sh.CurrentDirectory = "D:\napcat\shell"
' launcher-user.bat 会自己从注册表找 QQ 路径并注入；输出写到项目日志里
cmd = "cmd /c cd /d D:\napcat\shell && launcher-user.bat >> C:\Users\Administrator\Desktop\cyber-avatar\data\tmp\napcat_native.log 2>&1"
sh.Run cmd, 0, False
