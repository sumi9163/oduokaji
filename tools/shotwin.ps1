param([string]$title, [string]$out)
Add-Type -AssemblyName System.Windows.Forms,System.Drawing
Add-Type @"
using System;
using System.Text;
using System.Runtime.InteropServices;
public class E {
  public delegate bool Proc(IntPtr h, IntPtr l);
  [DllImport("user32.dll")] public static extern bool EnumWindows(Proc p, IntPtr l);
  [DllImport("user32.dll")] public static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out RECT r);
  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int Left, Top, Right, Bottom; }
}
"@
$found = $null
$cb = [E+Proc]{
  param($h, $l)
  if ([E]::IsWindowVisible($h)) {
    $sb = New-Object System.Text.StringBuilder 512
    [void][E]::GetWindowText($h, $sb, 512)
    if ($sb.ToString() -eq $title) {
      $r = New-Object E+RECT
      [void][E]::GetWindowRect($h, [ref]$r)
      $script:found = @{ L = $r.Left; T = $r.Top; W = $r.Right - $r.Left; H = $r.Bottom - $r.Top }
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
