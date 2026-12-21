# Full-screen screenshot for diagnosing the panel (ASCII only)
Add-Type -AssemblyName System.Windows.Forms, System.Drawing
$dir = '<repo>\data\screenshots'
New-Item -ItemType Directory -Force -Path $dir | Out-Null
$b = [System.Windows.Forms.Screen]::PrimaryScreen.Bounds
$bmp = New-Object System.Drawing.Bitmap $b.Width, $b.Height
$g = [System.Drawing.Graphics]::FromImage($bmp)
$g.CopyFromScreen($b.X, $b.Y, 0, 0, $bmp.Size)
$out = Join-Path $dir 'panel_diag.png'
$bmp.Save($out, [System.Drawing.Imaging.ImageFormat]::Png)
$g.Dispose(); $bmp.Dispose()
Write-Output ('saved ' + $out + ' ' + $b.Width + 'x' + $b.Height)
