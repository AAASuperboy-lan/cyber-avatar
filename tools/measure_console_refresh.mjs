// tools/measure_console_refresh.mjs —— 量控制台各个"周期性刷新"各要多久
//   （2026-10-14 爸爸：「刚才好了，现在又不行了，会不会是有延迟」→ 先找出谁把 UI 线程占住）
// 用法：node tools\measure_console_refresh.mjs [exe路径]
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const CSC = 'C:\\Windows\\Microsoft.NET\\Framework64\\v4.0.30319\\csc.exe';
const TMP = path.join(ROOT, 'data', 'tmp', 'perf2');
fs.rmSync(TMP, { recursive: true, force: true });
fs.mkdirSync(TMP, { recursive: true });
const target = process.argv[2] || path.join(ROOT, 'data', 'tmp', 'build_console.exe');

const probeCs = path.join(TMP, 'RefreshProbe.cs');
fs.writeFileSync(probeCs, String.raw`
using System;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Reflection;
using System.Text;
using System.Threading;
using System.Windows.Forms;

class RefreshProbe
{
    static StringBuilder SB = new StringBuilder();
    static string OUT = "";
    static void W(string s) { SB.AppendLine(s); try { File.WriteAllText(OUT, SB.ToString(), new UTF8Encoding(false)); } catch { } }
    static object F(object o, string n) { var f = o.GetType().GetField(n, BindingFlags.NonPublic | BindingFlags.Instance | BindingFlags.Public); return f == null ? null : f.GetValue(o); }
    static void SetF(object o, string n, object v) { var f = o.GetType().GetField(n, BindingFlags.NonPublic | BindingFlags.Instance | BindingFlags.Public); if (f != null) f.SetValue(o, v); }
    static object Call(object o, string n, params object[] a) { var m = o.GetType().GetMethod(n, BindingFlags.NonPublic | BindingFlags.Instance | BindingFlags.Public); return m == null ? null : m.Invoke(o, a); }
    static void Pump(int ms) { var end = DateTime.Now.AddMilliseconds(ms); while (DateTime.Now < end) { Application.DoEvents(); Thread.Sleep(5); } }
    static double TimeIt(object form, string name, params object[] args)
    {
        var sw = Stopwatch.StartNew();
        try { Call(form, name, args); } catch (Exception e) { W("  " + name + " 抛异常：" + e.InnerException != null ? e.InnerException.Message : e.Message); }
        sw.Stop();
        return sw.Elapsed.TotalMilliseconds;
    }

    [STAThread]
    static int Main(string[] a)
    {
        OUT = a[0];
        Application.EnableVisualStyles();
        Application.SetCompatibleTextRenderingDefault(false);
        var asm = Assembly.Load(File.ReadAllBytes(a[1]));
        var t = asm.GetType("CyberConsole");
        var form = (Form)t.GetConstructor(new Type[] { typeof(bool), typeof(bool) }).Invoke(new object[] { false, false });
        SetF(form, "avatarAutoRun", false);
        var _h = form.Handle;
        form.StartPosition = FormStartPosition.Manual;
        form.Location = new Point(-4000, -4000);
        form.ClientSize = new Size(1180, 700);
        form.Show();
        Pump(600);
        var tabs = (TabControl)F(form, "tabs");
        if (tabs != null) for (int i = 0; i < tabs.TabPages.Count; i++) if (tabs.TabPages[i].Text == "对话") tabs.SelectedIndex = i;
        Pump(800);
        Call(form, "SwitchChatViewForTest", new object[] { "chat" });
        Pump(800);

        W("== 各个周期性刷新，各跑 3 次（毫秒）==");
        foreach (string m in new string[] {
            "RefreshUI", "RefreshChatRaw", "RefreshOcx", "RefreshSu",
            "RefreshMemSummary", "RefreshMemDaily", "RefreshMemMembers", "AvStartTick"
        })
        {
            var parts = new System.Collections.Generic.List<string>();
            double sum = 0;
            for (int i = 0; i < 3; i++) { double ms = TimeIt(form, m, m.StartsWith("RefreshMem") ? new object[]{ false } : new object[0]); parts.Add(Math.Round(ms).ToString()); sum += ms; }
            W(string.Format("  {0,-20} {1} ms   （均值 {2} ms）", m, string.Join(" / ", parts.ToArray()), Math.Round(sum / 3)));
        }

        W("");
        W("== 空转 10 秒：看 UI 线程被占住多少 ==");
        var sw = Stopwatch.StartNew();
        int ticks = 0;
        var end = DateTime.Now.AddSeconds(10);
        while (DateTime.Now < end) { Application.DoEvents(); Thread.Sleep(5); ticks++; }
        sw.Stop();
        W("  10 秒里 DoEvents 轮数=" + ticks + "（轮数越少说明每轮被占得越久）");
        Environment.Exit(0);
        return 0;
    }
}
`, 'utf8');

const probeExe = path.join(ROOT, '控制台probe_refresh.exe');
const staged = path.join(ROOT, '控制台probe_target.exe');
fs.copyFileSync(target, staged);
const report = path.join(TMP, 'report.txt');
execFileSync(CSC, ['/nologo', '/target:exe', '/platform:x64', '/r:System.Windows.Forms.dll', '/r:System.Drawing.dll', '/out:' + probeExe, probeCs], { stdio: 'inherit' });
try { execFileSync(probeExe, [report, staged], { stdio: 'inherit' }); } catch (e) { console.log('探针退出码 ' + e.status); }
console.log('===== 报告 =====');
console.log(fs.existsSync(report) ? fs.readFileSync(report, 'utf8').trim() : '(没有报告)');
fs.rmSync(probeExe, { force: true });
fs.rmSync(staged, { force: true });
fs.rmSync(TMP, { recursive: true, force: true });
