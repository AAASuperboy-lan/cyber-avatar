# Analyse the frame PNG: alpha bounding box + whether content touches the edges (= clipped)
Add-Type -AssemblyName System.Drawing
$path = '<repo>\data\tmp\frame_now.png'
$bmp = New-Object System.Drawing.Bitmap($path)
$w = $bmp.Width; $h = $bmp.Height
$minX = $w; $minY = $h; $maxX = -1; $maxY = -1
$step = 1
for ($y = 0; $y -lt $h; $y += $step) {
  for ($x = 0; $x -lt $w; $x += $step) {
    $p = $bmp.GetPixel($x, $y)
    if ($p.A -gt 8) {
      if ($x -lt $minX) { $minX = $x }
      if ($x -gt $maxX) { $maxX = $x }
      if ($y -lt $minY) { $minY = $y }
      if ($y -gt $maxY) { $maxY = $y }
    }
  }
}
Write-Output ("size " + $w + "x" + $h)
Write-Output ("alpha bbox x=" + $minX + ".." + $maxX + " y=" + $minY + ".." + $maxY)
Write-Output ("touches left=" + ($minX -le 1) + " right=" + ($maxX -ge $w - 2) + " top=" + ($minY -le 1) + " bottom=" + ($maxY -ge $h - 2))
# sample a few edge rows/cols: how much opaque
function RowOpaque($y) { $c = 0; for ($x = 0; $x -lt $w; $x += 4) { if ($bmp.GetPixel($x, $y).A -gt 8) { $c++ } }; return $c }
function ColOpaque($x) { $c = 0; for ($y = 0; $y -lt $h; $y += 4) { if ($bmp.GetPixel($x, $y).A -gt 8) { $c++ } }; return $c }
Write-Output ("row0=" + (RowOpaque 0) + " rowLast=" + (RowOpaque ($h - 1)) + " col0=" + (ColOpaque 0) + " colLast=" + (ColOpaque ($w - 1)))
$bmp.Dispose()
