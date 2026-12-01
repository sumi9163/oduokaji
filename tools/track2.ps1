param([int]$ms = 3000)
Add-Type @"
using System;
using System.Text;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Diagnostics;
public class T2 {
  public delegate bool Proc(IntPtr h, IntPtr l);
  [DllImport("user32.dll")] public static extern bool EnumWindows(Proc p, IntPtr l);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out RECT r);
  [DllImport("user32.dll")] public static extern int GetWindowThreadProcessId(IntPtr h, out int pid);
  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int Left, Top, Right, Bottom; }

  static IntPtr found;
  static bool Cb(IntPtr h, IntPtr l) {
    if (IsWindowVisible(h)) {
      int pid = 0;
      GetWindowThreadProcessId(h, out pid);
      try {
        if (Process.GetProcessById(pid).ProcessName == "electron") {
          RECT r; GetWindowRect(h, out r);
          if (r.Right - r.Left == 260) found = h;
        }
      } catch {}
    }
    return true;
  }

  public static string Run(int ms) {
    var sw = Stopwatch.StartNew();
    var seen = new List<string>();
    int changes = 0;
    string prev = null;
    while (sw.ElapsedMilliseconds < ms) {
      found = IntPtr.Zero;
      EnumWindows(Cb, IntPtr.Zero);
      if (found != IntPtr.Zero) {
        RECT r; GetWindowRect(found, out r);
        string key = r.Left + "," + r.Top;
        if (prev != null && key != prev) changes++;
        prev = key;
        if (!seen.Contains(key)) seen.Add(key);
      }
      System.Threading.Thread.Sleep(16);
    }
    return "elapsed=" + sw.ElapsedMilliseconds + "ms changes=" + changes + " distinct=" + seen.Count;
  }
}
"@
Write-Output ([T2]::Run($ms))
