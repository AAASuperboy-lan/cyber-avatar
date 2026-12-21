// 长历史自测（爸爸 2026-10-14：「要不直接把出现问题的一小段（前面的那一段）切掉」）
//
// 真病根：**Windows 的窗口坐标/绘图是 16 位（±32767）**。整页内容一旦超过它，
//   画布 Top 就被钉死在 -32768 不再跟手 → 视口死死卡在内容中段：往下滚怎么都不动，
//   往回滚到 32767 以下才"开始真正滑动"（真机实测 pos=42327 而 canvasTop=-32768）。
//   现在的对策：**从最新往回累计高度，只保留装得进 CHAT_MAX_CONTENT_H(28000) 的那些**。
//
// 这个自测就钉三件事：
//   ① 内容高 ≤ 安全线（切过了）
//   ② **canvasTop == -pos**（画布真的跟手，没有被 16 位上限夹住）
//   ③ 最新那条还在底部、能看见（切掉的是最早那段，不是最新）
//
// ⚠ 会临时替换 data\console_chat\*.jsonl，跑完原样还原。
// 用法：node tools\test_chat_longhist.mjs [exe路径]（默认 data\tmp\build_console.exe）
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const CSC = 'C:\\Windows\\Microsoft.NET\\Framework64\\v4.0.30319\\csc.exe';
const TMP = path.join(ROOT, 'data', 'tmp', 'chatlong');
fs.rmSync(TMP, { recursive: true, force: true });
fs.mkdirSync(TMP, { recursive: true });

let pass = 0, fail = 0;
const ok = (c, l, extra = '') => { if (c) { pass++; console.log('  ✅ ' + l); } else { fail++; console.log('  ❌ ' + l + (extra ? '  → ' + extra : '')); } };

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

// 420 条消息：按真机平均 ~107px/条算，整页会到 ~43,000px（远超过 32767 那条线）
// ⚠ 每条故意写得够长（≈100px/条）：这样 400 条就超过 32767，旧代码那条"画布被夹住"才复现得出来。
const t0 = Date.now() - 72 * 60 * 60 * 1000;
const TAIL = '（这条还得再长一点，好让每张卡片都有一百多像素高，加起来稳稳超过坐标上限那条线。）';
const inbox = []; const outbox = [];
for (let i = 0; i < 210; i++) {
  inbox.push(JSON.stringify({ t: t0 + i * 60000, from: 'master', text: `爸爸第 ${i + 1} 句：这是用来把对话页撑到坐标上限之外的普通消息。${TAIL}` }));
  outbox.push(JSON.stringify({ t: t0 + i * 60000 + 30000, from: 'her', kind: 'chat', text: `霄第 ${i + 1} 句：收到啦，这条也是普通长度的回复，用来把页面撑长一点。${TAIL}` }));
}
inbox.push(JSON.stringify({ t: t0 + 211 * 60000, from: 'master', text: 'MARK_最新 这是最新的一条，必须还在底部看得见。' }));
fs.writeFileSync(path.join(CHAT_DIR, 'inbox.jsonl'), inbox.join('\n') + '\n', 'utf8');
fs.writeFileSync(path.join(CHAT_DIR, 'outbox.jsonl'), outbox.join('\n') + '\n', 'utf8');
fs.writeFileSync(path.join(CHAT_DIR, 'offset.json'), JSON.stringify({ n: inbox.length, at: Date.now() }), 'utf8');
console.log(`临时写入 ${inbox.length + outbox.length} 条对话（足以超过 32767px 坐标上限）\n`);

const probeCs = path.join(TMP, 'LongProbe.cs');
fs.writeFileSync(probeCs, String.raw`
using System;
using System.Drawing;
using System.IO;
using System.Reflection;
using System.Text;
using System.Threading;
using System.Windows.Forms;

class LongProbe
{
    static StringBuilder SB = new StringBuilder();
    static string OUT = "";
    static void Flush() { try { File.WriteAllText(OUT, SB.ToString(), new UTF8Encoding(false)); } catch { } }
    static object F(object o, string n) { var f = o.GetType().GetField(n, BindingFlags.NonPublic | BindingFlags.Instance | BindingFlags.Public); return f == null ? null : f.GetValue(o); }
    static void SetF(object o, string n, object v) { var f = o.GetType().GetField(n, BindingFlags.NonPublic | BindingFlags.Instance | BindingFlags.Public); if (f != null) f.SetValue(o, v); }
    static object Call(object o, string n, params object[] a) { var m = o.GetType().GetMethod(n, BindingFlags.NonPublic | BindingFlags.Instance | BindingFlags.Public); return m == null ? null : m.Invoke(o, a); }
    static void Pump(int ms) { var end = DateTime.Now.AddMilliseconds(ms); while (DateTime.Now < end) { Application.DoEvents(); Thread.Sleep(20); } }
    static int Field(string info, string key) { try { return int.Parse(info.Split(new string[] { key }, StringSplitOptions.None)[1].Split(' ')[0]); } catch { return -1; } }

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
        Pump(1200);

        var canvas = (Control)F(form, "chatContent");
        string info = Convert.ToString(Call(form, "ChatScrollInfo"));
        int pos = Field(info, "pos="), content = Field(info, "content="), view = Field(info, "view=");
        int cards = Field(info, "cards="), lastBottom = Field(info, "lastBubble=");
        int canvasTop = Field(info, "canvasTop=");
        SB.AppendLine("canvas=" + canvas.Width + "x" + canvas.Height + "  " + info + "\n");

        // ① 内容被切回安全线内
        if (content > 0 && content <= 28500) { pass_ok("★ 内容高 " + content + "px ≤ 安全线 28500（最早那一大段已切掉）"); }
        else { pass_fail("★ 内容高 " + content + "px 没有压回安全线内（应当 ≤ 28500）"); }
        // ② 画布真的跟手：canvasTop 必须等于 -pos（被夹住就是 -32768）
        if (canvasTop == -pos) { pass_ok("★ 画布跟手：canvasTop=" + canvasTop + " == -pos（没有被 16 位上限夹在 -32768）"); }
        else { pass_fail("★ 画布被坐标上限夹住了：canvasTop=" + canvasTop + " 而 -pos=" + (-pos)); }
        // ③ 最新那条还在底部看得见
        if (lastBottom > 0 && Math.Abs((content - 8) - lastBottom) < 60) { pass_ok("★ 最新一条仍在底部（lastBubble=" + lastBottom + " ≈ 内容高-8）"); }
        else { pass_fail("★ 最新一条的位置不对：lastBubble=" + lastBottom + " 内容高=" + content); }
        // ④ 确实切过（卡片数少于 400 条上限）
        if (cards > 0 && cards < 421) { pass_ok("★ 保留了最新 " + cards + " 条（原始 421 条，切掉了 " + (421 - cards) + " 条）"); }
        else { pass_fail("★ 卡片数异常：" + cards); }
        // ⑤ 滚到最上、再滚回最下，位置与画布始终一致（长距离滚动不再"卡住"）
        Call(form, "ChatDragScrollBarForTest", new object[] { 0 });
        Pump(500);
        string info0 = Convert.ToString(Call(form, "ChatScrollInfo"));
        int pos0 = Field(info0, "pos="), top0 = Field(info0, "canvasTop=");
        Call(form, "ChatDragScrollBarForTest", new object[] { 1000000 });
        Pump(500);
        string info1 = Convert.ToString(Call(form, "ChatScrollInfo"));
        int pos1 = Field(info1, "pos="), top1 = Field(info1, "canvasTop=");
        if (pos0 == 0 && top0 == 0 && pos1 == content - view + 22 && top1 == -pos1) { pass_ok("★ 拖到最上/最下都对：0→" + pos1 + "（画布 " + top0 + "→" + top1 + "）"); }
        else { pass_fail("★ 拖到最上/最下不对：pos " + pos0 + "→" + pos1 + "，canvasTop " + top0 + "→" + top1); }
        Flush();
        Environment.Exit(failCount);
        return failCount;
    }
    static int passCount = 0, failCount = 0;
    static void pass_ok(string s) { passCount++; SB.AppendLine("OK   " + s); Flush(); }
    static void pass_fail(string s) { failCount++; SB.AppendLine("FAIL " + s); Flush(); }
}
`, 'utf8');

const probeExe = path.join(ROOT, '控制台probe_long.exe');
const staged = path.join(ROOT, '控制台probe_long_target.exe');
const target = process.argv[2] || path.join(ROOT, 'data', 'tmp', 'build_console.exe');
fs.copyFileSync(target, staged);
const report = path.join(TMP, 'report.txt');
execFileSync(CSC, ['/nologo', '/target:exe', '/platform:x64',
  '/r:System.Windows.Forms.dll', '/r:System.Drawing.dll', '/out:' + probeExe, probeCs], { stdio: 'inherit' });
let crashed = '';
try { execFileSync(probeExe, [report, staged], { stdio: 'inherit' }); } catch (e) { crashed = '探针退出码 ' + e.status; }

const rep = fs.existsSync(report) ? fs.readFileSync(report, 'utf8') : '(没有报告)';
console.log('===== 探针报告 =====');
console.log(rep.trim());
console.log('');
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
