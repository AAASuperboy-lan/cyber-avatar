# Generate loli sample with the newly registered child voice (Microsoft Yaoyao). ASCII only. No playback.
$ErrorActionPreference = 'Stop'
$outDir = '<repo>\data\tts'
$text = [System.IO.File]::ReadAllText((Join-Path $outDir 'text.txt'), [System.Text.Encoding]::UTF8).Trim()
Add-Type -AssemblyName System.Speech
$sp = New-Object System.Speech.Synthesis.SpeechSynthesizer

function Gen($file, $voice, $rate, $ssml) {
  $path = Join-Path $outDir $file
  if (Test-Path $path) { Remove-Item $path -Force }
  $sp.SelectVoice($voice)
  $sp.Rate = $rate
  $sp.SetOutputToWaveFile($path)
  if ($ssml) { $sp.SpeakSsml($ssml) } else { $sp.Speak($text) }
  $sp.SetOutputToNull()
  if (Test-Path $path) {
    $len = (New-Object IO.FileInfo $path).Length
    Write-Output ("  {0} | {1} KB" -f $file, [int]($len / 1024))
  } else { Write-Output ("  FAILED " + $file) }
}

Write-Output '=== Yaoyao 原声 ==='
Gen 'e_yaoyao.wav' 'Microsoft Yaoyao' 0 $null

Write-Output '=== Yaoyao + 语速 +10%，音高 +15% ==='
$ssml = '<speak version="1.0" xmlns="http://www.w3.org/2001/10/synthesis" xml:lang="zh-CN"><prosody pitch="+15%" rate="+10%"><voice name="Microsoft Yaoyao">{0}</voice></prosody></speak>' -f $text
Gen 'f_yaoyao_loli.wav' 'Microsoft Yaoyao' 0 $ssml

$sp.Dispose()
Write-Output ''
Get-ChildItem $outDir -Filter '*.wav' | Select-Object Name, @{n = 'KB'; e = { [int]($_.Length / 1024) } } | Format-Table -AutoSize
