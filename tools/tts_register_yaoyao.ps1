# Copy the OneCore Yaoyao voice token into the SAPI5 registry so System.Speech can use it.
# Windows built-in child voice (Microsoft Yaoyao, zh-CN, female child) only exists under Speech_OneCore.
# Reversible: we remember the exact key we create and can delete it.
$ErrorActionPreference = 'Stop'
$src = 'HKLM:\SOFTWARE\Microsoft\Speech_OneCore\Voices\Tokens'
$dst = 'HKLM:\SOFTWARE\Microsoft\Speech\Voices\Tokens'

$tokens = Get-ChildItem $src -ErrorAction SilentlyContinue
$pick = $null
foreach ($t in $tokens) {
  $name = (Get-ItemProperty $t.PSPath).'(default)'
  if ($name -like '*Yaoyao*') { $pick = $t; break }
}
if (-not $pick) { Write-Output 'Yaoyao token not found under Speech_OneCore'; exit 1 }
Write-Output ('source token: ' + $pick.PSChildName + ' -> ' + (Get-ItemProperty $pick.PSPath).'(default)')

$newName = $pick.PSChildName
$newPath = Join-Path $dst $newName
if (Test-Path $newPath) {
  Write-Output 'already copied'
} else {
  try {
    Copy-Item -Path $pick.PSPath -Destination $newPath -Recurse -Force -ErrorAction Stop
    Write-Output ('copied to ' + $newPath)
  } catch {
    Write-Output ('copy failed: ' + $_.Exception.Message)
    exit 2
  }
}

# SAPI5 requires a "Vendor" attribute to show up in some paths; add if missing
try {
  $attrPath = Join-Path $newPath 'Attributes'
  $props = Get-ItemProperty $attrPath -ErrorAction SilentlyContinue
  if (-not ($props.PSObject.Properties.Name -contains 'Vendor')) {
    New-ItemProperty -Path $attrPath -Name 'Vendor' -Value 'Microsoft' -PropertyType String -Force | Out-Null
    Write-Output 'added Vendor attribute'
  } else {
    Write-Output 'Vendor already present'
  }
} catch { Write-Output ('attr fix skipped: ' + $_.Exception.Message) }

# verify via System.Speech
Add-Type -AssemblyName System.Speech
$sp = New-Object System.Speech.Synthesis.SpeechSynthesizer
Write-Output '=== System.Speech voices now ==='
$sp.GetInstalledVoices() | ForEach-Object { Write-Output ('- ' + $_.VoiceInfo.Name + ' | ' + $_.VoiceInfo.Culture + ' | ' + $_.VoiceInfo.Gender + ' | ' + $_.VoiceInfo.Age) }
$sp.Dispose()
