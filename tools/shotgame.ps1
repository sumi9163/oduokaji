param([string]$out)
Add-Type -AssemblyName System.Windows.Forms,System.Drawing
Add-Type @"
using System;
using System.Text;
using System.Runtime.InteropServices;
public class E {
  public delegate bool Proc(IntPtr h, IntPtr l);
  [DllImport("user32.dll")] public static extern bool EnumWindows(Proc p, IntPtr l);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out RECT r);
  [DllImport("user32.dll")] public static extern int GetWindowThreadProcessId(IntPtr h, out int pid);
  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int Left, Top, Right, Bottom; }
}
"@
$found = $null
$cb = [E+Proc]{
  param($h, $l)
  if ([E]::IsWindowVisible($h)) {
    $procId = 0
    [void][E]::GetWindowThreadProcessId($h, [ref]$procId)
    $pn = (Get-Process -Id $procId -ErrorAction SilentlyContinue).ProcessName
    if ($pn -eq 'electron') {
      $r = New-Object E+RECT
      [void][E]::GetWindowRect($h, [ref]$r)
      $w = $r.Right - $r.Left; $ht = $r.Bottom - $r.Top
      # 游戏窗口固定 380x470
      if ($w -eq 380 -and $ht -eq 470) {
        $script:found = @{ L = $r.Left; T = $r.Top; W = $w; H = $ht }
      }
    }
  }
  return $true
}
[void][E]::EnumWindows($cb, [IntPtr]::Zero)
if ($null -eq $script:found) { Write-Output "NOTFOUND"; exit 1 }
$f = $script:found
$bmp = New-Object System.Drawing.Bitmap $f.W, $f.H
$g = [System.Drawing.Graphics]::FromImage($bmp)
$g.CopyFromScreen($f.L, $f.T, 0, 0, (New-Object System.Drawing.Size $f.W, $f.H))
$bmp.Save($out, [System.Drawing.Imaging.ImageFormat]::Png)
$g.Dispose(); $bmp.Dispose()
Write-Output "$($f.L),$($f.T) $($f.W)x$($f.H)"
