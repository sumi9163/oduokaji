param([int]$ms = 6000)
Add-Type @"
using System;
using System.Text;
using System.Runtime.InteropServices;
using System.Diagnostics;
public class T3 {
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
    // 先找到宠物窗口句柄（只做一次，避免每次采样都遍历所有窗口）
    found = IntPtr.Zero;
    EnumWindows(Cb, IntPtr.Zero);
    if (found == IntPtr.Zero) return "NOTFOUND";
    IntPtr hw = found;

    var sb = new StringBuilder();
    var sw = Stopwatch.StartNew();
    string prev = null;
    int ticks = 0;
    while (sw.ElapsedMilliseconds < ms) {
      RECT r; GetWindowRect(hw, out r);
      string cur = r.Left + "," + r.Top;
      ticks++;
      if (cur != prev) {
        sb.Append(sw.ElapsedMilliseconds).Append("ms ").Append(cur).Append("\n");
        prev = cur;
      }
      System.Threading.Thread.Sleep(4);
    }
    sb.Append("ticks=").Append(ticks);
    return sb.ToString();
  }
}
"@
Write-Output ([T3]::Run($ms))
