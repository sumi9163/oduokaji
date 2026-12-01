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
  [DllImport("user32.dll")] public static extern int GetWindowThreadProcessId(IntPtr h, out int pid);
  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int Left, Top, Right, Bottom; }
}
"@
$results = New-Object System.Collections.ArrayList
$cb = [E+Proc]{
  param($h, $l)
  if ([E]::IsWindowVisible($h)) {
    $sb = New-Object System.Text.StringBuilder 512
    [void][E]::GetWindowText($h, $sb, 512)
    $t = $sb.ToString()
    if ($t.Length -gt 0) {
      $r = New-Object E+RECT
      [void][E]::GetWindowRect($h, [ref]$r)
      $procId = 0
      [void][E]::GetWindowThreadProcessId($h, [ref]$procId)
      $pname = (Get-Process -Id $procId -ErrorAction SilentlyContinue).ProcessName
      [void]$results.Add("$t | $pname | $($r.Left),$($r.Top) $($r.Right - $r.Left)x$($r.Bottom - $r.Top)")
    }
  }
  return $true
}
[void][E]::EnumWindows($cb, [IntPtr]::Zero)
$results | ForEach-Object { Write-Output $_ }
