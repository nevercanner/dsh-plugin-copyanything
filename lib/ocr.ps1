param(
  [string]$Image = "",
  [string]$Out = "",
  [string]$Lang = "",
  [double]$Scale = 2.0
)

$ErrorActionPreference = "Stop"
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8

function Resize-Image([string]$src, [string]$dst, [double]$factor) {
  Add-Type -AssemblyName System.Drawing
  $img = [System.Drawing.Image]::FromFile($src)
  $w = [int][Math]::Round($img.Width * $factor)
  $h = [int][Math]::Round($img.Height * $factor)
  $bmp = New-Object System.Drawing.Bitmap $w, $h
  $g = [System.Drawing.Graphics]::FromImage($bmp)
  $g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
  $g.DrawImage($img, 0, 0, $w, $h)
  $g.Dispose(); $img.Dispose()
  $bmp.Save($dst, [System.Drawing.Imaging.ImageFormat]::Png)
  $bmp.Dispose()
}

Add-Type -AssemblyName System.Runtime.WindowsRuntime
$rtMethods = [System.WindowsRuntimeSystemExtensions].GetMethods()
$asTaskGeneric = $rtMethods | Where-Object {
  if ($_.Name -ne 'AsTask') { return $false }
  if (-not $_.IsGenericMethodDefinition) { return $false }
  if ($_.GetGenericArguments().Length -ne 1) { return $false }
  if ($_.GetParameters().Length -ne 1) { return $false }
  return ($_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1')
} | Select-Object -First 1
if ($null -eq $asTaskGeneric) { [Console]::Error.WriteLine('cannot resolve AsTask overload'); exit 8 }

function Await($WinRtTask, $ResultType) {
  $asTask = $asTaskGeneric.MakeGenericMethod($ResultType)
  $netTask = $asTask.Invoke($null, @($WinRtTask))
  if (-not $netTask.Wait(30000)) { throw ("WinRT operation timed out: " + $ResultType.FullName) }
  if ($netTask.IsFaulted) { throw ("WinRT operation failed: " + $netTask.Exception.InnerException.Message) }
  return $netTask.Result
}

[Windows.Media.Ocr.OcrEngine, Windows.Media, ContentType=WindowsRuntime] | Out-Null
[Windows.Graphics.Imaging.BitmapDecoder, Windows.Graphics, ContentType=WindowsRuntime] | Out-Null
[Windows.Storage.StorageFile, Windows.Storage, ContentType=WindowsRuntime] | Out-Null
[Windows.Globalization.Language, Windows.Globalization, ContentType=WindowsRuntime] | Out-Null

$available = @([Windows.Media.Ocr.OcrEngine]::AvailableRecognizerLanguages | ForEach-Object { $_.LanguageTag })
if ([string]::IsNullOrWhiteSpace($Image)) { Write-Error "no -Image given"; exit 3 }
if (-not (Test-Path $Image)) { Write-Error "image not found: $Image"; exit 4 }
$Image = (Resolve-Path -LiteralPath $Image).Path

$work = $Image
if ($Scale -gt 1.01) {
  $work = [System.IO.Path]::ChangeExtension($Image, ".up.png")
  Resize-Image $Image $work $Scale
}

$engine = $null
$candidates = @()
if (-not [string]::IsNullOrWhiteSpace($Lang)) {
  $candidates += $Lang
  if ($Lang -match '^([a-zA-Z]{2,3})-') { $candidates += $Matches[1] }
}
$candidates += @('zh-Hans-CN', 'zh-Hans', 'zh-CN', 'zh', 'en-US', 'en')
try { $engine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromUserProfileLanguages() } catch { $engine = $null }
if ($engine -and $available -contains $engine.RecognizerLanguage.LanguageTag -and [string]::IsNullOrWhiteSpace($Lang)) { } else { $engine = $null }
foreach ($tag in $candidates) {
  if ($engine) { break }
  if (-not ($available -contains $tag)) { continue }
  try { $engine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromLanguage((New-Object Windows.Globalization.Language $tag)) } catch { $engine = $null }
}
if (-not $engine -and $available.Count -gt 0) {
  try { $engine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromLanguage((New-Object Windows.Globalization.Language $available[0])) } catch { $engine = $null }
}
if (-not $engine) {
  Write-Error ("no OCR engine available; installed languages: " + ($available -join ","))
  exit 5
}

$file = Await ([Windows.Storage.StorageFile]::GetFileFromPathAsync($work)) ([Windows.Storage.StorageFile])
$stream = Await ($file.OpenAsync([Windows.Storage.FileAccessMode]::Read)) ([Windows.Storage.Streams.IRandomAccessStream])
$decoder = Await ([Windows.Graphics.Imaging.BitmapDecoder]::CreateAsync($stream)) ([Windows.Graphics.Imaging.BitmapDecoder])
$bitmap = Await ($decoder.GetSoftwareBitmapAsync()) ([Windows.Graphics.Imaging.SoftwareBitmap])

if ($bitmap.PixelWidth -gt 6000 -or $bitmap.PixelHeight -gt 6000) {
  Write-Error ("image too large for OCR: " + $bitmap.PixelWidth + "x" + $bitmap.PixelHeight)
  exit 6
}

$result = Await ($engine.RecognizeAsync($bitmap)) ([Windows.Media.Ocr.OcrResult])


# Windows OCR inserts spaces between CJK glyphs; remove them for clean copy.
function Clean-OcrText([string]$t) {
  if ([string]::IsNullOrEmpty($t)) { return $t }
  $cjk = [char]0x4E00..[char]0x9FFF
  $t = [regex]::Replace($t, '(?<=[\u4E00-\u9FFF\u3000-\u303F\uFF00-\uFFEF]) (?=[\u4E00-\u9FFF\u3000-\u303F\uFF00-\uFFEF])', '')
  return $t
}

$lines = @()
foreach ($line in $result.Lines) {
  $words = @()
  foreach ($w in $line.Words) {
    $r = $w.BoundingRect
    $words += [ordered]@{
      text = $w.Text
      x = [Math]::Round(($r.X / $Scale), 1, [MidpointRounding]::AwayFromZero)
      y = [Math]::Round(($r.Y / $Scale), 1, [MidpointRounding]::AwayFromZero)
      w = [Math]::Round(($r.Width / $Scale), 1, [MidpointRounding]::AwayFromZero)
      h = [Math]::Round(($r.Height / $Scale), 1, [MidpointRounding]::AwayFromZero)
    }
  }
  $lines += [ordered]@{ text = (Clean-OcrText $line.Text); words = $words }
}

$payload = [ordered]@{
  ok         = $true
  engine     = "windows-ocr"
  language   = $engine.RecognizerLanguage.LanguageTag
  languages  = $available
  requested  = $Lang
  scale      = $Scale
  image      = $Image
  text       = (Clean-OcrText $result.Text)
  lines      = $lines
  lineCount  = $lines.Count
  capturedAt = (Get-Date).ToString("o")
}

if ([string]::IsNullOrWhiteSpace($Out)) { $Out = [System.IO.Path]::ChangeExtension($Image, ".ocr.json") }
$json = $payload | ConvertTo-Json -Depth 8 -Compress
[System.IO.File]::WriteAllText($Out, $json, (New-Object System.Text.UTF8Encoding($false)))
Write-Output $Out
