# TTS test (2026-10-31) - ASCII only on purpose: Windows PowerShell 5.1 reads .ps1 as ANSI,
# so any Chinese in this file would be mojibake. The Chinese sentence lives in data\tts\text.txt (UTF-8).
# NOTE: generates wav files only. NO playback.
$ErrorActionPreference = 'Stop'
$root = '<repo>'
$outDir = Join-Path $root 'data\tts'
New-Item -ItemType Directory -Force -Path $outDir | Out-Null
$textFile = Join-Path $outDir 'text.txt'
$text = [System.IO.File]::ReadAllText($textFile, [System.Text.Encoding]::UTF8).Trim()

Add-Type -AssemblyName System.Speech
$sp = New-Object System.Speech.Synthesis.SpeechSynthesizer

Write-Output '=== voices ==='
$sp.GetInstalledVoices() | ForEach-Object {
  $i = $_.VoiceInfo
  Write-Output ("- {0} | culture={1} | gender={2} | age={3}" -f $i.Name, $i.Culture, $i.Gender, $i.Age)
}

function Gen($file, $payload, $isSsml) {
  $path = Join-Path $outDir $file
  if (Test-Path $path) { Remove-Item $path -Force }
  $sp.SetOutputToWaveFile($path)
  if ($isSsml) { $sp.SpeakSsml($payload) } else { $sp.Speak($payload) }
  $sp.SetOutputToNull()
  if (Test-Path $path) {
    $len = (New-Object IO.FileInfo $path).Length
    $sec = [math]::Round(($len - 44) / 44100.0, 2)
    Write-Output ("  wrote {0} | {1} bytes | ~{2}s" -f $file, $len, $sec)
  } else {
    Write-Output ("  FAILED {0}" -f $file)
  }
}

Write-Output ''
Write-Output '=== 1) default Huihui (adult female) ==='
$sp.SelectVoice('Microsoft Huihui Desktop')
$sp.Rate = 0
$sp.Volume = 100
Gen 'a_default.wav' $text $false

Write-Output '=== 2) loli attempt: pitch +25%, rate +8% ==='
$ssml = '<speak version="1.0" xmlns="http://www.w3.org/2001/10/synthesis" xml:lang="zh-CN"><prosody pitch="+25%" rate="+8%"><voice name="Microsoft Huihui Desktop">{0}</voice></prosody></speak>' -f $text
Gen 'b_loli25.wav' $ssml $true

Write-Output '=== 3) loli attempt: pitch +40%, rate +12% ==='
$ssml2 = '<speak version="1.0" xmlns="http://www.w3.org/2001/10/synthesis" xml:lang="zh-CN"><prosody pitch="+40%" rate="+12%"><voice name="Microsoft Huihui Desktop">{0}</voice></prosody></speak>' -f $text
Gen 'c_loli40.wav' $ssml2 $true

$sp.Dispose()
Write-Output ''
Write-Output ('done -> ' + $outDir)
