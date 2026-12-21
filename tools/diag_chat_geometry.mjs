// 只读诊断：把控制台对话页**真实数据**排出来，逐张卡片打印几何，专门找"前面那一段"的异常。
// 不修改任何数据文件（不备份、不写入、不替换），只读 data/console_chat/*.jsonl 渲染一遍并打印。
// 用法：node tools\diag_chat_geometry.mjs [exe路径]
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const CSC = 'C:\\Windows\\Microsoft.NET\\Framework64\\v4.0.30319\\csc.exe';
const TMP = path.join(ROOT, 'data', 'tmp', 'chatgeom');
fs.rmSync(TMP, { recursive: true, force: true });
fs.mkdirSync(TMP, { recursive: true });

const target = process.argv[2] || path.join(ROOT, '控制台.exe');
const probeCs = path.join(TMP, 'GeomProbe.cs');
fs.writeFileSync(probeCs, String.raw`
using System;
using System.Collections.Generic;
using System.Drawing;
using System.IO;
using System.Reflection;
using System.Text;
using System.Threading;
using System.Windows.Forms;

class GeomProbe
{
    static StringBuilder SB = new StringBuilder();
    static string OUT = "";
    static void Flush() { try { File.WriteAllText(OUT, SB.ToString(), new UTF8Encoding(false)); } catch { } }
    static object F(object o, string n) { var f = o.GetType().GetField(n, BindingFlags.NonPublic | BindingFlags.Instance | BindingFlags.Public); return f == null ? null : f.GetValue(o); }
    static void SetF(object o, string n, object v) { var f = o.GetType().GetField(n, BindingFlags.NonPublic | BindingFlags.Instance | BindingFlags.Public); if (f != null) f.SetValue(o, v); }
    static object Call(object o, string n, params object[] a) { var m = o.GetType().GetMethod(n, BindingFlags.NonPublic | BindingFlags.Instance | BindingFlags.Public); return m == null ? null : m.Invoke(o, a); }
    static void Pump(int ms) { var end = DateTime.Now.AddMilliseconds(ms); while (DateTime.Now < end) { Application.DoEvents(); Thread.Sleep(20); } }
    static string One(string s, int n) { s = String.IsNullOrEmpty(s) ? "" : s.Replace("\r", " ").Replace("\n", "⏎"); return s.Length <= n ? s : s.Substring(0, n) + "…"; }

    [STAThread]
    static int Main(string[] a)
    {
        OUT = a[0];
        string exe = a[1];
        Application.EnableVisualStyles();
        Application.SetCompatibleTextRenderingDefault(false);
        var asm = Assembly.Load(File.ReadAllBytes(exe));
        var t = asm.GetType("CyberConsole");
        var form = (Form)t.GetConstructor(new Type[] { typeof(bool), typeof(bool) }).Invoke(new object[] { false, false });
        SetF(form, "avatarAutoRun", false);
        var _h = form.Handle;
        form.StartPosition = FormStartPosition.Manual;
        form.Location = new Point(-4000, -4000);
        form.ClientSize = new Size(1180, 720);
        form.Show();
        Pump(600);
        var tabs = (TabControl)F(form, "tabs");
        if (tabs != null) for (int ti = 0; ti < tabs.TabPages.Count; ti++) if (tabs.TabPages[ti].Text == "对话") tabs.SelectedIndex = ti;
        Pump(900);
        Call(form, "SwitchChatViewForTest", new object[] { "chat" });
        Call(form, "RenderChatForTest");
        Pump(900);

        var canvas = (Control)F(form, "chatContent");
        var pnl = (Panel)Call(form, "ChatPanel");
        SB.AppendLine("画布 " + canvas.Width + "x" + canvas.Height + "  视口高=" + pnl.ClientSize.Height + "  " + Call(form, "ChatScrollInfo"));
        SB.AppendLine();
        SB.AppendLine("序号  类型      画布Top..Bottom  高   与上一张的间隙   开头文字");
        int i = 0; int prevBottom = -1; int minGap = 9999, maxGap = -9999; string maxGapAt = "";
        var all = new List<Control>();
        foreach (Control c in canvas.Controls) all.Add(c);
        all.Sort(delegate (Control x, Control y) { return x.Top.CompareTo(y.Top); });
        foreach (Control c in all)
        {
            TextBox tb = c as TextBox;
            Label lb = c as Label;
            if (tb == null && lb == null) continue;
            string kind = tb != null ? "气泡" : "文字";
            string body = "";
            try { body = One(tb != null ? tb.Text : lb.Text, 46); } catch { }
            int gap = prevBottom < 0 ? -1 : c.Top - prevBottom;
            string gapTxt = gap < 0 ? ("重叠 " + gap) : gap.ToString();
            if (prevBottom >= 0)
            {
                if (gap < minGap) minGap = gap;
                if (gap > maxGap) { maxGap = gap; maxGapAt = "#" + i + " " + body; }
            }
            if (i < 40 || i >= all.Count - 5)
                SB.AppendLine(String.Format("{0,4}  {1}  {2,6}..{3,-6} {4,5}  {5,14}   {6}", i, kind, c.Top, c.Bottom, c.Height, gapTxt, body));
            prevBottom = c.Bottom;
            i++;
        }
        SB.AppendLine();
        SB.AppendLine("控件总数=" + i + "  最小间隙=" + minGap + "  最大间隙=" + maxGap + "（在 " + maxGapAt + "）");
        // 只看气泡的间距，单列出来更清楚
        SB.AppendLine();
        SB.AppendLine("气泡之间的间隙（前 30 个）：");
        prevBottom = -1; i = 0; var gaps = new List<string>();
        foreach (Control c in all)
        {
            TextBox tb = c as TextBox; if (tb == null) continue;
            if (prevBottom >= 0 && i < 30) gaps.Add(i + ":" + (c.Top - prevBottom));
            if (tb != null) prevBottom = c.Bottom;
            i++;
        }
        SB.AppendLine(String.Join("  ", gaps.ToArray()));
        Flush();
        Environment.Exit(0);
        return 0;
    }
}
`, 'utf8');

const probeExe = path.join(ROOT, '控制台probe_geom.exe');
const staged = path.join(ROOT, '控制台probe_geom_target.exe');
fs.copyFileSync(target, staged);
const report = path.join(TMP, 'report.txt');
execFileSync(CSC, ['/nologo', '/target:exe', '/platform:x64',
  '/r:System.Windows.Forms.dll', '/r:System.Drawing.dll', '/out:' + probeExe, probeCs], { stdio: 'inherit' });
try { execFileSync(probeExe, [report, staged], { stdio: 'inherit' }); } catch { /* 忽略退出码 */ }
console.log(fs.existsSync(report) ? fs.readFileSync(report, 'utf8') : '(没有报告)');
fs.rmSync(probeExe, { force: true });
fs.rmSync(staged, { force: true });
fs.rmSync(TMP, { recursive: true, force: true });
