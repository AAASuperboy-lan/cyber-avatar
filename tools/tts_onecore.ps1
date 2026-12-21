# OneCore TTS via WinRT, using status polling instead of AsTask. ASCII only. No playback.
$ErrorActionPreference = 'Stop'
$outDir = '<repo>\data\tts'
$text = [System.IO.File]::ReadAllText((Join-Path $outDir 'text.txt'), [System.Text.Encoding]::UTF8).Trim()

[void][Windows.Media.SpeechSynthesis.SpeechSynthesizer, Windows.Media, ContentType = WindowsRuntime]
[void][Windows.Storage.Streams.DataReader, Windows.Storage.Streams, ContentType = WindowsRuntime]

$all = [Windows.Media.SpeechSynthesis.SpeechSynthesizer]::AllVoices
$target = $all | Where-Object { $_.DisplayName -like '*Yaoyao*' } | Select-Object -First 1
if (-not $target) { Write-Output 'Yaoyao not found'; exit 1 }

$synth = New-Object Windows.Media.SpeechSynthesis.SpeechSynthesizer
$synth.Voice = $target

function Wait-Op($op, $timeoutMs = 30000) {
  $sw = [Diagnostics.Stopwatch]::StartNew()
  while ($op.Status -eq 0 -and $sw.ElapsedMilliseconds -lt $timeoutMs) { Start-Sleep -Milliseconds 80 }
  return $op.Status
}

$op = $synth.SynthesizeTextToStreamAsync($text)
$st = Wait-Op $op 30000
Write-Output ("synth status: " + $st)
if ($st -ne 1) { Write-Output 'synth did not complete'; exit 2 }
$stream = $op.GetResults()
Write-Output ("stream size: " + $stream.Size)

$input = $stream.GetInputStreamAt(0)
$reader = New-Object Windows.Storage.Streams.DataReader($input)
$loadOp = $reader.LoadAsync([uint32]$stream.Size)
$st2 = Wait-Op $loadOp 30000
Write-Output ("load status: " + $st2)
$bytes = New-Object byte[] $stream.Size
$reader.ReadBytes($bytes)

$path = Join-Path $outDir 'd_yaoyao.wav'
$net = [System.IO.File]::Create($path)
$net.Write($bytes, 0, $bytes.Length)
$net.Close()
$reader.Dispose()
$len = (New-Object IO.FileInfo $path).Length
Write-Output ('wrote d_yaoyao.wav | ' + $len + ' bytes')
