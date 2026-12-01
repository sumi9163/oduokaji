param([string]$action, [int]$x, [int]$y)
Add-Type -AssemblyName System.Windows.Forms
Add-Type @"
using System;
using System.Runtime.InteropServices;
public class M {
  [DllImport("user32.dll")] public static extern void mouse_event(uint f, uint dx, uint dy, uint d, int e);
  [DllImport("user32.dll")] public static extern bool SetCursorPos(int x, int y);
}
"@
[M]::SetCursorPos($x, $y)
Start-Sleep -Milliseconds 250
if ($action -eq 'left') {
  [M]::mouse_event(0x0002, 0, 0, 0, 0); Start-Sleep -Milliseconds 60; [M]::mouse_event(0x0004, 0, 0, 0, 0)
} elseif ($action -eq 'right') {
  [M]::mouse_event(0x0008, 0, 0, 0, 0); Start-Sleep -Milliseconds 60; [M]::mouse_event(0x0010, 0, 0, 0, 0)
} elseif ($action -eq 'dbl') {
  [M]::mouse_event(0x0002, 0, 0, 0, 0); Start-Sleep -Milliseconds 40; [M]::mouse_event(0x0004, 0, 0, 0, 0)
  Start-Sleep -Milliseconds 40
  [M]::mouse_event(0x0002, 0, 0, 0, 0); Start-Sleep -Milliseconds 40; [M]::mouse_event(0x0004, 0, 0, 0, 0)
} elseif ($action -eq 'move') {
}
Write-Output "ok $action $x $y"
