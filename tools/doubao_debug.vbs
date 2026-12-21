' tools/doubao_debug.vbs -- start Doubao desktop with a CDP debug port
' (ASCII only: wscript parses VBS as ANSI, Chinese would break it)
' Usage: explorer.exe "tools\doubao_debug.vbs"
' Doubao is Chromium-based, so with --remote-debugging-port we can drive it via CDP:
'   * Page.captureScreenshot  -> see its UI
'   * DOM.setFileInputFiles / clipboard paste -> hand it an image
'   * Runtime.evaluate -> read the ANSWER TEXT out of the DOM (no OCR needed)
Option Explicit
Dim fso, sh, exe, cmd, logFile, root
Set fso = CreateObject("Scripting.FileSystemObject")
Set sh = CreateObject("WScript.Shell")
root = fso.GetParentFolderName(fso.GetParentFolderName(WScript.ScriptFullName))
exe = sh.ExpandEnvironmentStrings("%LOCALAPPDATA%") & "\Doubao\Application\app\Doubao.exe"
On Error Resume Next
Set logFile = fso.OpenTextFile(root & "\data\doubao_debug.log", 8, True)
logFile.WriteLine Now & " start: " & exe & " exists=" & fso.FileExists(exe)
On Error GoTo 0
If Not fso.FileExists(exe) Then WScript.Quit 3
cmd = """" & exe & """ --remote-debugging-port=9333 --remote-allow-origins=*"
On Error Resume Next
sh.Run cmd, 1, False
On Error GoTo 0
On Error Resume Next
logFile.WriteLine Now & " launched, err=" & Err.Number & " " & Err.Description
logFile.Close
On Error GoTo 0
