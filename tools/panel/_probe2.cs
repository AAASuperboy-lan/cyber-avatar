// _probe2.cs —— 最小探针：桌面程序里 Process.GetProcessById 对目标 PID 的行为
// 编译： csc /nologo /target:exe /platform:x64 /out:_probe2.exe tools\panel\_probe2.cs
using System;
using System.Diagnostics;

class Probe2
{
    static void Main(string[] args)
    {
        int pid = args.Length > 0 ? int.Parse(args[0]) : 2312;
        Console.WriteLine("目标 PID = " + pid);
        Console.WriteLine("本进程: " + Process.GetCurrentProcess().ProcessName + " (PID " + Process.GetCurrentProcess().Id + ")");

        // ① GetProcessById + HasExited
        try
        {
            var p = Process.GetProcessById(pid);
            Console.WriteLine("① GetProcessById 成功: 名字=" + p.ProcessName);
            try { Console.WriteLine("   HasExited = " + p.HasExited); }
            catch (Exception e) { Console.WriteLine("   HasExited 抛异常: " + e.GetType().Name + " :: " + e.Message); }
        }
        catch (Exception e) { Console.WriteLine("① GetProcessById 失败: " + e.GetType().Name + " :: " + e.Message); }

        // ② 全量枚举里找它（枚举通常不受单进程权限影响）
        try
        {
            bool found = false;
            foreach (var q in Process.GetProcesses())
            {
                if (q.Id == pid)
                {
                    found = true;
                    try { Console.WriteLine("② 枚举找到: " + q.ProcessName); } catch { Console.WriteLine("② 枚举找到（名字读不到）"); }
                }
            }
            if (!found) Console.WriteLine("② 枚举里没有这个 PID");
        }
        catch (Exception e) { Console.WriteLine("② 枚举失败: " + e.GetType().Name + " :: " + e.Message); }

        // ③ WMI
        try
        {
            var q = new System.Management.ManagementObjectSearcher("SELECT ProcessId, Name FROM Win32_Process WHERE ProcessId=" + pid);
            bool any = false;
            foreach (var o in q.Get()) { any = true; Console.WriteLine("③ WMI 找到: " + o["Name"]); o.Dispose(); }
            if (!any) Console.WriteLine("③ WMI 没找到");
        }
        catch (Exception e) { Console.WriteLine("③ WMI 失败: " + e.GetType().Name + " :: " + e.Message); }
    }
}
