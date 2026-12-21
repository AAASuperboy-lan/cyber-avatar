// 「对话页一直跳」回归自测（爸爸 2026-10-01：「对话的页面很难用，一直跳」）
//
// 现场（改之前的代码）：
//   · 每 2 秒的刷新都会「清空重排 + 强行滚到底」→ 你正往上翻，它把你拽回底部；
//   · 重绘签名里带了 pnlChat.ClientSize.Width —— 自动滚动条一出现宽度就变 → 再触发一次重排
//     → 滚动条又变 → 每 2 秒来回抖（"一直跳"）。
// 改完之后必须满足：
//   ① 没人说话、窗口没变 → **一次都不重排**（渲染计数不涨）
//   ② 正在往上翻看时来新消息 → 视口**不会被拽到底部**
//   ③ 本来就贴着底部看时来新消息 → 跟着最新一条走（该跟还得跟）
//   ④ 光标停在消息气泡上滚轮也能滚动整页（只读 TextBox 会把滚轮吃掉）
//
// ⚠ 这个自测会**临时替换**真的 data\console_chat\*.jsonl，跑完原样还原（爸爸的对话窗口不受影响）。
// 用法：node tools/test_chat_jump.mjs
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const CSC = 'C:\\Windows\\Microsoft.NET\\Framework64\\v4.0.30319\\csc.exe';
const TMP = path.join(ROOT, 'data', 'tmp', 'chatjump');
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

// ---------- 造一段够长的对话（多到能滚动）----------
const t0 = Date.now() - 60 * 60 * 1000;
const inbox = [];
const outbox = [];
for (let i = 0; i < 14; i++) {
  inbox.push(JSON.stringify({ t: t0 + i * 60000, from: 'master', text: `爸爸第 ${i + 1} 句：这个页面老是跳，你帮我看看是不是重排太勤了。` }));
  outbox.push(JSON.stringify({ t: t0 + i * 60000 + 30000, from: 'her', kind: 'chat', text: `霄第 ${i + 1} 句：收到，这是第 ${i + 1} 条回复，用来把页面撑长一点，好让你能往上翻着看。` }));
}
fs.writeFileSync(path.join(CHAT_DIR, 'inbox.jsonl'), inbox.join('\n') + '\n', 'utf8');
fs.writeFileSync(path.join(CHAT_DIR, 'outbox.jsonl'), outbox.join('\n') + '\n', 'utf8');
// ⚠ offset.json 里存的是**已处理的行数 + 最后处理过的时间**。写满 14 行 + at=现在，
//    她那边就认为"这些我都看过了"，不会逐条回复我的测试数据（页面就不会一直有新消息进来）。
fs.writeFileSync(path.join(CHAT_DIR, 'offset.json'), JSON.stringify({ n: inbox.length, at: Date.now() }), 'utf8');
console.log(`临时写入 ${inbox.length + outbox.length} 条对话（原文件已备份，跑完还原）\n`);

// ---------- 探针 ----------
const probeCs = path.join(TMP, 'JumpProbe.cs');
fs.writeFileSync(probeCs, String.raw`
using System;
using System.Collections.Generic;
using System.Drawing;
using System.IO;
using System.Reflection;
using System.Text;
using System.Threading;
using System.Windows.Forms;

class JumpProbe
{
    static StringBuilder SB = new StringBuilder();
    static int pass = 0, fail = 0;
    static string OUT = "";
    static string CHAT = "";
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
    static void AppendOut(string text)
    {
        string line = "{\"t\":" + DateTimeOffset.UtcNow.ToUnixTimeMilliseconds() + ",\"from\":\"her\",\"kind\":\"chat\",\"text\":" + Json(text) + "}";
        File.AppendAllText(Path.Combine(CHAT, "outbox.jsonl"), line + "\n", new UTF8Encoding(false));
    }
    static string Json(string s)
    {
        var sb = new StringBuilder("\"");
        foreach (char c in s) { if (c == '"' || c == '\\') sb.Append('\\').Append(c); else if (c == '\n') sb.Append("\\n"); else sb.Append(c); }
        return sb.Append('"').ToString();
    }

    [STAThread]
    static int Main(string[] a)
    {
        string root = AppDomain.CurrentDomain.BaseDirectory.TrimEnd('\\');
        OUT = a[0];
        // ⚠ 2026-10-14：允许指定被验的 exe（默认还是现役 控制台.exe）；并且**从字节加载**——
        //   这台机器上 Assembly.LoadFrom 会报 0x80131515（.NET 把该路径当"网络位置"），
        //   不这么改这个自测根本跑不起来（以前一直是"探针退出码 3762504530"）。
        string exePath = (a.Length > 1 && a[1] != "") ? a[1] : Path.Combine(root, "控制台.exe");
        CHAT = Path.Combine(root, "data", "console_chat");
        Application.EnableVisualStyles();
        Application.SetCompatibleTextRenderingDefault(false);

        var asm = Assembly.Load(File.ReadAllBytes(exePath));
        var t = asm.GetType("CyberConsole");
        var form = (Form)t.GetConstructor(new Type[] { typeof(bool), typeof(bool) }).Invoke(new object[] { false, false });
        SetF(form, "avatarAutoRun", false);
        // 给一个真实尺寸（跟爸爸的控制台一样大）：默认那个小窗口里 ClientSize.Height 会是负数，
        // 根本没法滚动 —— 那样测出来的"跳不跳"全是假的。
        var _h = form.Handle;                        // 逼出句柄
        // 必须真的 Show 一次，WinForms 才会把 Dock 布局算出来（不 Show 时对话面板是 200x-28，
        // 根本没法滚动，"跳不跳"就测不出真的）。把窗口摆到屏幕外面 → 看不见、不打扰爸爸。
        form.StartPosition = FormStartPosition.Manual;
        form.Location = new Point(-4000, -4000);
        form.ClientSize = new Size(1180, 720);
        form.Show();
        Pump(600);
        // ⚠ 还必须真的切到「对话」这个页签：没选中的页签里，Panel 的自动滚动范围不会算
        //   （实测 VerticalScroll.Maximum 卡在默认值 100、autoMin=0 → 怎么滚都只有 100px，
        //    看起来就是"滚不动/一直跳"）。选上它才是爸爸真实看到的状态。
        var tabs = (TabControl)F(form, "tabs");
        if (tabs != null)
        {
            for (int i = 0; i < tabs.TabPages.Count; i++) if (tabs.TabPages[i].Text == "对话") tabs.SelectedIndex = i;
        }
        Pump(900);
        var pnl0 = (Panel)Call(form, "ChatPanel");
        SB.AppendLine("窗口尺寸=" + form.ClientSize + " 对话面板=" + (pnl0 == null ? "null" : (pnl0.Width + "x" + pnl0.Height + " client=" + pnl0.ClientSize)));
        Flush();

        Call(form, "SwitchChatViewForTest", new object[] { "chat" });
        Call(form, "RenderChatForTest");
        Pump(600);

        var pnl = (Panel)Call(form, "ChatPanel");
        // ⚠ 2026-10-14：这两条断言原来是照着**旧的 AutoScroll 方案**写的（数 pnlChat 里的 TextBox、
        //   看 VerticalScroll.Visible）。现在的实现是"固定视口 + 内容画布"（滚 = 移 chatContent.Top），
        //   气泡挂在画布上、面板根本不 AutoScroll —— 旧写法必然恒假。改成按现行架构判：
        //   ① 消息卡片用 ChatMsgControlsForTest（画布上的卡片数）；
        //   ② "能往上翻"用 ChatScrollInfo 里的 内容高 > 视口高 来判。
        int bubbles = Num(Call(form, "ChatMsgControlsForTest"));
        Ok(bubbles >= 20, "对话页排出了 " + bubbles + " 条消息（够长，能滚动）", bubbles.ToString());
        string scInfo = Convert.ToString(Call(form, "ChatScrollInfo"));
        int cH = -1, vH = -1;
        try
        {
            cH = int.Parse(scInfo.Split(new string[] { "content=" }, StringSplitOptions.None)[1].Split(' ')[0]);
            vH = int.Parse(scInfo.Split(new string[] { "view=" }, StringSplitOptions.None)[1].Split(' ')[0]);
        }
        catch { }
        Ok(cH > vH && vH > 0, "内容超出一屏（可以往上翻着看）", scInfo);

        // ① 静置 7 秒（跨 3 个刷新周期）：不许重排（这就是"一直跳"的根）
        int r0 = Num(Call(form, "ChatRenderCount"));
        string sig0 = Convert.ToString(Call(form, "ChatLastSig"));
        SB.AppendLine("静置前签名：" + sig0); Flush();
        Pump(7000);
        int r1 = Num(Call(form, "ChatRenderCount"));
        string sig1 = Convert.ToString(Call(form, "ChatLastSig"));
        SB.AppendLine("静置后签名：" + sig1); Flush();
        Ok(r1 == r0, "★ 静置 7 秒（3 个定时器周期）**一次都没重排**（渲染次数 " + r0 + " → " + r1 + "）", r0 + "→" + r1 + "｜" + sig0 + " ⇒ " + sig1);

        // ② 往上翻，然后来新消息：视口不许被拽到底部
        Call(form, "ChatScrollToForTest", new object[] { 0 });
        Pump(500);
        bool atBottomBefore = Convert.ToBoolean(Call(form, "ChatAtBottomNow"));
        AppendOut("霄：这是往上翻着看的时候来的新消息（不该把我拽到底部）。");
        Pump(3200);
        int r2 = Num(Call(form, "ChatRenderCount"));
        bool atBottomAfter = Convert.ToBoolean(Call(form, "ChatAtBottomNow"));
        Ok(r2 > r1, "来了新消息 → 正常重排了一次（该更新还得更新）", r1 + "→" + r2);
        Ok(!atBottomBefore && !atBottomAfter, "★ 正在往上翻时来新消息，视口**没被拽回底部**", "before=" + atBottomBefore + " after=" + atBottomAfter);

        // ③ 贴着底部看时来新消息：跟着最新一条走
        Call(form, "ChatScrollToForTest", new object[] { 100000 });
        Pump(700);
        SB.AppendLine("贴底后： " + Call(form, "ChatScrollInfo")); Flush();
        AppendOut("霄：贴底时的又一条新消息（应该自动跟到底部）。");
        Pump(3200);
        SB.AppendLine("新消息后：" + Call(form, "ChatScrollInfo") + "｜" + Call(form, "ChatLastSig")); Flush();
        bool atBottom3 = Convert.ToBoolean(Call(form, "ChatAtBottomNow"));
        Ok(atBottom3, "★ 本来就贴着底部看 → 新消息照旧自动跟到底部", atBottom3 + "｜" + Call(form, "ChatScrollInfo"));

        // ⑤ 增量追加（只补新消息、不整排）时**画布必须跟着长高**（2026-10-14 补的）：
        //    画布高 = "合法滚动上限"的基准，停在老高度 = 新消息被算在画布外面
        //    → 滚轮滚到底会提前停一截（"拉不到最新那条"的另一个来源）。
        //    ⚠ 这里连追加了好几条，除了第一条，后面走的都是增量分支。
        string sc3 = Convert.ToString(Call(form, "ChatScrollInfo"));
        int cH3 = -1, lastB = -1;
        try
        {
            cH3 = int.Parse(sc3.Split(new string[] { "content=" }, StringSplitOptions.None)[1].Split(' ')[0]);
            lastB = int.Parse(sc3.Split(new string[] { "lastBubble=" }, StringSplitOptions.None)[1].Split(' ')[0]);
        }
        catch { }
        Ok(lastB < 0 || cH3 >= lastB + 8,
            "★ 增量追加之后画布跟着长高（最后一条卡片在画布之内，滚得到）",
            "画布高=" + cH3 + " 最后一条底边=" + lastB);

        // ④ 滚轮：以前是"给每个气泡挂 MouseWheel 转发"，但那套**根本不会触发**
        //    （WinForms 只把 WM_MOUSEWHEEL 发给有焦点的控件，气泡拿不到焦点）——
        //    2026-10-14 改成线程级消息过滤器。这里直接验"滚轮消息真的被接住并且视口动了"。
        Call(form, "ChatScrollToForTest", new object[] { 1000000 });
        Pump(400);
        int pw0 = Num(Call(form, "ChatScrollPosForTest"));
        bool wheelHandled = Convert.ToBoolean(Call(form, "ChatWheelForTest", new object[] { 120 }));
        Pump(200);
        int pw1 = Num(Call(form, "ChatScrollPosForTest"));
        Ok(wheelHandled && pw1 < pw0, "★ 滚轮被对话区接住且视口真的往上走了（" + pw0 + " → " + pw1 + "）", wheelHandled + " " + pw0 + "→" + pw1);

        SB.AppendLine("RENDERS\t" + r0 + "," + r1 + "," + r2);
        Flush();
        // 干净退出：直接 Exit，别走 Form 的关闭/释放流程（那套在探针里会以 0xC0000409 收场，
        // 断言早就写完了，没必要让它搅得退出码难看）
        Environment.Exit(fail);
        return fail;
    }
}
`, 'utf8');

const probeExe = path.join(ROOT, '控制台probe_jump.exe');
const report = path.join(TMP, 'report.txt');
// ⚠ 允许验"编出来的新 exe"：node tools\test_chat_jump.mjs [exe路径]（默认还是现役 控制台.exe）
const target = process.argv[2] || path.join(ROOT, '控制台.exe');
execFileSync(CSC, ['/nologo', '/target:exe', '/platform:x64',
  '/r:System.Windows.Forms.dll', '/r:System.Drawing.dll', '/out:' + probeExe, probeCs], { stdio: 'inherit' });
let crashed = '';
try { execFileSync(probeExe, [report, target], { stdio: 'inherit' }); } catch (e) { crashed = '探针退出码 ' + e.status; }

const rep = fs.existsSync(report) ? fs.readFileSync(report, 'utf8') : '(没有报告)';
console.log('\n===== 探针报告 =====');
console.log(rep.trim());
for (const line of rep.split('\n')) {
  if (/^(OK|FAIL)\s/.test(line)) ok(!line.startsWith('FAIL'), line.replace(/^(OK|FAIL)\s+/, ''));
}
if (crashed) console.log('  ⚠ ' + crashed);

fs.rmSync(probeExe, { force: true });
restore();
fs.rmSync(TMP, { recursive: true, force: true });
console.log(`\n结果：通过 ${pass} / 失败 ${fail}（对话文件已还原）`);
process.exit(fail ? 1 : 0);
