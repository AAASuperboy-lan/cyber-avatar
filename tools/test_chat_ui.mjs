// 对话页改版自测（2026-10-14 爸爸：「对话页的没法上下滚动了／我说的话显示不全／
// 霄发出的做成无框的、我发出的带颜色、复制键做成半隐藏的」）
//
// 验的是**编出来的新 exe**（默认 data\tmp\build_console.exe），现役 控制台.exe 一点不碰。
// 用法：node tools\test_chat_ui.mjs [exe路径]
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const CSC = 'C:\\Windows\\Microsoft.NET\\Framework64\\v4.0.30319\\csc.exe';
const TMP = path.join(ROOT, 'data', 'tmp', 'chatui');
fs.rmSync(TMP, { recursive: true, force: true });
fs.mkdirSync(TMP, { recursive: true });

const target = process.argv[2] || path.join(ROOT, 'data', 'tmp', 'build_console.exe');
if (!fs.existsSync(target)) { console.error('找不到目标 exe：' + target); process.exit(2); }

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

// ---------- 造对话：爸爸这边故意插一条**很长、很多行**的（量"显示不全"），霄那边也是 ----------
const t0 = Date.now() - 2 * 60 * 60 * 1000;
const inbox = [];
const outbox = [];
const TAIL = '【这是爸爸那句话的结尾标记-不许可少一个字】';
for (let i = 0; i < 10; i++) {
  inbox.push(JSON.stringify({ t: t0 + i * 120000, from: 'master', text: `爸爸第 ${i + 1} 句：把这条留在对话页里，用来量位置。` }));
  outbox.push(JSON.stringify({ t: t0 + i * 120000 + 60000, from: 'her', kind: 'chat', text: `霄第 ${i + 1} 句：收到。` }));
}
// 超长的一条：10 行 + 结尾标记（旧的排版会把它裁掉一截）
const longLines = [];
for (let i = 1; i <= 10; i++) longLines.push(`第 ${i} 行：这是一段用来撑高气泡的长文本，里面混了英文 abcdefghijklmnopqrstuvwxyz 和数字 0123456789。`);
longLines.push(TAIL);
inbox.push(JSON.stringify({ t: t0 + 11 * 120000, from: 'master', text: longLines.join('\n') }));
outbox.push(JSON.stringify({ t: t0 + 11 * 120000 + 5000, from: 'her', kind: 'chat', text: '霄：最后一条，用来收尾。' }));
inbox.push(JSON.stringify({ t: t0 + 12 * 120000, from: 'master', text: '爸爸：最后一句话。' }));

fs.writeFileSync(path.join(CHAT_DIR, 'inbox.jsonl'), inbox.join('\n') + '\n', 'utf8');
fs.writeFileSync(path.join(CHAT_DIR, 'outbox.jsonl'), outbox.join('\n') + '\n', 'utf8');
fs.writeFileSync(path.join(CHAT_DIR, 'offset.json'), JSON.stringify({ n: inbox.length, at: Date.now() }), 'utf8');
console.log(`临时写入 ${inbox.length + outbox.length} 条对话（原文件已备份，跑完还原）`);
console.log(`目标 exe：${target}\n`);

// ---------- 探针 ----------
const probeCs = path.join(TMP, 'ChatUiProbe.cs');
fs.writeFileSync(probeCs, String.raw`
using System;
using System.Collections.Generic;
using System.Drawing;
using System.IO;
using System.Reflection;
using System.Text;
using System.Threading;
using System.Windows.Forms;

class ChatUiProbe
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
    static void Pump(int ms) { var end = DateTime.Now.AddMilliseconds(ms); while (DateTime.Now < end) { Application.DoEvents(); Thread.Sleep(20); } }
    static int Num(object o) { return o == null ? -1 : Convert.ToInt32(o); }
    static string Str(object o) { return o == null ? "" : Convert.ToString(o); }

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
        string exe = a[1];
        Application.EnableVisualStyles();
        Application.SetCompatibleTextRenderingDefault(false);

        // ⚠ 这台机器上 Assembly.LoadFrom 会报 0x80131515（.NET 把该路径当"网络位置"），
        //   改成从字节加载：不认路径，也就没有那个检查。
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
        if (tabs != null) for (int i = 0; i < tabs.TabPages.Count; i++) if (tabs.TabPages[i].Text == "对话") tabs.SelectedIndex = i;
        Pump(800);
        Call(form, "SwitchChatViewForTest", new object[] { "chat" });
        Call(form, "RenderChatForTest");
        Pump(800);

        var pnl = (Panel)Call(form, "ChatPanel");
        int panelW = pnl == null ? -1 : pnl.ClientSize.Width;
        SB.AppendLine("面板宽=" + panelW + "  " + Str(Call(form, "ChatCanvasForTest"))); Flush();

        string[] bubbles = (string[])Call(form, "ChatBubblesForTest");
        Ok(bubbles.Length >= 20, "对话页排出了 " + bubbles.Length + " 条消息", bubbles.Length.ToString());
        if (bubbles.Length == 0) { Environment.Exit(fail); }

        // 解析每条：left,right,width,height,r-g-b,scrollbars,side,text
        var L = new List<int>(); var R = new List<int>(); var Wd = new List<int>(); var H = new List<int>();
        var BG = new List<Color>(); var TX = new List<string>(); var SIDE = new List<string>();
        string canvasInfo = Str(Call(form, "ChatCanvasForTest"));
        int cw = -1;
        try { cw = int.Parse(canvasInfo.Split(new string[] { "canvasW=" }, StringSplitOptions.None)[1]); } catch { }
        foreach (string s in bubbles)
        {
            string[] parts = s.Split(new char[] { ',' }, 8);
            L.Add(int.Parse(parts[0])); R.Add(int.Parse(parts[1])); Wd.Add(int.Parse(parts[2])); H.Add(int.Parse(parts[3]));
            string[] rgb = parts[4].Split('-');
            BG.Add(Color.FromArgb(int.Parse(rgb[0]), int.Parse(rgb[1]), int.Parse(rgb[2])));
            SIDE.Add(parts[6]);
            TX.Add(parts[7]);
        }

        // ① 画布够宽：靠右的消息不许被父控件裁掉（"我说的话显示不全"的真病根）
        Ok(cw >= panelW, "★ 画布宽度 ≥ 面板宽度（靠右的消息不会被裁）", "canvasW=" + cw + " panelW=" + panelW);
        int over = 0, myCnt = 0, maxRight = 0;
        for (int i = 0; i < bubbles.Length; i++) { if (R[i] > cw) over++; if (R[i] > maxRight) maxRight = R[i]; }
        Ok(over == 0, "★ 没有一条气泡超出画布右边界（超出 = 被裁）", "超出 " + over + " 条，最右 " + maxRight + " > 画布 " + cw);

        // ② 高度够：拿**同一个字体**量一遍，气泡必须装得下（"显示不全"的第二个病根）
        var bodyFont = new Font("Microsoft YaHei UI", 10f);
        int tight = 0; string tightInfo = "";
        for (int i = 0; i < bubbles.Length; i++)
        {
            int need = TextRenderer.MeasureText(TX[i], bodyFont, new Size(Math.Max(120, Wd[i] - 2), int.MaxValue),
                TextFormatFlags.WordBreak | TextFormatFlags.TextBoxControl).Height;
            if (H[i] + 1 < need) { tight++; if (tightInfo == "") tightInfo = "第" + i + "条 need=" + need + " 实际=" + H[i] + " 宽=" + Wd[i]; }
        }
        Ok(tight == 0, "★ 每条气泡的高度都装得下自己的正文（没有一条会被切字）", tight + " 条不够：" + tightInfo);

        // ③ 长的那条必须**一个字不少**（结尾标记还在）
        bool tailOk = false; int longIdx = -1;
        for (int i = 0; i < bubbles.Length; i++) if (TX[i].Contains("结尾标记-不许可少一个字")) { tailOk = true; longIdx = i; }
        Ok(tailOk, "★ 超长的那条消息完整取到了（结尾标记还在）", tailOk ? ("第 " + longIdx + " 条") : "没找到结尾标记");

        // ④ 霄的 = 无框（跟页面同底色）；爸爸的 = 有颜色（跟页面不同色）
        Color pageBg = pnl.BackColor;
        int herFramed = 0, herCnt = 0, mePlain = 0, meCnt = 0;
        for (int i = 0; i < bubbles.Length; i++)
        {
            bool isMe = SIDE[i] == "me";
            if (isMe) { meCnt++; if (BG[i].ToArgb() == pageBg.ToArgb()) mePlain++; }
            else { herCnt++; if (BG[i].ToArgb() != pageBg.ToArgb()) herFramed++; }
        }
        Ok(herCnt > 0 && herFramed == 0, "★ 霄的消息无框（底色 = 页面底色）", herCnt + " 条里有 " + herFramed + " 条还带底色");
        Ok(meCnt > 0 && mePlain == 0, "★ 爸爸的消息带颜色（底色 ≠ 页面底色）", meCnt + " 条里有 " + mePlain + " 条没色");
        SB.AppendLine("页面底色=" + pageBg.R + "-" + pageBg.G + "-" + pageBg.B + " 霄=" + herCnt + "条 爸爸=" + meCnt + "条"); Flush();

        // ⑤ 「复制」半隐藏：平时一个都不露，悬停某条才露一个
        //   ⚠ 先把真实光标挪开、等"半隐藏"的 0.4 秒收回计时跑完 —— 不然探针窗口被挪进屏幕时
        //     光标正好压在气泡上 → MouseEnter 已经把一个「复制」露出来了（环境的锅，不是功能的锅）。
        try { Cursor.Position = new Point(5, 5); } catch { }
        Pump(800);
        string before = Str(Call(form, "ChatCopyButtonsForTest"));
        bool hoverShown = false;
        for (int i = 0; i < bubbles.Length && !hoverShown; i++)
            hoverShown = Convert.ToBoolean(Call(form, "ChatHoverBubbleForTest", new object[] { i }));
        string after = Str(Call(form, "ChatCopyButtonsForTest"));
        Ok(before.StartsWith("0/") && !before.EndsWith("/0"), "★ 「复制」平时是藏着的（半隐藏）", "初始=" + before);
        Ok(hoverShown && !after.StartsWith("0/"), "★ 鼠标停到那条消息上，「复制」才露出来", "悬停后=" + after);

        // ⑥ 滚轮：必须真的能上下滚。
        //   2026-10-14 真机实测：这台机器的滚轮是 SendMessage 直接送给**有焦点的控件**的
        //   （消息过滤器都看不到），所以真正生效的是"控件级转发"这条路 —— 这里两条都验。
        Call(form, "ChatScrollToForTest", new object[] { 1000000 });     // 先到底
        Pump(400);
        int p0 = Num(Call(form, "ChatScrollPosForTest"));
        // 控件级入口：delta>0 = 往下滚（跟真实鼠标事件 e.Delta 的正负刚好相反，包装处已取负）
        Call(form, "ChatWheelFromControlForTest", new object[] { -120 }); // 往上
        Pump(200);
        int p1 = Num(Call(form, "ChatScrollPosForTest"));
        Call(form, "ChatWheelFromControlForTest", new object[] { 240 });  // 再往下滚回来
        Pump(200);
        int p2 = Num(Call(form, "ChatScrollPosForTest"));
        // 输入框那条路（滚轮被输入框吞掉时的兜底）：走 OnChatWheel，wParam 正数 = 往上
        Call(form, "ChatScrollToForTest", new object[] { 1000000 });
        Pump(300);
        int p3 = Num(Call(form, "ChatScrollPosForTest"));
        bool inputHandled = Convert.ToBoolean(Call(form, "ChatWheelOnInputForTest", new object[] { 120 }));
        Pump(200);
        int p4 = Num(Call(form, "ChatScrollPosForTest"));
        Ok(p1 < p0, "★ 控件级滚轮：视口真的往上走了（真机就是这条路）", "pos " + p0 + " → " + p1);
        Ok(p2 > p1, "★ 往下滚：视口也能走回来", "pos " + p1 + " → " + p2);
        Ok(inputHandled && p4 < p3, "★ 滚轮被输入框拿走时也能滚（兜底）", "pos " + p3 + " → " + p4);

        // ⑦ 真的滚动条：存在、露着、拖得动（2026-10-14「拉不动」的另一半答案：以前**根本没有滚动条**）
        string sbInfo = Str(Call(form, "ChatScrollBarInfoForTest"));
        bool sbVisible = Convert.ToBoolean(Call(form, "ChatScrollBarVisibleForTest"));
        Call(form, "ChatDragScrollBarForTest", new object[] { 0 });
        Pump(300);
        int q0 = Num(Call(form, "ChatScrollPosForTest"));
        Call(form, "ChatDragScrollBarForTest", new object[] { 100000 });
        Pump(300);
        int q1 = Num(Call(form, "ChatScrollPosForTest"));
        Call(form, "ChatDragScrollBarForTest", new object[] { 800 });
        Pump(300);
        int q2 = Num(Call(form, "ChatScrollPosForTest"));
        Ok(sbInfo != "(null)", "★ 滚动条存在（以后可以拖了）", sbInfo);
        Ok(sbVisible, "★ 滚动条是露出来的（不是藏在不可见状态）", sbInfo);
        Ok(q0 < q1 && q2 > q0 && q2 < q1, "★ 拖滚动条真的能滚（顶 / 底 / 中间都对）", "顶=" + q0 + " 底=" + q1 + " 中=" + q2);

        // ⑧ 「刚才好了现在又不行了」——真机滚轮只送给**有焦点的那个控件**，
        //    所以逐个控件发真的 WM_MOUSEWHEEL，看谁身上没挂转发（以前点过「复制」就失灵）。
        Pump(300);
        var wheelResults = new System.Collections.Generic.List<string>();
        foreach (string who in new string[] { "body", "copy", "jump", "input", "area" })
        {
            // 复位：用**拖滚动条**（用户动作，不会被"翻着看时不许拽回底部"那道保险拦掉）
            Call(form, "ChatDragScrollBarForTest", new object[] { 1000000 });
            Pump(250);
            int wb = Num(Call(form, "ChatScrollPosForTest"));
            bool sent = Convert.ToBoolean(Call(form, "ChatSendWheelToForTest", new object[] { who, 120 }));
            Pump(250);
            int wa = Num(Call(form, "ChatScrollPosForTest"));
            bool moved = wa < wb;
            wheelResults.Add(who + "=" + (sent ? (moved ? "滚了" : "没动") : "没找到"));
            Ok(sent && moved, "★ 滚轮送到「" + who + "」身上也能滚（焦点落它身上也不怕）", wb + " → " + wa);
        }
        SB.AppendLine("逐控件滚轮：" + string.Join(" | ", wheelResults.ToArray()) + "；已挂转发控件数=" + Num(Call(form, "ChatWheelHookCountForTest")));
        Flush();

        // ⑨ 灵敏度（爸爸 2026-10-14：「一次能翻1/8页吗」→ 又说「要滑半天才会动起来」）
        //   最终定稿：**慢滚一格 = 1/4 屏**（≈100px，跟浏览器一格的手感一致），
        //   **连续快滚自动加速**（最多 6 倍 ≈1.5 屏/格）—— 这一页 43630px ≈ 110 屏，只有 1/8 屏/格 根本滚不到头。
        Pump(400);                                        // 先静一下，别被上一条的"连续快滚"加速影响
        Call(form, "ChatDragScrollBarForTest", new object[] { 1000000 });
        Pump(400);
        int s0 = Num(Call(form, "ChatScrollPosForTest"));
        Call(form, "ChatSendWheelToForTest", new object[] { "body", 120 });
        Pump(400);
        int s1 = Num(Call(form, "ChatScrollPosForTest"));
        int stepPx = s0 - s1;
        int viewH = -1;
        try { viewH = int.Parse(Str(Call(form, "ChatScrollInfo")).Split(new string[] { "view=" }, StringSplitOptions.None)[1].Split(' ')[0]); } catch { }
        int want = viewH > 0 ? viewH / 4 : 100;
        Ok(stepPx >= want - (want / 3 + 3) && stepPx <= want + (want / 3 + 3),
            "★ 慢滚一格 = " + stepPx + " 像素（目标 1/4 屏 = " + want + "，视口 " + viewH + "）",
            "位置 " + s0 + " → " + s1);

        // ⑨-a 连续快滚必须**自动加速**（爸爸："要滑半天才会动起来"）：连滚 5 格，后面的格子要走得更远
        Call(form, "ChatDragScrollBarForTest", new object[] { 1000000 });
        Pump(400);
        var burstSteps = new System.Collections.Generic.List<int>();
        int last = Num(Call(form, "ChatScrollPosForTest"));
        for (int k = 0; k < 5; k++)
        {
            Call(form, "ChatSendWheelToForTest", new object[] { "body", 120 });
            Pump(60);                                     // 60ms < CHAT_WHEEL_BURST_MS(260) → 算连续快滚
            int now3 = Num(Call(form, "ChatScrollPosForTest"));
            burstSteps.Add(last - now3);
            last = now3;
        }
        string burstStr = string.Join(",", burstSteps.ConvertAll<string>(delegate (int v) { return v.ToString(); }).ToArray());
        Ok(burstSteps.Count >= 4 && burstSteps[burstSteps.Count - 1] > burstSteps[0] * 2,
            "★ 连续快滚自动加速（连滚 5 格：" + burstStr + "）",
            "第一格 " + (burstSteps.Count > 0 ? burstSteps[0] : -1) + " → 最后一格 " + (burstSteps.Count > 0 ? burstSteps[burstSteps.Count - 1] : -1));
        SB.AppendLine("加速实测：" + burstStr + "（每格像素）"); Flush();

        // ⑨-b 一格滚轮**落在页面空白（Panel）上**时也必须只走一次（不是被父控件层层再滚一遍）。
        //   2026-10-14 真机实测：落在气泡上 49px、落在页面空白上 245px —— 因为 WinForms 会把没标记
        //   Handled 的滚轮继续往父控件传，而父链（对话面板→TabPage→TabControl→窗体）每层都挂着同一个
        //   转发 → 一格被处理 5 次。前面那几条断言只把滚轮发给气泡，正好绕过了这条路（测试盲区）。
        Pump(400);
        Call(form, "ChatDragScrollBarForTest", new object[] { 1000000 });
        Pump(400);
        int a0 = Num(Call(form, "ChatScrollPosForTest"));
        bool aHandled = Convert.ToBoolean(Call(form, "ChatSendWheelToForTest", new object[] { "area", 120 }));
        Pump(400);
        int a1 = Num(Call(form, "ChatScrollPosForTest"));
        int areaStep = a0 - a1;
        Ok(aHandled && areaStep >= want - (want / 3 + 3) && areaStep <= want + (want / 3 + 3),
            "★ 一格滚轮落在**页面空白**上也是 " + areaStep + " 像素（不是被滚 5 遍）",
            "位置 " + a0 + " → " + a1 + "（目标 " + want + "，1/4 屏）");
        SB.AppendLine("空白处滚轮：pos " + a0 + " → " + a1 + "（" + areaStep + "px，目标 " + want + "）"); Flush();

        SB.AppendLine("滚轮：底部pos=" + p0 + " 上滚后=" + p1 + " 下滚后=" + p2); Flush();
        SB.AppendLine("复制：初始=" + before + " 悬停后=" + after + " 画布=" + canvasInfo); Flush();

        // ⑩ 开场那一段空白（爸爸 2026-10-14：「原来是刚开始的有一段是有问题的，后面是正常的」）
        //    真机启动顺序是：**视口高度还没量出来（=0）就先排了一次版**，并顺手"滚到底" ——
        //    那时目标位被算成「内容高 - 0 + 22 = 内容高 + 22」，比合法上限多整整一个视口，
        //    画布整块落到内容外面 → 开场就是空的一屏，得自己往上滚过一屏才"恢复"。
        //    这里两条路都验：① 视口=0 时不许写位置；② 用户翻着看时内容变矮，位置必须被夹回界内。
        int viewW = pnl.ClientSize.Width, viewH0 = pnl.ClientSize.Height;
        Call(form, "ChatDragScrollBarForTest", new object[] { 1000000 });      // 先到底（合法位置）
        Pump(250);
        int bottomPos = Num(Call(form, "ChatScrollPosForTest"));
        pnl.ClientSize = new Size(viewW, 0);                                   // 模拟"窗口还没显示"
        Call(form, "ChatScrollToForTest", new object[] { 1000000 });           // 启动时那次"滚到底"
        int posAtZeroView = Num(Call(form, "ChatScrollPosForTest"));
        Ok(posAtZeroView <= bottomPos + 2,
            "★ 视口高=0 时一个字都不写（启动那一下不会把画布丢到内容外面）",
            "到底=" + bottomPos + " 视口0时=" + posAtZeroView);
        pnl.ClientSize = new Size(viewW, viewH0);                              // 窗口真正显示出来
        Pump(250);

        // ② 用户在翻历史（不是贴底），此时内容变矮（整排 / 400 条窗口滚掉最老一条）
        //    → 程序自己发起的"原位"必须**夹进合法范围**，不能因为"不许拽用户回底部"就干脆不夹。
        Call(form, "ChatDragScrollBarForTest", new object[] { 1000000 });
        Pump(250);
        int maxBefore = -1;
        try { maxBefore = int.Parse(Str(Call(form, "ChatScrollInfo")).Split(new string[] { " max=" }, StringSplitOptions.None)[1].Split(' ')[0]); } catch { }
        //    ⚠ 上翻的量必须**小于**视口变化的量（这里 20 < 200）：这样旧位置会正好落进那道保险的
        //      触发区间（夹取后的值 ≥ 上限-2），旧代码"直接 return 不夹"才会露出马脚。
        Call(form, "ChatUserScrollUpForTest", new object[] { Math.Max(0, maxBefore - 20) });   // 往上翻一点，标记"翻着看"
        Pump(250);
        int posUp = Num(Call(form, "ChatScrollPosForTest"));
        pnl.ClientSize = new Size(viewW, viewH0 + 200);                        // 视口变高 = 上限变小（等价于内容变矮）
        Pump(250);
        Call(form, "ChatScrollToForTest", new object[] { posUp });             // 重排里那条"整排·原位"
        Pump(250);
        string info2 = Str(Call(form, "ChatScrollInfo"));
        int pos2 = -1, max2 = -1, content2 = -1, view2 = -1;
        try
        {
            pos2 = int.Parse(info2.Split(new string[] { "pos=" }, StringSplitOptions.None)[1].Split(' ')[0]);
            content2 = int.Parse(info2.Split(new string[] { "content=" }, StringSplitOptions.None)[1].Split(' ')[0]);
            view2 = int.Parse(info2.Split(new string[] { "view=" }, StringSplitOptions.None)[1].Split(' ')[0]);
            max2 = int.Parse(info2.Split(new string[] { " max=" }, StringSplitOptions.None)[1].Split(' ')[0]);
        }
        catch { }
        Ok(pos2 <= max2, "★ 位置上界：翻着看时也不会卡在内容外面（位置 ≤ 合法上限）", "pos=" + pos2 + " max=" + max2);
        int blankStrip = view2 - (content2 - pos2);          // 视口底部留出的空白条（正常情况下就是排版留的 22px 余白）
        Ok(blankStrip <= 30 || content2 <= view2,
            "★ 画布盖满视口（底部最多留 22px 余白，不会留一整段空白）",
            "内容高=" + content2 + " pos=" + pos2 + " 视口=" + view2 + " 空白条=" + blankStrip);
        SB.AppendLine("开场空白两项：视口0时pos=" + posAtZeroView + "；变矮后 " + info2); Flush();
        pnl.ClientSize = new Size(viewW, viewH0);
        Pump(200);

        Environment.Exit(fail);
        return fail;
    }
}
`, 'utf8');

const probeExe = path.join(ROOT, '控制台probe_chatui.exe');
// ⚠ Assembly.LoadFrom 加载"应用基目录之外"的程序集会报 0x80131515（.NET 把子目录当远程位置），
//   所以先把目标 exe 复制到探针同目录再加载，跑完删掉。
const staged = path.join(ROOT, '控制台probe_target.exe');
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
