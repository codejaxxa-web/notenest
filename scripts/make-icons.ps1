Add-Type -AssemblyName System.Drawing

$root = Split-Path -Parent $PSScriptRoot
$srcPath = Join-Path $root 'branding\logo.png'
$outDir = Join-Path $root 'static'
New-Item -ItemType Directory -Force -Path $outDir | Out-Null

$src = [System.Drawing.Bitmap]::FromFile((Resolve-Path $srcPath).Path)
$w = $src.Width
$h = $src.Height
$rect = New-Object System.Drawing.Rectangle 0, 0, $w, $h
$data = $src.LockBits($rect, [System.Drawing.Imaging.ImageLockMode]::ReadWrite, [System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
$bytes = New-Object byte[] ($data.Stride * $h)
[System.Runtime.InteropServices.Marshal]::Copy($data.Scan0, $bytes, 0, $bytes.Length)

for ($y = 0; $y -lt $h; $y++) {
	$row = $y * $data.Stride
	for ($x = 0; $x -lt $w; $x++) {
		$i = $row + ($x * 4)
		$b = $bytes[$i]
		$g = $bytes[$i + 1]
		$r = $bytes[$i + 2]
		$a = $bytes[$i + 3]
		$min = [Math]::Min($r, [Math]::Min($g, $b))
		$alpha = [Math]::Max(0, [Math]::Min(255, (255 - $min) * 3))
		$bytes[$i + 3] = [byte](($a * $alpha) / 255)
	}
}

[System.Runtime.InteropServices.Marshal]::Copy($bytes, 0, $data.Scan0, $bytes.Length)
$src.UnlockBits($data)

function New-NoteNestIcon([int]$size, [string]$name) {
	$bmp = New-Object System.Drawing.Bitmap $size, $size
	$g = [System.Drawing.Graphics]::FromImage($bmp)
	$g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::HighQuality
	$g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
	$g.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::HighQuality
	$bg = New-Object System.Drawing.SolidBrush ([System.Drawing.ColorTranslator]::FromHtml('#17110b'))
	$g.FillRectangle($bg, 0, 0, $size, $size)
	$inner = [int]($size * 0.72)
	$x = [int](($size - $inner) / 2)
	$dest = New-Object System.Drawing.Rectangle $x, $x, $inner, $inner
	$g.DrawImage($src, $dest)
	$path = Join-Path $outDir $name
	$bmp.Save($path, [System.Drawing.Imaging.ImageFormat]::Png)
	$g.Dispose()
	$bmp.Dispose()
	$bg.Dispose()
}

New-NoteNestIcon 180 'icon-180.png'
New-NoteNestIcon 192 'icon-192.png'
New-NoteNestIcon 512 'icon-512.png'
New-NoteNestIcon 1024 'icon-1024.png'
$src.Dispose()

Copy-Item (Join-Path $root 'branding\logo.png') (Join-Path $outDir 'logo.png') -Force
if (Test-Path (Join-Path $root 'build\favicon.png')) {
	Copy-Item (Join-Path $root 'build\favicon.png') (Join-Path $outDir 'favicon.png') -Force
}
Get-ChildItem $outDir | Select-Object Name, Length
