' tools/autostart_avatar.vbs  -- boot-time launcher for the avatar
' ---------------------------------------------------------------------------
' Installed as a shortcut in the user's Startup folder (runs at every logon).
' ASCII ONLY on purpose: VBScript reads this file as ANSI, so Chinese text or
' emoji here would turn into mojibake (and used to break parsing). The console
' exe name is Chinese, so it is built from code points:
'   0x63A7 0x5236 0x53F0 = the three CJK chars of its name, plus ".exe"
'
' Idempotent: safe to double-click any time. Nothing is started twice.
'   1) NapCat WebSocket port (127.0.0.1:3001) down?  -> run data\tmp\wsl_napcat_start.bat
'      which brings up the CONTAINER line only (WSL napcat-docker -> dockerd ->
'      napcat container) via tools\napcat_container_up.ps1, then waits.
'      2026-10-12: the old Windows-native NapCat (tools\napcat\launch-qqnt.bat,
'      injecting NapCatWinBootHook.dll into QQ.exe) was RETIRED for good - it
'      fought the container over the same port 3001 and the same QQ account.
'      Renaming tools\napcat to tools\napcat.disabled enforces that.
'   2) no "node.exe ... src\index.js" running?       -> run tools\start_bot_hidden.vbs
'   3) console UI not running?                        -> start it (normal window)
' Every step is appended (ASCII) to data\panel_log.txt so the console shows it.
' ---------------------------------------------------------------------------
Option Explicit

Dim fso, sh, root, logPath, consoleName, i, started, onlyCheck, arg

Set fso = CreateObject("Scripting.FileSystemObject")
Set sh = CreateObject("WScript.Shell")
root = fso.GetParentFolderName(fso.GetParentFolderName(WScript.ScriptFullName))
logPath = root & "\data\panel_log.txt"
consoleName = ChrW(&H63A7) & ChrW(&H5236) & ChrW(&H53F0) & ".exe"

' "wscript autostart_avatar.vbs check" = report what WOULD be done, start nothing
onlyCheck = False
For Each arg In WScript.Arguments
  If LCase("" & arg) = "check" Then onlyCheck = True
Next

If onlyCheck Then Note "launcher CHECK mode (nothing will be started)" Else Note "launcher start (root=" & root & ")"

' ---------------- 1) QQ + NapCat ----------------
If PortUp(3001) Then
  Note "NapCat ws 3001 already reachable - skip QQ/NapCat launch"
Else
  If onlyCheck Then
    Note "CHECK: NapCat ws 3001 down -> would run data\tmp\wsl_napcat_start.bat (container line)"
  Else
    Note "NapCat ws 3001 not reachable - running data\tmp\wsl_napcat_start.bat (container line)"
    RunHidden """" & root & "\data\tmp\wsl_napcat_start.bat"""
    started = 0
    For i = 1 To 60
      WScript.Sleep 3000
      If PortUp(3001) Then
        started = i * 3
        Exit For
      End If
    Next
    If started > 0 Then
      Note "NapCat ws 3001 is up after " & started & "s"
    Else
      Note "NapCat ws 3001 still down after 180s - starting the avatar anyway (auto-reconnect every 3s)"
    End If
  End If
End If

' ---------------- 2) the avatar (node) ----------------
Dim botState
botState = ProcRunning("node.exe", "src\index.js")
If botState = 1 Then
  Note "avatar already running - skip"
Else
  If onlyCheck Then
    Note "CHECK: avatar not running (wmi=" & botState & ") -> would run tools\start_bot_hidden.vbs"
  Else
    If botState = -1 Then Note "WMI unavailable, cannot tell if the avatar runs - starting it (single-instance lock will refuse a duplicate)"
    RunHidden "wscript.exe //B //Nologo """ & root & "\tools\start_bot_hidden.vbs"""
    Note "started tools\start_bot_hidden.vbs"
    WScript.Sleep 12000
  End If
End If

' ---------------- 3) console UI (as a floating ball) ----------------
' 2026-09-29: the console now starts as a small always-on-top floating ball (--ball) instead of a
' full window, so logon does not dump a big window on the desktop. Click the ball to expand the
' console; right-click it for the menu. Position + "use ball" live in data\panel_ui.json.
Dim conState
conState = ProcRunning(consoleName, "")
If conState = 1 Then
  Note "console already running - skip"
Else
  If onlyCheck Then
    Note "CHECK: console not running (wmi=" & conState & ") -> would start the console as a floating ball (--ball)"
  Else
    On Error Resume Next
    sh.Run """" & root & "\" & consoleName & """ --ball", 1, False
    If Err.Number <> 0 Then
      Note "failed to start console: " & Err.Description
    Else
      Note "console started as ball (--ball)"
    End If
    On Error GoTo 0
  End If
End If

' ---------------- 4) resident watchdog ----------------
' 2026-09-28: during a self-upgrade restart the new process lost the race with the single-instance
' lock, the old process exited right after, and NOBODY was running for ~10 minutes. The watchdog
' (tools\watchdog.mjs, looped by tools\watchdog_loop.vbs) brings her back and rolls back a broken
' upgrade. A scheduled task would need admin rights here, so it rides on this logon autostart.
Dim wdState
wdState = ProcRunning("wscript.exe", "watchdog_loop")
If wdState = 1 Then
  Note "watchdog already running - skip"
Else
  If onlyCheck Then
    Note "CHECK: watchdog not running (wmi=" & wdState & ") -> would start tools\watchdog_loop.vbs"
  Else
    RunHidden "wscript.exe //B //Nologo """ & root & "\tools\watchdog_loop.vbs"""
    Note "watchdog loop started (every 3 min)"
  End If
End If

Note "launcher done"
WScript.Quit 0

' ===================== helpers =====================

' Append one ASCII line to the panel log (never fails the launcher).
Sub Note(s)
  On Error Resume Next
  Dim f
  Set f = fso.OpenTextFile(logPath, 8, True)
  f.WriteLine "[" & Right("0" & Hour(Now), 2) & ":" & Right("0" & Minute(Now), 2) & ":" & Right("0" & Second(Now), 2) & "] [autostart] " & s
  f.Close
  On Error GoTo 0
End Sub

' Run a command with no visible window.
Sub RunHidden(cmd)
  On Error Resume Next
  sh.Run cmd, 0, False
  On Error GoTo 0
End Sub

' Is anything listening on the local port? (WinHttp transport error => no)
Function PortUp(port)
  Dim req
  PortUp = False
  On Error Resume Next
  Err.Clear
  Set req = CreateObject("WinHttp.WinHttpRequest.5.1")
  If Err.Number = 0 Then
    req.SetTimeouts 800, 800, 800, 800
    req.Open "GET", "http://127.0.0.1:" & port & "/", False
    req.Send
    If Err.Number = 0 Then PortUp = True
  End If
  On Error GoTo 0
End Function

' 1 = running, 0 = not running, -1 = cannot tell (WMI unavailable)
Function ProcRunning(exeName, cmdFragment)
  Dim wmi, list, p, cmd, hit
  ProcRunning = -1
  On Error Resume Next
  Set wmi = GetObject("winmgmts:\\.\root\cimv2")
  If Err.Number <> 0 Then
    On Error GoTo 0
    Exit Function
  End If
  Set list = wmi.ExecQuery("SELECT Name,CommandLine FROM Win32_Process WHERE Name='" & exeName & "'")
  If Err.Number <> 0 Then
    On Error GoTo 0
    Exit Function
  End If
  ProcRunning = 0
  For Each p In list
    hit = True
    If Len(cmdFragment) > 0 Then
      cmd = "" & p.CommandLine
      If InStr(LCase(cmd), LCase(cmdFragment)) = 0 Then hit = False
    End If
    If hit Then ProcRunning = 1
  Next
  On Error GoTo 0
End Function
