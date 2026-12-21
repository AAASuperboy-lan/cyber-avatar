// tools/measure_chat_render.mjs —— 量"对话页重排一次要多久"（2026-10-14 爸爸：
//   「刚才好了，现在又不行了，会不会是有延迟」）
//
// 为什么量这个：这页每条消息 = Label + TextBox(+「复制」按钮)，一页最多 400 条。
// 消息一旦超过 400 条，**每来一条新消息**「最近 400 条」这个窗口就会滑动，
// 而滑动的判定是"最早那条变了"→ 整页重建。重建期间 UI 线程在忙，
// 滚轮事件只能排队 → 看起来就是"滚动卡住/没反应/过一会儿才动"，也就是"有延迟"。
//
// 用法：node tools\measure_chat_render.mjs [exe路径] [消息条数]
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const CSC = 'C:\\Windows\\Microsoft.NET\\Framework64\\v4.0.30319\\csc.exe';
const TMP = path.join(ROOT, 'data', 'tmp', 'perf');
fs.rmSync(TMP, { recursive: true, force: true });
fs.mkdirSync(TMP, { recursive: true });

const target = process.argv[2] || path.join(ROOT, 'data', 'tmp', 'build_console.exe');
const total = Number(process.argv[3] || 400);
if (!fs.existsSync(target)) { console.error('找不到 exe：' + target); process.exit(2); }

// 备份真实对话文件（跑完还原）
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

// 造 total 条消息（一半她、一半爸爸；都长到能出「复制」按钮）
const t0 = Date.now() - total * 60000;
const inbox = [];
const outbox = [];
const body = '这是一条用来量渲染耗时的消息，长度中等，大概会占两三行，' +
  '里面还夹一点英文 abcdefghijklmnopqrstuvwxyz 和数字 0123456789 好让换行更像真的。';
for (let i = 0; i < Math.floor(total / 2); i++) {
  inbox.push(JSON.stringify({ t: t0 + i * 120000, from: 'master', text: `爸爸第 ${i + 1} 条：${body}` }));
  outbox.push(JSON.stringify({ t: t0 + i * 120000 + 60000, from: 'her', kind: 'chat', text: `霄第 ${i + 1} 条：收到，${body}` }));
}
fs.writeFileSync(path.join(CHAT_DIR, 'inbox.jsonl'), inbox.join('\n') + '\n', 'utf8');
fs.writeFileSync(path.join(CHAT_DIR, 'outbox.jsonl'), outbox.join('\n') + '\n', 'utf8');
fs.writeFileSync(path.join(CHAT_DIR, 'offset.json'), JSON.stringify({ n: inbox.length, at: Date.now() }), 'utf8');
console.log(`临时写入 ${inbox.length + outbox.length} 条消息（原文件已备份，跑完还原）\n`);

const probeCs = path.join(TMP, 'PerfProbe.cs');
fs.writeFileSync(probeCs, String.raw`
using System;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Reflection;
using System.Text;
using System.Threading;
using System.Windows.Forms;

class PerfProbe
{
    static StringBuilder SB = new StringBuilder();
    static string OUT = "";
    static void W(string s) { SB.AppendLine(s); try { File.WriteAllText(OUT, SB.ToString(), new UTF8Encoding(false)); } catch { } }
    static object F(object o, string n) { var f = o.GetType().GetField(n, BindingFlags.NonPublic | BindingFlags.Instance | BindingFlags.Public); return f == null ? null : f.GetValue(o); }
    static void SetF(object o, string n, object v) { var f = o.GetType().GetField(n, BindingFlags.NonPublic | BindingFlags.Instance | BindingFlags.Public); if (f != null) f.SetValue(o, v); }
    static object Call(object o, string n, params object[] a) { var m = o.GetType().GetMethod(n, BindingFlags.NonPublic | BindingFlags.Instance | BindingFlags.Public); return m == null ? null : m.Invoke(o, a); }
    static void Pump(int ms) { var end = DateTime.Now.AddMilliseconds(ms); while (DateTime.Now < end) { Application.DoEvents(); Thread.Sleep(10); } }
    static int Num(object o) { return o == null ? -1 : Convert.ToInt32(o); }
    static double TimeMs(Action a) { var sw = Stopwatch.StartNew(); a(); sw.Stop(); return sw.Elapsed.TotalMilliseconds; }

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
        form.ClientSize = new Size(1180, 700);
        form.Show();
        Pump(500);
        var tabs = (TabControl)F(form, "tabs");
        if (tabs != null) for (int i = 0; i < tabs.TabPages.Count; i++) if (tabs.TabPages[i].Text == "对话") tabs.SelectedIndex = i;
        Pump(700);
        Call(form, "SwitchChatViewForTest", new object[] { "chat" });

        // ① 冷启动那次整页重建
        double tCold = TimeMs(delegate { Call(form, "RenderChatForTest"); });
        Pump(400);
        int cards = Num(Call(form, "ChatMsgControlsForTest"));
        W("卡片数=" + cards + "  冷启动整页重建=" + Math.Round(tCold) + " ms");

        // ② 再来一条新消息：模拟真实刷新（走"跟最新"那条增量路）
        string chatDir = Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "data", "console_chat");
        double tAdd = TimeMs(delegate {
            File.AppendAllText(Path.Combine(chatDir, "outbox.jsonl"),
                "{\"t\":" + DateTimeOffset.UtcNow.ToUnixTimeMilliseconds() + ",\"who\":\"xiao\",\"kind\":\"chat\",\"text\":\"新来的一条" + new string('字', 30) + "\"}\n",
                new UTF8Encoding(false));
            Pump(2600);      // 让定时刷新跑一轮
        });
        int cards2 = Num(Call(form, "ChatMsgControlsForTest"));
        W("新消息后卡片数=" + cards2 + "  「新消息→重排」这轮耗时≈" + Math.Round(tAdd) + " ms（含 2.6 秒等定时器）");
        W("重排次数=" + Num(Call(form, "ChatRenderCount")));

        // ③ 窗口滑动（>400 条之后每来一条都会"整页重建"）时到底重建几次
        int r0 = Num(Call(form, "ChatRenderCount"));
        double tSlide = TimeMs(delegate {
            for (int k = 0; k < 3; k++)
            {
                File.AppendAllText(Path.Combine(chatDir, "outbox.jsonl"),
                    "{\"t\":" + (DateTimeOffset.UtcNow.ToUnixTimeMilliseconds() + k) + ",\"who\":\"xiao\",\"kind\":\"chat\",\"text\":\"滑动测试第 " + k + " 条" + new string('字', 20) + "\"}\n",
                    new UTF8Encoding(false));
                Pump(2600);
            }
        });
        int r1 = Num(Call(form, "ChatRenderCount"));
        W("连来 3 条新消息：重排次数 " + r0 + " → " + r1 + "（每条都会整页重建的话就是 +3）");
        W("这 3 条总共耗时≈" + Math.Round(tSlide) + " ms（含 3×2.6 秒等定时器）");
        Environment.Exit(0);
        return 0;
    }
}
`, 'utf8');

const probeExe = path.join(ROOT, '控制台probe_perf.exe');
const staged = path.join(ROOT, '控制台probe_target.exe');
fs.copyFileSync(target, staged);
const report = path.join(TMP, 'report.txt');
execFileSync(CSC, ['/nologo', '/target:exe', '/platform:x64', '/r:System.Windows.Forms.dll', '/r:System.Drawing.dll', '/out:' + probeExe, probeCs], { stdio: 'inherit' });
try { execFileSync(probeExe, [report, staged], { stdio: 'inherit' }); } catch (e) { console.log('探针退出码 ' + e.status); }

console.log('===== 性能报告 =====');
console.log(fs.existsSync(report) ? fs.readFileSync(report, 'utf8').trim() : '(没有报告)');
fs.rmSync(probeExe, { force: true });
fs.rmSync(staged, { force: true });
restore();
fs.rmSync(TMP, { recursive: true, force: true });
console.log('\n（对话文件已还原）');
