@echo off
REM ASCII helper: run the autostart launcher in CHECK mode (starts nothing).
REM Used to verify WMI/port detection from a non-sandboxed context (launched via explorer).
wscript //B //Nologo "%~dp0autostart_avatar.vbs" check
