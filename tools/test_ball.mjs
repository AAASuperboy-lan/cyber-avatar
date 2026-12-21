// 悬浮球自测（2026-09-29 爸爸："能把控制台做成能开机自启的悬浮球（收起的状态）吗？"）
//
// 做法：反射进真 exe，构造控制台窗口 → 调 HideToBall() → 断言主窗口藏了、球出来了、
// 球是小的/置顶的/不在任务栏的、右键菜单齐全 → 调 ExpandFromBall() → 断言反过来 →
// 再检查状态判定（球上那个绿点/红点）读的是真的 data\status.json、
// 以及开机自启的 VBS 真的用 --ball 起控制台。
// 用法：node tools/test_ball.mjs
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const EXE = path.join(ROOT, '控制台.exe');
const CSC = 'C:\\Windows\\Microsoft.NET\\Framework64\\v4.0.30319\\csc.exe';
const TMP = path.join(ROOT, 'data', 'tmp', 'ball');
const UI = path.join(ROOT, 'data', 'panel_ui.json');

let pass = 0, fail = 0;
const ok = (c, l, extra = '') => { if (c) { pass++; console.log('  ✅ ' + l); } else { fail++; console.log('  ❌ ' + l + (extra ? '  → ' + extra : '')); } };

fs.rmSync(TMP, { recursive: true, force: true });
fs.mkdirSync(TMP, { recursive: true });

// ---------- 静态检查：开机自启那条路是不是用 --ball 起控制台 ----------
const vbs = fs.readFileSync(path.join(ROOT, 'tools', 'autostart_avatar.vbs'), 'utf8');
ok(/--ball/.test(vbs), '开机自启的 VBS 用 --ball 起控制台（开机只出小球）', vbs.split('\n').filter((l) => /--ball/.test(l))[0] || '');
ok(/floating ball|--ball/.test(vbs), 'VBS 里有说明注释（后来人看得懂）');

const uiBefore = fs.existsSync(UI) ? fs.readFileSync(UI, 'utf8') : '';

const probeCs = path.join(TMP, 'BallProbe.cs');
fs.writeFileSync(probeCs, String.raw`
using System;
using System.Drawing;
using System.IO;
using System.Reflection;
using System.Text;
using System.Threading;
using System.Windows.Forms;

class BallProbe
{
    static StringBuilder SB = new StringBuilder();
    static int pass = 0, fail = 0;
    static string OUT = "";
    static void Flush() { try { File.WriteAllText(OUT, SB.ToString(), new UTF8Encoding(false)); } catch { } }
    static void Ok(bool cond, string label, string extra = "")
    {
        if (cond) { pass++; SB.AppendLine("OK   " + label); }
        else { fail++; SB.AppendLine("FAIL " + label + (extra == "" ? "" : "  -> " + extra)); }
        Flush();
    }
    static object F(object o, string n) { var f = o.GetType().GetField(n, BindingFlags.NonPublic | BindingFlags.Instance | BindingFlags.Public); return f == null ? null : f.GetValue(o); }
    static void SetF(object o, string n, object v) { var f = o.GetType().GetField(n, BindingFlags.NonPublic | BindingFlags.Instance | BindingFlags.Public); if (f != null) f.SetValue(o, v); }
    static object Call(object o, string n, params object[] a) { var m = o.GetType().GetMethod(n, BindingFlags.NonPublic | BindingFlags.Instance | BindingFlags.Public); return m == null ? null : m.Invoke(o, a); }
    static void Pump(int ms) { var end = DateTime.Now.AddMilliseconds(ms); while (DateTime.Now < end) { Application.DoEvents(); Thread.Sleep(30); } }

    [STAThread]
    static int Main(string[] args)
    {
        string root = AppDomain.CurrentDomain.BaseDirectory.TrimEnd('\\');
        OUT = args[0];
        Application.EnableVisualStyles();
        Application.SetCompatibleTextRenderingDefault(false);
        var asm = Assembly.LoadFrom(Path.Combine(root, "控制台.exe"));
        var t = asm.GetType("CyberConsole");
        var ballT = asm.GetType("CyberBallForm");
        Ok(ballT != null, "① 程序里有 CyberBallForm（悬浮球那个窗口）");

        // 用带 --ball 的构造：主窗口应当"一上来就收起成球"
        var form = (Form)t.GetConstructor(new Type[] { typeof(bool), typeof(bool) }).Invoke(new object[] { false, true });
        SetF(form, "avatarAutoRun", false);      // 探针绝不拉起剑灵
        form.Show();
        Pump(900);
        Ok(form.Visible == false, "② --ball：主窗口自己藏起来了（开机不会弹大窗口）", "Visible=" + form.Visible);

        var ball = (Form)F(form, "ballForm");
        Ok(ball != null, "③ 悬浮球窗口已创建");
        if (ball == null) { Flush(); return 1; }
        Ok(ball.Visible, "④ 球是显示着的");
        Ok(ball.Width <= 96 && ball.Height <= 96, "⑤ 球很小（" + ball.Width + "×" + ball.Height + "）");
        Ok(ball.TopMost, "⑥ 球置顶（不会被别的窗口压住）");
        Ok(ball.ShowInTaskbar == false, "⑦ 球不在任务栏占位");
        Ok(ball.Region != null, "⑧ 球是圆形（设了 Region 裁剪）");
        Ok(ball.FormBorderStyle == FormBorderStyle.None, "⑨ 球没有标题栏");
        var menu = ball.ContextMenuStrip;
        var items = new StringBuilder();
        if (menu != null) foreach (ToolStripItem it in menu.Items) { if (it is ToolStripMenuItem) items.Append(((ToolStripMenuItem)it).Text).Append(" / "); }
        SB.AppendLine("  球的右键菜单：" + items.ToString());
        Flush();
        string mi = items.ToString();
        Ok(mi.Contains("展开控制台"), "⑩ 右键有「展开控制台」");
        Ok(mi.Contains("接管") && mi.Contains("下班"), "⑪ 右键能直接接管/下班");
        Ok(mi.Contains("退出控制台"), "⑫ 右键有「退出控制台」（真正的关闭）");
        Ok(ball.Bounds.Left > 0 && ball.Bounds.Top > 0, "⑬ 球有落点（不会卡在屏幕外）", ball.Bounds.ToString());

        // 单击球 = 展开控制台
        Call(form, "ExpandFromBall");
        Pump(500);
        Ok(form.Visible, "⑭ 点球 → 主窗口出来");
        Ok(!ball.Visible, "⑮ 展开后球藏起来（不重复占地方）");
        Ok(form.ShowInTaskbar, "⑯ 展开后主窗口回到任务栏");

        // 收起成小球
        Call(form, "HideToBall");
        Pump(400);
        Ok(!form.Visible && ball.Visible, "⑰ 「收起成小球」→ 主窗口藏、球出来");

        // 位置落盘
        var before = File.ReadAllText(Path.Combine(root, "data", "panel_ui.json"), Encoding.UTF8);
        ball.Location = new Point(123, 234);
        Call(form, "SaveBallPos", new object[] { 123, 234 });
        string after = File.ReadAllText(Path.Combine(root, "data", "panel_ui.json"), Encoding.UTF8);
        SB.AppendLine("  panel_ui.json（写回后）：" + after.Replace("\r", "").Replace("\n", ""));
        Flush();
        Ok(after.Contains("\"ball_x\":123") && after.Contains("\"ball_y\":234"), "⑱ 球的位置写进了 panel_ui.json", after);
        Ok(after.Contains("\"ball\":"), "⑲ panel_ui.json 里有 ball 开关");

        // 状态判定（绿点/红点）：对着真的 status.json 校验
        string st = Path.Combine(root, "data", "status.json");
        bool sFresh = false; int sPid = 0;
        try
        {
            sFresh = (DateTime.Now - File.GetLastWriteTime(st)).TotalSeconds < 150;
            var m = System.Text.RegularExpressions.Regex.Match(File.ReadAllText(st, Encoding.UTF8), "\"pid\"\\s*:\\s*(\\d+)");
            if (m.Success) sPid = int.Parse(m.Groups[1].Value);
        }
        catch { }
        var statusField = ballT.GetField("running", BindingFlags.NonPublic | BindingFlags.Instance);
        var textField = ballT.GetField("statusText", BindingFlags.NonPublic | BindingFlags.Instance);
        bool ballRunning = statusField != null && (bool)statusField.GetValue(ball);
        string ballText = textField == null ? "" : Convert.ToString(textField.GetValue(ball));
        SB.AppendLine("  球上的状态：" + (ballRunning ? "绿点" : "红点") + " / " + ballText + "（status.json 新鲜=" + sFresh + " pid=" + sPid + "）");
        Flush();
        Ok(ballRunning == sFresh, sFresh ? "⑳ 她在跑 → 球上是绿点" : "⑳ 她没在跑 → 球上是红点", ballText);
        Ok(ballText != "" && ballText != "状态未知", "㉑ 状态文字说清了原因", ballText);

        // 清理：把窗口收掉（不真退出）
        try { ball.Hide(); } catch { }
        Flush();
        return fail == 0 ? 0 : 1;
    }
}
`, 'utf8');

const probeExe = path.join(ROOT, '控制台probe_ball.exe');
const report = path.join(TMP, 'report.txt');
execFileSync(CSC, ['/nologo', '/target:exe', '/platform:x64',
  '/r:System.Windows.Forms.dll', '/r:System.Drawing.dll',
  '/out:' + probeExe, probeCs], { stdio: 'inherit' });

let crashed = '';
try {
  execFileSync(probeExe, [report], { stdio: 'inherit' });
} catch (e) {
  crashed = '探针异常退出（' + (e.status !== undefined ? e.status : e.message) + '）';
}
const rep = fs.existsSync(report) ? fs.readFileSync(report, 'utf8') : '(没有报告)';
console.log('\n===== 探针报告 =====');
console.log(rep.trim());
for (const line of rep.split('\n')) {
  if (/^(OK|FAIL)\s/.test(line)) ok(!line.startsWith('FAIL'), line.replace(/^(OK|FAIL)\s+/, ''));
}
if (crashed) console.log('  ⚠ ' + crashed);

// 收尾：把探针写过的 panel_ui.json 位置还原（免得球的落点被测试改成 123,234）
try {
  if (uiBefore) fs.writeFileSync(UI, uiBefore, 'utf8');
} catch { }
fs.rmSync(probeExe, { force: true });
fs.rmSync(TMP, { recursive: true, force: true });
console.log(`\n结果：通过 ${pass} / 失败 ${fail}`);
process.exit(fail ? 1 : 0);
