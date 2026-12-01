param([int]$ms = 3000, [int]$step = 40)
Add-Type @"
using System;
using System.Text;
using System.Runtime.InteropServices;
public class T {
  public delegate bool Proc(IntPtr h, IntPtr l);
  [DllImport("user32.dll")] public static extern bool EnumWindows(Proc p, IntPtr l);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out RECT r);
  [DllImport("user32.dll")] public static extern int GetWindowThreadProcessId(IntPtr h, out int pid);
  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int Left, Top, Right, Bottom; }
}
"@
function Get-PetRect {
  $res = $null
  $cb = [T+Proc]{
    param($h, $l)
    if ([T]::IsWindowVisible($h)) {
      $procId = 0
      [void][T]::GetWindowThreadProcessId($h, [ref]$procId)
      $pn = (Get-Process -Id $procId -ErrorAction SilentlyContinue).ProcessName
      if ($pn -eq 'electron') {
        $r = New-Object T+RECT
        [void][T]::GetWindowRect($h, [ref]$r)
        $script:res = @{ X = $r.Left; Y = $r.Top }
      }
    }
    return $true
  }
  [void][T]::EnumWindows($cb, [IntPtr]::Zero)
  return $script:res
}
$sw = [System.Diagnostics.Stopwatch]::StartNew()
$prev = $null
$changes = 0
$samples = 0
$ys = @{}
while ($sw.ElapsedMilliseconds -lt $ms) {
  $r = Get-PetRect
  $samples++
  if ($null -ne $r) {
    $key = "$($r.X),$($r.Y)"
    if ($null -ne $prev -and $key -ne $prev) { $changes++ }
    $prev = $key
    $ys[$key] = $true
  }
  Start-Sleep -Milliseconds $step
}
Write-Output "samples=$samples elapsed=$($sw.ElapsedMilliseconds)ms changes=$changes distinct=$($ys.Count)"
