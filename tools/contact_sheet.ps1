# NEON DODGE - promo contact sheet (20 screenshots with language/orientation captions).
# Usage: powershell -ExecutionPolicy Bypass -File tools/contact_sheet.ps1
Add-Type -AssemblyName System.Drawing

$root = Split-Path -Parent $PSScriptRoot
$shotDir = Join-Path $root 'screenshot'
$outFile = Join-Path $shotDir 'CONTACT-SHEET.png'

$rows = @(
  @{ orient = 'desktop'; lang = 'ru'; label = 'DESKTOP RU - 1920x1080' },
  @{ orient = 'desktop'; lang = 'en'; label = 'DESKTOP EN - 1920x1080' },
  @{ orient = 'mobile';  lang = 'ru'; label = 'MOBILE RU - 1080x1920' },
  @{ orient = 'mobile';  lang = 'en'; label = 'MOBILE EN - 1080x1920' }
)
$frames = @(
  @{ file = '01-main-menu.png';        cap = '01 Main menu' },
  @{ file = '02-gameplay.png';         cap = '02 Gameplay' },
  @{ file = '03-gameplay-hazards.png'; cap = '03 Hazards' },
  @{ file = '04-gameplay-energy.png';  cap = '04 Energy & combo' },
  @{ file = '05-game-over.png';        cap = '05 Game over' }
)

$margin = 40
$cellW = 400
$gapX = 16
$rowGap = 26
$headerH = 84
$capH = 34
$thumbDesktopW = 384; $thumbDesktopH = 216
$thumbMobileH = 356

$totalW = $margin * 2 + $cellW * 5 + $gapX * 4
$totalH = $headerH + 18
foreach ($r in $rows) {
  if ($r.orient -eq 'desktop') { $totalH += 22 + $thumbDesktopH + $capH + $rowGap } else { $totalH += 22 + $thumbMobileH + $capH + $rowGap }
}
$totalH += 30

$bmp = New-Object System.Drawing.Bitmap($totalW, $totalH)
$g = [System.Drawing.Graphics]::FromImage($bmp)
$g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias
$g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
$g.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::HighQuality
$g.TextRenderingHint = [System.Drawing.Text.TextRenderingHint]::ClearTypeGridFit

$bg = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::FromArgb(10, 14, 26))
$g.FillRectangle($bg, 0, 0, $totalW, $totalH)

$fontTitle = New-Object System.Drawing.Font('Segoe UI', 30, [System.Drawing.FontStyle]::Bold)
$fontSub = New-Object System.Drawing.Font('Segoe UI', 13, [System.Drawing.FontStyle]::Regular)
$fontRow = New-Object System.Drawing.Font('Segoe UI', 14, [System.Drawing.FontStyle]::Bold)
$fontCap = New-Object System.Drawing.Font('Segoe UI', 12, [System.Drawing.FontStyle]::Regular)
$cyan = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::FromArgb(0, 245, 255))
$magenta = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::FromArgb(255, 43, 214))
$white = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::FromArgb(234, 246, 255))
$muted = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::FromArgb(150, 170, 190))
$linePen = New-Object System.Drawing.Pen([System.Drawing.Color]::FromArgb(40, 70, 100), 2)
$cellPen = New-Object System.Drawing.Pen([System.Drawing.Color]::FromArgb(50, 90, 130), 1)

$g.DrawString('NEON DODGE', $fontTitle, $cyan, $margin, 16)
$g.DrawString('PROMO KIT  -  20 SCREENSHOTS  -  DESKTOP 1920x1080 / MOBILE 1080x1920  -  RU / EN', $fontSub, $white, $margin + 300, 38)
$g.DrawLine($linePen, $margin, $headerH - 10, $totalW - $margin, $headerH - 10)

$y = $headerH
foreach ($r in $rows) {
  $thumbH = if ($r.orient -eq 'desktop') { $thumbDesktopH } else { $thumbMobileH }
  $g.DrawString($r.label, $fontRow, $(if ($r.lang -eq 'ru') { $magenta } else { $cyan }), $margin, $y - 2)
  $rowTop = $y + 22
  for ($i = 0; $i -lt $frames.Count; $i++) {
    $path = Join-Path (Join-Path (Join-Path $shotDir $r.orient) $r.lang) $frames[$i].file
    $cellX = $margin + $i * ($cellW + $gapX)
    $cellY = $rowTop
    $cellH = $thumbH + $capH
    $g.FillRectangle((New-Object System.Drawing.SolidBrush([System.Drawing.Color]::FromArgb(16, 22, 40))), $cellX, $cellY, $cellW, $cellH)
    $g.DrawRectangle($cellPen, $cellX, $cellY, $cellW, $cellH)
    if (Test-Path $path) {
      $img = [System.Drawing.Image]::FromFile($path)
      $tw = $cellW - 16; $th = [int]($tw * $img.Height / $img.Width)
      if ($th -gt $thumbH - 8) { $th = $thumbH - 8; $tw = [int]($th * $img.Width / $img.Height) }
      $tx = $cellX + [int](($cellW - $tw) / 2)
      $ty = $cellY + [int](($thumbH - $th) / 2) + 4
      $g.DrawImage($img, $tx, $ty, $tw, $th)
      $img.Dispose()
    } else {
      $g.DrawString('MISSING', $fontCap, $magenta, $cellX + 12, $cellY + 12)
    }
    $g.DrawString($frames[$i].cap, $fontCap, $white, $cellX + 8, $cellY + $thumbH + 8)
    $g.DrawString($r.lang.ToUpper() + ' / ' + $r.orient.ToUpper(), $fontCap, $muted, $cellX + $cellW - 120, $cellY + $thumbH + 8)
  }
  $y = $rowTop + $thumbH + $capH + $rowGap
}

$g.DrawString('Captured from the real production build (dist-unpacked) via tools/promo_kit.js  -  headless Chromium + in-game autopilot', $fontSub, $muted, $margin, $totalH - 26)

$bmp.Save($outFile, [System.Drawing.Imaging.ImageFormat]::Png)
$g.Dispose()
$bmp.Dispose()
Write-Output ("saved " + $outFile + " (" + $totalW + "x" + $totalH + ")")