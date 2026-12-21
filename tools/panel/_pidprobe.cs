// 控制台新 exe 的 PID 判据验证（编译成 exe 放项目根目录，靠反射调用真正的 console.cs 代码）
// 验证目标（2026-09-26 断电事故）：
//   ① 新格式 bot.pid{"pid","boot"} 能读出 PID
//   ② boot 对不上（= 上次开机留下的残留）→ 必须返回 0（绝不把陌生 PID 当成剑灵）
//   ③ status.json 的 pid 也要过 boot + node 进程名双重校验
//   ④ 全程不动真的 bot.pid（先备份内容，测完原样写回并校验）
using System;
using System.IO;
using System.Reflection;
using System.Text;

class PidProbe
{
    static int pass = 0, fail = 0;
    static void Ok(bool cond, string name, string extra = "")
    {
        if (cond) { pass++; Console.WriteLine("  OK   " + name); }
        else { fail++; Console.WriteLine("  FAIL " + name + (extra == "" ? "" : "  -> " + extra)); }
    }

    static int Main()
    {
        string root = AppDomain.CurrentDomain.BaseDirectory.TrimEnd('\\');
        string pidFile = Path.Combine(root, "data", "bot.pid");
        string statusFile = Path.Combine(root, "data", "status.json");

        var asm = Assembly.LoadFrom(Path.Combine(root, "控制台.new.exe"));
        var t = asm.GetType("CyberConsole");
        if (t == null) { Console.WriteLine("找不到类型 CyberConsole"); return 2; }
        const BindingFlags BF = BindingFlags.NonPublic | BindingFlags.Static;
        var mBoot = t.GetMethod("BootUnixSec", BF);
        var mRead = t.GetMethod("ReadPidFileInt", BF);
        var mTrust = t.GetMethod("TrustedStatusPid", BF);
        var mNode = t.GetMethod("LooksLikeNode", BF);
        foreach (var m in new[] { mBoot, mRead, mTrust, mNode })
            if (m == null) { Console.WriteLine("找不到方法：" + (m == null)); return 2; }

        long boot = (long)mBoot.Invoke(null, null);
        long now = DateTimeOffset.UtcNow.ToUnixTimeSeconds();

        Console.WriteLine("== 控制台新 exe 的 PID 判据 ==");
        Console.WriteLine("  本机 BootUnixSec() = " + boot + "（现在 " + now + "，开机 " + (now - boot) + " 秒前）");

        byte[] orig = File.Exists(pidFile) ? File.ReadAllBytes(pidFile) : null;
        string origText = orig == null ? "(无)" : Encoding.UTF8.GetString(orig);
        int realPid = 0;
        try
        {
            string s = origText.Trim();
            if (s.StartsWith("{")) realPid = int.Parse(System.Text.RegularExpressions.Regex.Match(s, "\"pid\"\\s*:\\s*(\\d+)").Groups[1].Value);
            else int.TryParse(s, out realPid);
        }
        catch { }
        Console.WriteLine("  真 bot.pid = " + origText.Trim() + "（PID " + realPid + "）");
        Ok(mBoot != null && Math.Abs(boot - now) < 86400 * 60, "BootUnixSec 是合理值");

        // ① 真文件（新格式）能读出真 PID
        int got = (int)mRead.Invoke(null, null);
        Ok(got == realPid && got > 0, "① 新格式 bot.pid 读出 PID=" + got + "（应为 " + realPid + "）");

        // ② boot 对不上 → 0（模拟"上次开机留下、重启后 PID 被系统进程复用"）
        try
        {
            File.WriteAllText(pidFile, "{\"pid\":" + realPid + ",\"at\":" + (now * 1000) + ",\"boot\":" + (boot - 86400) + "}", new UTF8Encoding(false));
            int r = (int)mRead.Invoke(null, null);
            Ok(r == 0, "② boot 差一天（上次开机残留）→ 返回 0", "实际 " + r);

            // ②b 老格式纯数字仍然能读（兼容）
            File.WriteAllText(pidFile, "5284", new UTF8Encoding(false));
            int r2 = (int)mRead.Invoke(null, null);
            Ok(r2 == 5284, "②b 老格式纯数字仍能读", "实际 " + r2);

            // ②c 空文件/垃圾 → 0
            File.WriteAllText(pidFile, "", new UTF8Encoding(false));
            Ok((int)mRead.Invoke(null, null) == 0, "②c 空 bot.pid → 0");
            File.WriteAllText(pidFile, "{ 这不是 JSON", new UTF8Encoding(false));
            Ok((int)mRead.Invoke(null, null) == 0, "②d 坏 JSON → 0");
        }
        finally
        {
            if (orig != null) File.WriteAllBytes(pidFile, orig);
        }
        // ④ 还原校验
        bool restored = orig == null
            ? !File.Exists(pidFile)
            : (File.Exists(pidFile) && Convert.ToBase64String(File.ReadAllBytes(pidFile)) == Convert.ToBase64String(orig));
        Ok(restored, "④ 真 bot.pid 已原样还原");
        Console.WriteLine("  还原后 bot.pid = " + (File.Exists(pidFile) ? File.ReadAllText(pidFile).Trim() : "(无)"));

        // ③ status.json 的可信 PID
        int trust = (int)mTrust.Invoke(null, null);
        string st = File.Exists(statusFile) ? File.ReadAllText(statusFile) : "";
        var mp = System.Text.RegularExpressions.Regex.Match(st, "\"pid\"\\s*:\\s*(\\d+)");
        int stPid = mp.Success ? int.Parse(mp.Groups[1].Value) : 0;
        var mb = System.Text.RegularExpressions.Regex.Match(st, "\"boot\"\\s*:\\s*(\\d+)");
        Console.WriteLine("  status.json: pid=" + stPid + " boot=" + (mb.Success ? mb.Groups[1].Value : "(缺)") + " → TrustedStatusPid()=" + trust);
        Ok(trust == stPid && stPid > 0, "③ status.json 的 pid 通过 boot+node 校验");
        Ok((bool)mNode.Invoke(null, new object[] { trust }), "③b LooksLikeNode(" + trust + ") = true（确实是 node）");
        Ok(!(bool)mNode.Invoke(null, new object[] { 4 }), "③c LooksLikeNode(4) = false（系统进程不会被误杀）");

        Console.WriteLine("\n结果：通过 " + pass + " / 失败 " + fail);
        return fail == 0 ? 0 : 1;
    }
}
