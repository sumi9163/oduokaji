param([string]$title = "Pak Buddy")
# 把某个标题的窗口拉到前台。
# 桌宠的右键菜单是系统原生菜单，窗口不在前台时点不出来，测的时候得先调这个。
#
# 注意：Windows 有「前台锁定」，光调 SetForegroundWindow 有时候不生效。
# 这里用 AttachThreadInput 把当前线程的输入队列接到前台窗口的线程上，
# 再接过去，才能稳定抢到前台。

Add-Type @"
using System;
using System.Text;
using System.Collections.Generic;
using System.Runtime.InteropServices;
public class FocusWin {
  public delegate bool Proc(IntPtr h, IntPtr l);
  [DllImport("user32.dll")] public static extern bool EnumWindows(Proc p, IntPtr l);
  [DllImport("user32.dll")] public static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h, int c);
  [DllImport("user32.dll")] public static extern bool BringWindowToTop(IntPtr h);
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, IntPtr pid);
  [DllImport("user32.dll")] public static extern bool AttachThreadInput(uint a, uint b, bool attach);
  [DllImport("kernel32.dll")] public static extern uint GetCurrentThreadId();

  public static List<IntPtr> Find(string title) {
    var hits = new List<IntPtr>();
    EnumWindows(delegate(IntPtr h, IntPtr l) {
      if (!IsWindowVisible(h)) return true;
      var sb = new StringBuilder(512);
      GetWindowText(h, sb, 512);
      if (sb.ToString() == title) hits.Add(h);
      return true;
    }, IntPtr.Zero);
    return hits;
  }

  public static bool Focus(IntPtr h) {
    var fg = GetForegroundWindow();
    uint me = GetCurrentThreadId();
    uint fgThread = fg == IntPtr.Zero ? 0 : GetWindowThreadProcessId(fg, IntPtr.Zero);
    uint targetThread = GetWindowThreadProcessId(h, IntPtr.Zero);

    bool a1 = fgThread != 0 && AttachThreadInput(me, fgThread, true);
    bool a2 = targetThread != 0 && AttachThreadInput(me, targetThread, true);

    ShowWindow(h, 5);
    BringWindowToTop(h);
    SetForegroundWindow(h);

    if (a2) AttachThreadInput(me, targetThread, false);
    if (a1) AttachThreadInput(me, fgThread, false);
    return GetForegroundWindow() == h;
  }
}
"@

$hits = [FocusWin]::Find($title)
if ($hits.Count -eq 0) { Write-Output "notfound"; exit 1 }

if ([FocusWin]::Focus($hits[0])) { Write-Output "focused" }
else { Write-Output "foreground-failed"; exit 1 }
