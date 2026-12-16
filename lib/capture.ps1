param(
  [string]$Mode = "window",
  [string]$Out = "",
  [int]$Hwnd = 0,
  [int]$X = 0,
  [int]$Y = 0,
  [int]$W = 0,
  [int]$H = 0,
  [switch]$NoActivatePage
)

$ErrorActionPreference = "Stop"
Add-Type -AssemblyName System.Drawing

# ---- DPI awareness: without this, CopyFromScreen coordinates are virtualized
# ---- on scaled displays and we capture the wrong rectangle.
if (-not ("CACaptureNative" -as [type])) {
  Add-Type -Namespace CACapture -Name Native -MemberDefinition @"
[System.Runtime.InteropServices.DllImport("user32.dll")] public static extern System.IntPtr GetForegroundWindow();
[System.Runtime.InteropServices.DllImport("user32.dll")] public static extern bool GetWindowRect(System.IntPtr hWnd, out RECT lpRect);
[System.Runtime.InteropServices.DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
[System.Runtime.InteropServices.DllImport("user32.dll")] public static extern bool SetForegroundWindow(System.IntPtr hWnd);
[System.Runtime.InteropServices.DllImport("user32.dll")] public static extern bool ShowWindow(System.IntPtr hWnd, int nCmdShow);
[System.Runtime.InteropServices.DllImport("user32.dll")] public static extern bool IsIconic(System.IntPtr hWnd);
[System.Runtime.InteropServices.DllImport("user32.dll")] public static extern int GetWindowLong(System.IntPtr hWnd, int nIndex);
[System.Runtime.InteropServices.DllImport("user32.dll")] public static extern bool PrintWindow(System.IntPtr hWnd, System.IntPtr hdcBlt, uint nFlags);
[System.Runtime.InteropServices.DllImport("user32.dll")] public static extern System.IntPtr GetWindowDC(System.IntPtr hWnd);
[System.Runtime.InteropServices.DllImport("user32.dll")] public static extern int ReleaseDC(System.IntPtr hWnd, System.IntPtr hDC);
[System.Runtime.InteropServices.DllImport("user32.dll")] public static extern int GetSystemMetrics(int nIndex);
[System.Runtime.InteropServices.DllImport("dwmapi.dll")] public static extern int DwmGetWindowAttribute(System.IntPtr hwnd, int attr, out RECT pvAttribute, int cbAttribute);
[System.Runtime.InteropServices.StructLayout(System.Runtime.InteropServices.LayoutKind.Sequential)]
public struct RECT { public int Left; public int Top; public int Right; public int Bottom; }
"@
}
try { [CACapture.Native]::SetProcessDPIAware() | Out-Null } catch { }

function Get-FrameRect([System.IntPtr]$h) {
  # DwmGetWindowAttribute(9 = DWMWA_EXTENDED_FRAME_BOUNDS) excludes the invisible
  # resize border that GetWindowRect includes on Win10/11.
  $r = New-Object CACapture.Native+RECT
  $hr = 0
  try { $hr = [CACapture.Native]::DwmGetWindowAttribute($h, 9, [ref]$r, 16) } catch { $hr = -1 }
  if ($hr -ne 0 -or ($r.Right - $r.Left) -le 0) {
    $r = New-Object CACapture.Native+RECT
    [CACapture.Native]::GetWindowRect($h, [ref]$r) | Out-Null
  }
  return $r
}

function Test-BitmapBlank($bmp) {
  # Sample a coarse grid; PrintWindow returns an all-black frame for some
  # compositors, and we must not hand that to OCR as if it were the page.
  $w = $bmp.Width; $h = $bmp.Height
  $stepX = [Math]::Max(1, [int]($w / 24)); $stepY = [Math]::Max(1, [int]($h / 24))
  $nonBlack = 0; $total = 0
  for ($px = 0; $px -lt $w; $px += $stepX) {
    for ($py = 0; $py -lt $h; $py += $stepY) {
      $c = $bmp.GetPixel($px, $py); $total++
      if ($c.R -gt 12 -or $c.G -gt 12 -or $c.B -gt 12) { $nonBlack++ }
    }
  }
  if ($total -eq 0) { return $true }
  return (($nonBlack / $total) -lt 0.02)
}

$hwndPtr = [System.IntPtr]::Zero
if ($Mode -eq "window") {
  if ($Hwnd -ne 0) { $hwndPtr = [System.IntPtr]::new($Hwnd) } else { $hwndPtr = [CACapture.Native]::GetForegroundWindow() }
  if ($hwndPtr -eq [System.IntPtr]::Zero) { Write-Error "no foreground window"; exit 3 }
  if ([CACapture.Native]::IsIconic($hwndPtr)) { [CACapture.Native]::ShowWindow($hwndPtr, 9) | Out-Null; Start-Sleep -Milliseconds 220 }
  $rect = Get-FrameRect $hwndPtr
  $X = $rect.Left; $Y = $rect.Top
  $W = $rect.Right - $rect.Left; $H = $rect.Bottom - $rect.Top
} elseif ($Mode -eq "screen") {
  $X = 0; $Y = 0
  $W = [CACapture.Native]::GetSystemMetrics(78)   # SM_CXVIRTUALSCREEN
  $H = [CACapture.Native]::GetSystemMetrics(79)   # SM_CYVIRTUALSCREEN
  $X = [CACapture.Native]::GetSystemMetrics(76)   # SM_XVIRTUALSCREEN
  $Y = [CACapture.Native]::GetSystemMetrics(77)   # SM_YVIRTUALSCREEN
} elseif ($Mode -eq "region") {
  if ($W -le 0 -or $H -le 0) { Write-Error "region mode needs -W and -H"; exit 4 }
} else {
  Write-Error "unknown mode '$Mode'"; exit 5
}

if ($W -le 0 -or $H -le 0) { Write-Error "empty capture rect ${W}x${H}"; exit 6 }

$bmp = New-Object System.Drawing.Bitmap $W, $H, ([System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
$g = [System.Drawing.Graphics]::FromImage($bmp)

$captured = $false
if ($Mode -eq "window") {
  # PrintWindow works on occluded windows for most toolkits and never steals focus.
  $hdc = $g.GetHdc()
  try { $ok = [CACapture.Native]::PrintWindow($hwndPtr, $hdc, 2) } finally { $g.ReleaseHdc($hdc) }
  if ($ok -and -not (Test-BitmapBlank $bmp)) { $captured = $true }
  if (-not $captured) {
    if (-not $NoActivatePage) { [CACapture.Native]::SetForegroundWindow($hwndPtr) | Out-Null; Start-Sleep -Milliseconds 180 }
    $g.Clear([System.Drawing.Color]::Black)
    $g.CopyFromScreen($X, $Y, 0, 0, (New-Object System.Drawing.Size $W, $H), [System.Drawing.CopyPixelOperation]::SourceCopy)
    if (-not (Test-BitmapBlank $bmp)) { $captured = $true }
  }
} else {
  $g.CopyFromScreen($X, $Y, 0, 0, (New-Object System.Drawing.Size $W, $H), [System.Drawing.CopyPixelOperation]::SourceCopy)
  $captured = $true
}
$g.Dispose()

if (-not $captured) {
  $bmp.Dispose()
  Write-Error "capture produced a blank frame (protected or hardware-accelerated surface)"
  exit 7
}

if ([string]::IsNullOrWhiteSpace($Out)) {
  $Out = [System.IO.Path]::Combine([System.IO.Path]::GetTempPath(), ("ca-capture-" + [guid]::NewGuid().ToString("N") + ".png"))
}
$dir = [System.IO.Path]::GetDirectoryName($Out)
if ($dir -and -not (Test-Path $dir)) { New-Item -ItemType Directory -Force -Path $dir | Out-Null }
$bmp.Save($Out, [System.Drawing.Imaging.ImageFormat]::Png)
$bmp.Dispose()

$meta = [ordered]@{
  ok      = $true
  path    = $Out
  mode    = $Mode
  x       = $X
  y       = $Y
  width   = $W
  height  = $H
  hwnd    = if ($hwndPtr -eq [System.IntPtr]::Zero) { 0 } else { $hwndPtr.ToInt64() }
}
$metaPath = [System.IO.Path]::ChangeExtension($Out, ".json")
[System.IO.File]::WriteAllText($metaPath, ($meta | ConvertTo-Json -Compress), (New-Object System.Text.UTF8Encoding($false)))
Write-Output $Out
