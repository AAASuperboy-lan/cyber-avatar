// 「划不动」回归自测（爸爸 2026-10-14：「还有划不动的部分，我滑动到开始能动的部分后你截图看一眼」）
//
// 现场（改之前的代码）：光标只要压在**超长到自带滚动条的气泡**（>520px 的那种）上，
//   ChatWheelFromControl / OnChatWheel 里都是**先把气泡里面滚**，整页一动不动；
//   一个高气泡内部能滚好几屏 → 他正好把光标停在那几个气泡上时，怎么滚都不动，
//   把光标挪开（"开始能动的部分"）就恢复正常 —— 看起来就是"页面中间有一段划不动"。
//
// 改完必须满足：
//   ① 整页还能滚 → **滚轮永远先滚整页**（光标压在高气泡上也不例外）
//   ② 整页已经到头（最上/最下）→ 才把滚轮让给光标底下那个高气泡内部（用来读被封顶截长的那条）
//
// ⚠ 会**临时替换**真的 data\console_chat\*.jsonl，跑完原样还原（爸爸的对话窗口不受影响）。
// 用法：node tools\test_chat_tall.mjs [exe路径]
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const CSC = 'C:\\Windows\\Microsoft.NET\\Framework64\\v4.0.30319\\csc.exe';
const TMP = path.join(ROOT, 'data', 'tmp', 'chattall');
fs.rmSync(TMP, { recursive: true, force: true });
fs.mkdirSync(TMP, { recursive: true });

let pass = 0, fail = 0;
const ok = (c, l, extra = '') => { if (c) { pass++; console.log('  ✅ ' + l); } else { fail++; console.log('  ❌ ' + l + (extra ? '  → ' + extra : '')); } };

// ---------- 备份真的对话文件（跑完还原）----------
const CHAT_DIR = path.join(ROOT, 'data', 'console_chat');
const FILES = ['inbox.jsonl', 'outbox.jsonl', 'offset.json'];
const BK = path.join(TMP, 'backup');
fs.mkdirSync(BK, { recursive: true });
const existed = {};
for (const f of FILES) {
  const p = path.join(CHAT_DIR, f);
  existed[f] = fs.existsSync(p);
  if (existed[f]) fs.copyFileSync(p, path.join(BK, f));
}
const restore = () => {
  for (const f of FILES) {
    const p = path.join(CHAT_DIR, f);
    try {
      if (existed[f]) fs.copyFileSync(path.join(BK, f), p);
      else if (fs.existsSync(p)) fs.unlinkSync(p);
    } catch { /* ignore */ }
  }
};
process.on('exit', restore);

// ---------- 造对话：若干短消息 + 一条**超长**的（会被封顶成 520px、自带内部滚动条）----------
const t0 = Date.now() - 3 * 60 * 60 * 1000;
const inbox = [];
const outbox = [];
for (let i = 0; i < 16; i++) {
  inbox.push(JSON.stringify({ t: t0 + i * 120000, from: 'master', text: `爸爸第 ${i + 1} 句：用来把页面撑长的普通消息。` }));
  outbox.push(JSON.stringify({ t: t0 + i * 120000 + 60000, from: 'her', kind: 'chat', text: `霄第 ${i + 1} 句：收到，这也是普通消息。` }));
}
const longLines = [];
for (let i = 1; i <= 40; i++) longLines.push(`第 ${i} 行：这是一条超长消息，用来验证"光标压在它上面时整页还滚不滚得动"。`);
// 超长那条放在**最前面**（时间最早）：这样"整页拉到最上（pos=0）"时它正好盖住视口正中，
// 滚轮落点才真的在它身上 —— 第②条断言靠这个才测得准。
outbox.push(JSON.stringify({ t: t0 - 60000, from: 'her', kind: 'chat', text: longLines.join('\n') }));
inbox.push(JSON.stringify({ t: t0 + 18 * 120000, from: 'master', text: '爸爸：超长那条后面的一句话。' }));
fs.writeFileSync(path.join(CHAT_DIR, 'inbox.jsonl'), inbox.join('\n') + '\n', 'utf8');
fs.writeFileSync(path.join(CHAT_DIR, 'outbox.jsonl'), outbox.join('\n') + '\n', 'utf8');
fs.writeFileSync(path.join(CHAT_DIR, 'offset.json'), JSON.stringify({ n: inbox.length, at: Date.now() }), 'utf8');
console.log(`临时写入 ${inbox.length + outbox.length} 条对话（含 1 条 40 行的超长消息）\n`);

// ---------- 探针 ----------
const probeCs = path.join(TMP, 'TallProbe.cs');
fs.writeFileSync(probeCs, String.raw`
using System;
using System.Collections.Generic;
using System.Drawing;
using System.IO;
using System.Reflection;
using System.Text;
using System.Threading;
using System.Windows.Forms;
using System.Runtime.InteropServices;

class TallProbe
{
    [DllImport("user32.dll")] static extern IntPtr SendMessage(IntPtr h, int msg, IntPtr w, IntPtr l);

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
    static void Pump(int ms) { var end = DateTime.Now.AddMilliseconds(ms); while (DateTime.Now < end) { Application.DoEvents(); Thread.Sleep(25); } }
    static int Num(object o) { return o == null ? -1 : Convert.ToInt32(o); }
    static string Str(object o) { return o == null ? "" : Convert.ToString(o); }
    static int Field(string info, string key)
    {
        try { return int.Parse(info.Split(new string[] { key }, StringSplitOptions.None)[1].Split(' ')[0]); } catch { return -1; }
    }

    [STAThread]
    static int Main(string[] a)
    {
        try { return Run(a); }
        catch (Exception ex)
        {
            try { File.WriteAllText(a[0], "CRASH\n" + ex.ToString(), new UTF8Encoding(false)); } catch { }
            return 99;
        }
    }

    [STAThread]
    static int Run(string[] a)
    {
        string root = AppDomain.CurrentDomain.BaseDirectory.TrimEnd('\\');
        OUT = a[0];
        string exePath = (a.Length > 1 && a[1] != "") ? a[1] : Path.Combine(root, "控制台.exe");
        Application.EnableVisualStyles();
        Application.SetCompatibleTextRenderingDefault(false);

        var asm = Assembly.Load(File.ReadAllBytes(exePath));       // LoadFrom 在这台机器上报 0x80131515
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
        if (tabs != null) for (int i = 0; i < tabs.TabPages.Count; i++) if (tabs.TabPages[i].Text == "对话") tabs.SelectedIndex = i;
        Pump(900);
        Call(form, "SwitchChatViewForTest", new object[] { "chat" });
        Call(form, "RenderChatForTest");
        Pump(800);

        var pnl = (Panel)Call(form, "ChatPanel");
        var canvas = (Control)F(form, "chatContent");
        string info0 = Str(Call(form, "ChatScrollInfo"));
        SB.AppendLine("初始：" + info0); Flush();

        // ---- 找到那条"超长到自带滚动条"的气泡（高度被 CHAT_BUBBLE_MAX_H 封顶的那条）----
        string[] bubbles = (string[])Call(form, "ChatBubblesForTest");
        int tallIdx = -1, tallH = 0;
        for (int i = 0; i < bubbles.Length; i++)
        {
            string[] parts = bubbles[i].Split(new char[] { ',' }, 8);
            int h = int.Parse(parts[3]);
            if (parts[5].IndexOf("Vertical") >= 0 && h > tallH) { tallH = h; tallIdx = i; }
        }
        Ok(tallIdx >= 0, "造出了「自带内部滚动条」的高气泡（第 " + tallIdx + " 条，高 " + tallH + "px）");
        if (tallIdx < 0) { Environment.Exit(fail); }

        // 拿到那个 TextBox 本体（按 ChatBubblesForTest 的同序枚举）
        TextBox tall = null;
        int n = 0;
        foreach (Control c in canvas.Controls)
        {
            TextBox tb = c as TextBox;
            if (tb == null) continue;
            if (n == tallIdx) { tall = tb; break; }
            n++;
        }
        if (tall == null) { SB.AppendLine("拿不到那条气泡控件"); Flush(); Environment.Exit(1); }
        // 先把它**内部滚下去几行**：否则它本来就在顶部，旧代码那条"先滚气泡内部"根本不会触发，
        // 这个自测就抓不住「划不动」（实测过：初值 first=0 时旧代码也照样滚整页）。
        const int EM_LINESCROLL = 0x00B6;
        SendMessage(tall.Handle, EM_LINESCROLL, IntPtr.Zero, (IntPtr)5);
        Pump(300);
        int tallFirst = Num(Call(form, "ChatBubbleFirstLineForTest", new object[] { tallIdx }));
        Ok(tallFirst > 0, "那条高气泡内部已经不是顶行（这样旧代码才会去抢滚轮）", "first=" + tallFirst);

        // ---- ① 让高气泡停在视口正中，然后滚一格：整页必须动 ----
        //   ⚠ 探针窗口摆在屏幕外（不打扰爸爸），真实光标挪不到它身上 —— 所以走 ChatWheelForTest：
        //     那条路把"面板正中"当落点（OnChatWheel 用 lParam 里的点算，不读真实光标）。
        int viewH = Field(Str(Call(form, "ChatScrollInfo")), "view=");
        int tallTop = tall.Top, tallH2 = tall.Height;
        int wantPos = Math.Max(0, tallTop + tallH2 / 2 - viewH / 2);
        Call(form, "ChatDragScrollBarForTest", new object[] { wantPos });
        Pump(500);
        int pA0 = Num(Call(form, "ChatScrollPosForTest"));
        bool centerInside = (pA0 + viewH / 2) >= tall.Top && (pA0 + viewH / 2) <= tall.Bottom;
        Ok(centerInside, "高气泡正好盖住视口正中（滚轮落点确实在它身上）",
            "画布上 气泡 " + tall.Top + ".." + tall.Bottom + "，视口 " + pA0 + ".." + (pA0 + viewH) + "，正中 " + (pA0 + viewH / 2));
        bool handled = Convert.ToBoolean(Call(form, "ChatWheelForTest", new object[] { 120 }));   // +120 = 往上（看更早的）
        Pump(400);
        int pA1 = Num(Call(form, "ChatScrollPosForTest"));
        int want = viewH > 0 ? viewH / 8 : 50;
        Ok(handled && pA1 <= pA0 - (want / 2),
            "★ 光标压在高气泡上，整页照旧滚得动（这就是「划不动」的病根）",
            "位置 " + pA0 + " → " + pA1 + "（该滚约 " + want + "px）");

        // ---- ② 整页拉到最上（到头了）→ 才轮到气泡内部滚 ----
        Call(form, "ChatDragScrollBarForTest", new object[] { 0 });          // 拖到最上 = 用户动作
        Pump(500);
        centerInside = (0 + viewH / 2) >= tall.Top && (0 + viewH / 2) <= tall.Bottom;
        Ok(centerInside, "页面到最上时高气泡仍在视口正中（②这一条才测得准）",
            "气泡 " + tall.Top + ".." + tall.Bottom + "，正中 " + (viewH / 2));
        int firstBefore = Num(Call(form, "ChatBubbleFirstLineForTest", new object[] { tallIdx }));
        int pB0 = Num(Call(form, "ChatScrollPosForTest"));
        bool handled2 = Convert.ToBoolean(Call(form, "ChatWheelForTest", new object[] { 120 }));  // 再往上：整页没地方去了
        Pump(400);
        int pB1 = Num(Call(form, "ChatScrollPosForTest"));
        int firstAfter = Num(Call(form, "ChatBubbleFirstLineForTest", new object[] { tallIdx }));
        Ok(pB1 == pB0, "★ 整页已经到最上 → 位置不再乱动（不会滚成负数/越界）", "位置 " + pB0 + " → " + pB1);
        Ok(handled2 && (firstAfter < firstBefore || (firstBefore == 0 && firstAfter == 0)),
            "★ 整页到头时，滚轮才让给高气泡内部（正好用来读被封顶截长的那条）",
            "气泡内部顶行 " + firstBefore + " → " + firstAfter);

        SB.AppendLine("①中间滚：" + pA0 + " → " + pA1 + "；②到顶后：" + pB0 + " → " + pB1 + "，高气泡内部 " + firstBefore + " → " + firstAfter); Flush();
        Environment.Exit(fail);
        return fail;
    }
}
`, 'utf8');

const probeExe = path.join(ROOT, '控制台probe_tall.exe');
const staged = path.join(ROOT, '控制台probe_tall_target.exe');
const target = process.argv[2] || path.join(ROOT, 'data', 'tmp', 'build_console.exe');
fs.copyFileSync(target, staged);
const report = path.join(TMP, 'report.txt');
execFileSync(CSC, ['/nologo', '/target:exe', '/platform:x64',
  '/r:System.Windows.Forms.dll', '/r:System.Drawing.dll', '/out:' + probeExe, probeCs], { stdio: 'inherit' });
let crashed = '';
try { execFileSync(probeExe, [report, staged], { stdio: 'inherit' }); } catch (e) { crashed = '探针退出码 ' + e.status; }

const rep = fs.existsSync(report) ? fs.readFileSync(report, 'utf8') : '(没有报告)';
console.log('\n===== 探针报告 =====');
console.log(rep.trim());
for (const line of rep.split('\n')) {
  if (/^(OK|FAIL)\s/.test(line)) ok(!line.startsWith('FAIL'), line.replace(/^(OK|FAIL)\s+/, ''));
}
if (crashed) console.log('  ⚠ ' + crashed);

fs.rmSync(probeExe, { force: true });
fs.rmSync(staged, { force: true });
restore();
fs.rmSync(TMP, { recursive: true, force: true });
console.log(`\n结果：通过 ${pass} / 失败 ${fail}（对话文件已还原）`);
process.exit(fail ? 1 : 0);
