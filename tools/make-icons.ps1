# Draws the app icon (steel-blue and bronze bars on slate) as PNGs for the PWA manifest and iOS.
# Run once from the project folder: powershell -File tools/make-icons.ps1
Add-Type -AssemblyName System.Drawing
function RoundRect([System.Drawing.Graphics]$g, $brush, $pen, [float]$x, [float]$y, [float]$w, [float]$h, [float]$r) {
  $p = New-Object System.Drawing.Drawing2D.GraphicsPath
  $d = $r * 2
  $p.AddArc($x, $y, $d, $d, 180, 90); $p.AddArc($x + $w - $d, $y, $d, $d, 270, 90)
  $p.AddArc($x + $w - $d, $y + $h - $d, $d, $d, 0, 90); $p.AddArc($x, $y + $h - $d, $d, $d, 90, 90); $p.CloseFigure()
  if ($brush) { $g.FillPath($brush, $p) }
  if ($pen) { $g.DrawPath($pen, $p) }
}
function Icon([int]$size, [string]$out, [bool]$rounded) {
  $bmp = New-Object System.Drawing.Bitmap $size, $size
  $g = [System.Drawing.Graphics]::FromImage($bmp)
  $g.SmoothingMode = 'AntiAlias'
  $s = $size / 512.0
  $bg = New-Object System.Drawing.SolidBrush ([System.Drawing.Color]::FromArgb(255, 32, 35, 41))
  if ($rounded) { RoundRect $g $bg $null 0 0 $size $size (112 * $s) } else { $g.FillRectangle($bg, 0, 0, $size, $size) }
  RoundRect $g (New-Object System.Drawing.SolidBrush ([System.Drawing.Color]::FromArgb(255, 79, 115, 168))) $null (136 * $s) (176 * $s) (88 * $s) (200 * $s) (14 * $s)
  $pen = New-Object System.Drawing.Pen ([System.Drawing.Color]::FromArgb(255, 221, 176, 124)), (8 * $s)
  RoundRect $g (New-Object System.Drawing.SolidBrush ([System.Drawing.Color]::FromArgb(255, 125, 97, 69))) $pen (288 * $s) (256 * $s) (88 * $s) (120 * $s) (14 * $s)
  RoundRect $g (New-Object System.Drawing.SolidBrush ([System.Drawing.Color]::FromArgb(255, 165, 171, 181))) $null (112 * $s) (392 * $s) (288 * $s) (12 * $s) (6 * $s)
  $bmp.Save($out, [System.Drawing.Imaging.ImageFormat]::Png)
  $g.Dispose(); $bmp.Dispose()
}
$pub = Join-Path $PSScriptRoot '..\public'
Icon 192 (Join-Path $pub 'icon-192.png') $false
Icon 512 (Join-Path $pub 'icon-512.png') $false
Icon 180 (Join-Path $pub 'apple-touch-icon.png') $false
