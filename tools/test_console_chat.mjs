// 控制台对话窗口自测（2026-09-29 爸爸要的）
//   「增加控制台端的对话窗口（单独签页），可脱离 QQ 在此端口聊天或下达任务指令，
//     此窗口内发布和完成的任务和"霄"本体同步，此窗口代替指令台，也具有查看完成过的任务的记录的页。」
//
// 两部分都测：
//   ① JS 侧（对话通道本身）：data\console_chat\inbox.jsonl → 她处理 → outbox.jsonl
//      —— 真的起一个 bot（假 transport），塞一句「状态」进去，断言她回的话落在 outbox，
//         并且这句话进了她的聊天日志（console 这个"伪群"，跟 QQ 里同一套记忆）
//   ② C# 侧（控制台窗口）：真编译 exe + 反射构造窗口，断言「对话」页签在、控件齐、
//      「指令台」没了、新增「任务记录」页、点发送真的把话写进 inbox、任务记录页能读出履历
// 用法：node tools/test_console_chat.mjs
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const CSC = 'C:\\Windows\\Microsoft.NET\\Framework64\\v4.0.30319\\csc.exe';
const TMP = path.join(ROOT, 'data', 'tmp', 'consolechat');
fs.rmSync(TMP, { recursive: true, force: true });
fs.mkdirSync(TMP, { recursive: true });

let pass = 0, fail = 0;
const ok = (c, l, extra = '') => { if (c) { pass++; console.log('  ✅ ' + l); } else { fail++; console.log('  ❌ ' + l + (extra ? '  → ' + extra : '')); } };

// ===================== ① JS 侧：对话通道 =====================
const CHAT_DIR = path.join(TMP, 'chat');
process.env.CYBER_AVATAR_CONSOLE_CHAT_DIR = CHAT_DIR;
process.env.CYBER_AVATAR_CONFIG = path.join(TMP, 'config.json');
process.env.CYBER_AVATAR_LOG_DIR = path.join(TMP, 'logs');
process.env.CYBER_AVATAR_PERSONA_DIR = path.join(TMP, 'persona');
process.env.CYBER_AVATAR_PANEL_LOG = path.join(TMP, 'panel_log.txt');
process.env.CYBER_AVATAR_TASKS_DIR = path.join(TMP, 'persona');
process.env.CYBER_AVATAR_REMINDERS = path.join(TMP, 'reminders.json');
process.env.CYBER_AVATAR_DM_WHITELIST = path.join(TMP, 'dm_wl.json');

fs.writeFileSync(process.env.CYBER_AVATAR_CONFIG, JSON.stringify({
  owner_qq: '100000001', target_qq: '100000000', master_qq: '100000000', spirit_name: '霄',
  deepseek: {}, napcat: { self_id: '100000001' }, sleep: { enabled: false }, pc: {}, vision: {}, agent: {},
  behavior: { avatar_active: true, manual_mode: true, reply_delay_min: 0, reply_delay_max: 0 },
  features: {}, dm_whitelist: { enabled: true }, groups: { '999000321': { allowed: true, nickname: '好刀啊' } },
}), 'utf8');

const CC = await import('../src/console_chat.js');
const { AvatarBot } = await import('../src/bot.js');
const { loadConfig, resetCache } = await import('../src/config.js');

console.log('== ①-1 通道基本读写 ==');
ok(CC.CONSOLE_GID === 'console', '伪群号是 console', CC.CONSOLE_GID);
CC.appendInbox('第一条');
CC.appendInbox('第二条');
let got = CC.readNewInbox({});
ok(got.items.length === 2 && got.items[0].text === '第一条', '两条都读到了', JSON.stringify(got.items.map((x) => x.text)));
CC.saveInboxOffset(got.next);
ok(CC.readNewInbox({}).items.length === 0, 'offset 记账后不会重复读');
CC.appendOut('我在', { kind: 'chat' });
CC.appendOut('做完了', { kind: 'task', task: { what: '写周报', status: 'ok' } });
const tail = CC.readTail(10);
console.log('  窗口里会看到：' + tail.map((x) => `${x.side === 'me' ? '爸爸' : '霄'}：${x.text}`).join(' | '));
ok(tail.length === 4 && tail[0].side === 'me' && tail[3].side === 'her', 'inbox/outbox 合并成一条时间线', String(tail.length));
ok(tail.some((x) => x.kind === 'task' && x.task && x.task.what === '周报' ? false : x.kind === 'task'), '任务回报带 kind=task（窗口里标「做事回报」）');
CC.clearChat();
ok(CC.readTail(10).length === 0, '清屏把窗口内容清掉了');
ok(fs.existsSync(path.join(CHAT_DIR, 'inbox.jsonl')), '清屏后文件还在（只是空的，不影响后续收发）');

console.log('\n== ①-2 端到端：窗口里发一句 → 她回执落在窗口里 ==');
const said = [];
const transport = {
  name: 'stub', isConnected: () => false, start() {}, stop() {}, setHandler() {},
  async call() { return { status: 'ok', retcode: 0, data: {} }; },
  async sendGroup() { return 'g1'; },
  async sendPrivate(qq, text) { said.push({ qq, text: String(text) }); return 'p1'; },
  async sendGroupPoke() { return true; }, async getGroupList() { return []; },
};
const bot = new AvatarBot(transport, { aiMode: 'mock' });
bot.tickPanel = async () => { };
resetCache();
CC.appendInbox('状态');
await bot.tickConsoleChat(loadConfig());
const after = CC.readTail(10);
console.log('  窗口里：' + after.map((x) => `${x.side === 'me' ? '爸爸' : '霄'}：${x.text.replace(/\n/g, ' ')}`).join(' | '));
ok(after.some((x) => x.side === 'her' && /状态/.test(x.text)), '★ 她的回执出现在对话窗口里', JSON.stringify(after.map((x) => x.text)));
ok(said.length === 0, '★ 回执**没有**走 QQ 私聊（真正"脱离 QQ"）', JSON.stringify(said));
ok(CC.readNewInbox({}).items.length === 0, 'offset 前进，同一句不会重复处理');
const conLog = path.join(TMP, 'logs', 'console.jsonl');
const logText = fs.existsSync(conLog) ? fs.readFileSync(conLog, 'utf8') : '';
ok(logText.includes('状态'), '这句进了她的聊天日志（console 伪群）——和 QQ 里同一套记忆', logText.slice(0, 80));

console.log('\n== ①-3 任务记录：控制台里的活也写她的履历 ==');
const { recordTask, readTaskLog } = await import('../src/task_log.js');
recordTask('console', { by: '爸爸(100000000)', what: '整理周报', evidence: 'C:\\x\\周报.docx', status: 'ok' });
const rows = readTaskLog('console');
ok(rows.length === 1 && rows[0].what === '整理周报', '控制台通道有独立履历文件 tasks_console.md', JSON.stringify(rows[0] || null));
ok(rows[0].status === 'ok' && /周报\.docx/.test(rows[0].evidence), '产物证据也记下了', rows[0].evidence);

console.log('\n== ①-4 同一句话绝不能被反复回答（2026-10-01 真事故）==');
{
  // 现场：setInterval 每 2 秒叫一次 tickPanel，**不等上一轮跑完**；她在控制台里干的活要十几秒，
  //       于是同一句话被读了又读 —— 实测一条「帮我看一下内存还剩多少」7 分钟里被答了 5 次，
  //       同一批工具重复调了 4 遍（控制台窗口里堆了 300 多条重复回执）。
  // 现在：① tickPanelGuarded 防重入（上一轮没完就跳过）；② offset 一条一条记账。
  const { AvatarBot: AB } = await import('../src/bot.js');
  let ran = 0;
  const slow = new AB(transport, { aiMode: 'mock' });
  slow.tickPanel = async () => { ran++; await new Promise((r) => setTimeout(r, 120)); };
  const p1 = slow.tickPanelGuarded();
  const p2 = slow.tickPanelGuarded();          // 上一轮还在跑时来的第二轮
  const [r1, r2] = await Promise.all([p1, p2]);
  ok(ran === 1, '★ 上一轮没跑完时，这一轮**直接跳过**（tickPanel 只跑了一次）', String(ran));
  ok(r1 === true && r2 === false, '返回值能看出"这轮跑了/这轮跳过了"', JSON.stringify([r1, r2]));
  await slow.tickPanelGuarded();
  ok(ran === 2, '上一轮结束后，下一轮正常跑', String(ran));

  // 慢活也要一条一条记账：处理到一半时，offset 已经前进了，不会整批重来
  CC.clearChat();
  CC.appendInbox('第一句');
  CC.appendInbox('第二句');
  const seen = [];
  const slow2 = new AB(transport, { aiMode: 'mock' });
  slow2.tickPanel = async () => { };
  slow2.handleOwnerCommand = async (t) => { seen.push(t); throw new Error('模拟她这轮中途崩了'); };
  await slow2.tickConsoleChat(loadConfig());
  ok(seen.length === 2, '（前提）两句都被处理过', JSON.stringify(seen));
  ok(CC.readNewInbox({}).items.length === 0, '★ 处理完就不该再被读出来（offset 一条一条前进，不会整批重来）', JSON.stringify(CC.readNewInbox({}).items));
}

// ===================== ② C# 侧：控制台窗口 =====================
console.log('\n== ①-5 行数缩水 / 结尾没换行也要读得出新消息（2026-10-01 真事）==');
{
  // 真实现场：爸爸在窗口里发了一句「帮我看一下现在内存还剩多少」，她半天没理。
  //   原因：offset 记的是**行号**（n=10），而 inbox 被还原/清理过只剩 9 行 →
  //   新写进来的那句正好是第 10 行 → `lines.slice(10, …)` 是空的 → **永远读不出来**。
  CC.clearChat();
  CC.appendInbox('第一句');
  CC.appendInbox('第二句');
  const g = CC.readNewInbox({});
  CC.saveInboxOffset(g.next, g.at);
  ok(CC.readNewInbox({}).items.length === 0, '（前提）两句都记账了');

  const inboxFile = CC.chatPaths().inbox;
  const kept = fs.readFileSync(inboxFile, 'utf8').split('\n').filter(Boolean).slice(-1);   // 只留最后一行（模拟被清理过）
  fs.writeFileSync(inboxFile, kept.join('\n') + '\n', 'utf8');
  CC.appendInbox('缩水之后的新消息');
  const g2 = CC.readNewInbox({});
  ok(g2.items.length === 1 && g2.items[0].text === '缩水之后的新消息',
    '★ 行数缩水后新消息照样读得出来（时间闸门兜底，不再"要等下一条顶一下"）', JSON.stringify(g2.items.map((x) => x.text)));
  CC.saveInboxOffset(g2.next, g2.at);
  ok(CC.readNewInbox({}).items.length === 0, '而老消息不会被重放（还是那句话：比 at 早的一律当已处理）');

  // 手工写过的文件结尾没有换行 → 新记录会粘在上一行尾巴上，两行一起废掉
  fs.writeFileSync(inboxFile, JSON.stringify({ t: Date.now() - 5000, from: 'master', text: '手工写的一行' }), 'utf8');   // 故意不留 \n
  CC.appendInbox('紧跟其后的一句');
  const raw = fs.readFileSync(inboxFile, 'utf8');
  const linesOk = raw.split('\n').filter(Boolean).every((l) => { try { JSON.parse(l); return true; } catch { return false; } });
  ok(linesOk, '★ 文件结尾没换行时，先补一个换行再写（不会把两行粘成一行废掉）', raw.slice(-80));
  const g3 = CC.readNewInbox({});
  ok(g3.items.some((x) => x.text === '紧跟其后的一句'), '补换行之后那句照样读得到', JSON.stringify(g3.items.map((x) => x.text)));
}

// ===================== ② C# 侧：控制台窗口 =====================
console.log('\n== ② 控制台窗口（真 exe + 反射）==');
// 🔒 2026-10-01：这个探针要往**真的** data\console_chat\inbox.jsonl 里写一句「自测：状态」
//   （验证"点发送真的落盘"）。跑完必须**原样还原**，否则爸爸的对话窗口里会攒一堆
//   「自测：状态」和她对它的回复（他已经在窗口里看到过一堆了）。
//   ⚠ 注意：上面的 CHAT_DIR 指的是**测试临时目录**，这里必须单指真实目录。
const REAL_CHAT_DIR = path.join(ROOT, 'data', 'console_chat');
const CHAT_BK = path.join(TMP, 'chatbackup');
fs.mkdirSync(CHAT_BK, { recursive: true });
// ⚠ 2026-10-01 再加两个要还原的东西：
//   · session.json（控制台对话的 agent 状态，2026-10-01 新增）—— 探针那句自测会被**正在运行的她**读走并记进状态，
//     上次就是这么在她窗口里留下一条"自测"的上文、连开机那句"我回来了"都在说自测的事。
//   · data\logs\console.jsonl —— 她处理自测那句时会往聊天日志里写两行（她的话 + 回执），
//     跑完按字节剪回去（见下面 conLogSize）。
const CHAT_FILES = ['inbox.jsonl', 'outbox.jsonl', 'offset.json', 'session.json'];
const chatHad = {};
for (const f of CHAT_FILES) {
  chatHad[f] = fs.existsSync(path.join(REAL_CHAT_DIR, f));
  if (chatHad[f]) fs.copyFileSync(path.join(REAL_CHAT_DIR, f), path.join(CHAT_BK, f));
}
const CON_LOG = path.join(ROOT, 'data', 'logs', 'console.jsonl');
const conLogSize = fs.existsSync(CON_LOG) ? fs.statSync(CON_LOG).size : -1;
// 🧹 兜底二：万一那句自测还是被她本体读走了（上面改写 t 是抢时间的），她会顺手把"我说过的话"
//    写进两处长期/短期记忆 —— 这两份也照原样还原（self_console.md 是纯文件，没有任何内存缓存，
//    改回去就生效；agent_memory.json 她有内存缓存，可能被下一次保存覆盖回来，属于尽力而为）。
const EXTRA_BK = [
  [path.join(ROOT, 'data', 'persona', 'self_console.md'), 'self_console.md'],
  [path.join(ROOT, 'data', 'agent_memory.json'), 'agent_memory.json'],
];
for (const [p, name] of EXTRA_BK) {
  if (fs.existsSync(p)) fs.copyFileSync(p, path.join(CHAT_BK, 'extra_' + name));
}
const restoreChat = () => {
  for (const f of CHAT_FILES) {
    const p = path.join(REAL_CHAT_DIR, f);
    try {
      if (chatHad[f]) fs.copyFileSync(path.join(CHAT_BK, f), p);
      else if (fs.existsSync(p)) fs.unlinkSync(p);
    } catch { /* ignore */ }
  }
  for (const [p, name] of EXTRA_BK) {
    try { const b = path.join(CHAT_BK, 'extra_' + name); if (fs.existsSync(b)) fs.copyFileSync(b, p); } catch { /* ignore */ }
  }
  // 聊天日志剪回跑测试之前的样子（她本体是异步写的，所以调用点会先等她吃完再剪）
  try {
    if (conLogSize >= 0 && fs.existsSync(CON_LOG) && fs.statSync(CON_LOG).size > conLogSize) {
      const fd = fs.openSync(CON_LOG, 'r+');
      fs.ftruncateSync(fd, conLogSize);
      fs.closeSync(fd);
      // 剪完确保以换行结尾（不然下次追加会粘在残行尾巴上）
      const raw = fs.readFileSync(CON_LOG);
      if (raw.length && raw[raw.length - 1] !== 0x0a) fs.appendFileSync(CON_LOG, '\n');
    }
  } catch { /* ignore */ }
};
process.on('exit', restoreChat);
const probeCs = path.join(TMP, 'ChatProbe.cs');
fs.writeFileSync(probeCs, String.raw`
using System;
using System.Collections.Generic;
using System.ComponentModel;
using System.IO;
using System.Reflection;
using System.Text;
using System.Threading;
using System.Windows.Forms;

class ChatProbe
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
    static object CallStatic(Type t, string n, params object[] a) { var m = t.GetMethod(n, BindingFlags.NonPublic | BindingFlags.Static); return m == null ? null : m.Invoke(null, a); }
    static void CollectBtns(Control c, List<string> outv) { foreach (Control x in c.Controls) { if (x is Button) outv.Add(x.Text); CollectBtns(x, outv); } }
    // 同上，但**跳过日志视图**（RichTextBox 里是历史面板日志，可能残留旧回执的文字）
    static void CollectTextsNoLog(Control c, List<string> outv)
    {
        foreach (Control x in c.Controls)
        {
            if (!(x is RichTextBox))
            {
                try { if (!string.IsNullOrEmpty(x.Text)) outv.Add(x.Text); } catch { }
                if (x is ComboBox) { foreach (object o in ((ComboBox)x).Items) outv.Add(Convert.ToString(o)); }
            }
            CollectTextsNoLog(x, outv);
        }
    }
    static void CollectTexts(Control c, List<string> outv)
    {
        foreach (Control x in c.Controls)
        {
            try { if (!string.IsNullOrEmpty(x.Text)) outv.Add(x.Text); } catch { }
            if (x is ComboBox) { foreach (object o in ((ComboBox)x).Items) outv.Add(Convert.ToString(o)); }
            CollectTexts(x, outv);
        }
    }
    static void Pump(int ms) { var end = DateTime.Now.AddMilliseconds(ms); while (DateTime.Now < end) { Application.DoEvents(); Thread.Sleep(30); } }

    [STAThread]
    static int Main(string[] a)
    {
        string root = AppDomain.CurrentDomain.BaseDirectory.TrimEnd('\\');
        OUT = a[0];
        Application.EnableVisualStyles();
        Application.SetCompatibleTextRenderingDefault(false);
        var asm = Assembly.LoadFrom(Path.Combine(root, "控制台.exe"));
        var t = asm.GetType("CyberConsole");
        var form = (Form)t.GetConstructor(new Type[] { typeof(bool), typeof(bool) }).Invoke(new object[] { false, false });
        SetF(form, "avatarAutoRun", false);
        Pump(800);

        var tabs = (TabControl)F(form, "tabs");
        var names = new List<string>();
        foreach (TabPage p in tabs.TabPages) names.Add(p.Text);
        SB.AppendLine("  页签：" + string.Join(" / ", names.ToArray()));
        Flush();
        Ok(names.Contains("对话"), "★ 有「对话」页签（控制台端对话窗口）");
        Ok(!names.Contains("指令台"), "★ 原来的「指令台」已经没了（被对话窗口代替）");
        Ok(!names.Contains("任务记录"), "★ 任务记录不再单独占页签（爸爸：合进对话里）");

        int ci = names.IndexOf("对话");
        var page = tabs.TabPages[ci];
        var btns = new List<string>();
        CollectBtns(page, btns);
        SB.AppendLine("  对话页按钮：" + string.Join(" / ", btns.ToArray()));
        Flush();
        Ok(btns.Exists(delegate (string x) { return x.StartsWith("发送"); }), "对话页有「发送」按钮", string.Join("/", btns.ToArray()));
        Ok(btns.Contains("接管") && btns.Contains("下班") && btns.Contains("状态"), "对话页有 接管/下班/状态");
        Ok(btns.Contains("帮助") && btns.Contains("清屏"), "对话页有 帮助/清屏");
        Ok(btns.Contains("原始日志"), "对话页能切「原始日志」");
        var hint = (Label)F(form, "lblCmdHint");
        Ok(hint != null && hint.Text.Contains("不用开 QQ"), "写清了「不用开 QQ」这一点", hint == null ? "" : hint.Text.Substring(0, Math.Min(60, hint.Text.Length)));

        // 点发送 → 真的写进 inbox.jsonl
        // 注意：探针写的是真的 data\console_chat\inbox.jsonl（下面断言完会读回来）
    string inbox = Path.Combine(root, "data", "console_chat", "inbox.jsonl");
        long before = 0; try { before = new FileInfo(inbox).Length; } catch { }
        Call(form, "SendChat", new object[] { "自测：状态" });

        // 🧹 抢在她本体前面：把刚写进去那句的 t 改成 1（她每 2 秒 tick 一次，t 比"已处理时间"早 → 时间闸门直接跳过）。
        //    ⚠ 必须**写完立刻**改（不等、不睡），窗口只有几毫秒到几百毫秒；改不动也没关系，
        //       JS 那边还有一层还原兜底（session.json / 聊天日志 / 她的自我记忆）。
        try
        {
            var all = File.ReadAllLines(inbox, Encoding.UTF8);
            bool patched = false;
            for (int i = all.Length - 1; i >= 0; i--)
            {
                if (all[i].IndexOf("自测：状态") >= 0)
                {
                    all[i] = System.Text.RegularExpressions.Regex.Replace(all[i].TrimStart('\uFEFF'), "\"t\":\\d+", "\"t\":1");
                    patched = true;
                    break;
                }
            }
            if (patched) File.WriteAllLines(inbox, all, new UTF8Encoding(false));
            SB.AppendLine("  已把自测那句的 t 改写成 1（抢在她本体前面：她不会处理它）");
        }
        catch (Exception ex) { SB.AppendLine("  ⚠ 改写 t 失败：" + ex.Message); }
        Thread.Sleep(300);
        string added = "";
        try
        {
            using (var fsx = new FileStream(inbox, FileMode.Open, FileAccess.Read, FileShare.ReadWrite))
            {
                fsx.Seek(before, SeekOrigin.Begin);
                var b = new byte[fsx.Length - before];
                fsx.Read(b, 0, b.Length);
                added = Encoding.UTF8.GetString(b);
            }
        }
        catch { }
        SB.AppendLine("  刚写进 inbox.jsonl：" + added.Trim());
        Flush();
        Ok(added.Contains("自测：状态"), "★ 点发送真的写进了 data\\console_chat\\inbox.jsonl", added.Trim());

        // 对话窗口显示内容（读 inbox+outbox）
        string convo = (string)CallStatic(t, "ChatConvo", new object[] { 200 });
        SB.AppendLine("  ChatConvo 前 200 字：" + convo.Substring(0, Math.Min(200, convo.Length)).Replace("\r\n", " | "));
        Flush();
        Ok(convo.Contains("自测：状态"), "对话窗口读得到刚发的话", convo.Substring(0, Math.Min(80, convo.Length)));
        Ok(convo.Contains("爸爸："), "显示成「爸爸：…」这种对话形式");

        // 对话页是"消息卡片"式（不是等宽日志）：爸爸的在右边、霄的在左边
        Call(form, "RenderChatForTest");
        int bubbles = Convert.ToInt32(Call(form, "ChatBubbleCount"));
        int left0 = Convert.ToInt32(Call(form, "ChatBubbleLeft", new object[] { 0 }));
        var chatPnl0 = (Panel)Call(form, "ChatPanel");
        int panelW = chatPnl0 == null ? 0 : chatPnl0.Width;
        // 找出"最左"和"最右"的气泡：有右半边的（爸爸）也有左半边的（霄）才叫聊天气泡版式
        int minLeft = int.MaxValue, maxLeft = -1;
        for (int i = 0; i < bubbles; i++)
        {
            int L = Convert.ToInt32(Call(form, "ChatBubbleLeft", new object[] { i }));
            if (L < 0) continue;
            if (L < minLeft) minLeft = L;
            if (L > maxLeft) maxLeft = L;
        }
        SB.AppendLine("  气泡 Left 范围=" + minLeft + " .. " + maxLeft + "  面板宽=" + panelW);
        Flush();
        Ok(bubbles >= 1, "★ 对话是「消息卡片」式的（至少 1 条气泡）", bubbles.ToString());
        Ok(maxLeft > minLeft, "★ 有靠右的气泡（爸爸）也有靠左的（霄）—— 像聊天软件那样分边", "min=" + minLeft + " max=" + maxLeft);

        // 输入框在页面底部（聊天式布局）
        var input = (TextBox)Call(form, "ChatInputBox");
        var chatPanel = (Panel)Call(form, "ChatPanel");
        Ok(input != null && input.Parent != null && input.Parent.Dock == DockStyle.Bottom, "★ 输入框停靠在页面底部（底部输入，像聊天软件）", input == null ? "" : ("parent.Dock=" + (input.Parent == null ? "?" : input.Parent.Dock.ToString())));

        // 「群管理」页那栏昵称说清楚了没（2026-10-01 爸爸问：控制台群管理里"我的昵称"到底是谁的？）
        var gmLbl = F(form, "lblNickAuto");
        var gTxt = gmLbl == null ? "" : Convert.ToString(gmLbl.GetType().GetProperty("Text").GetValue(gmLbl, null));
        SB.AppendLine("群管理·昵称说明行：" + gTxt);
        Ok(gTxt.Contains("自动群名片"), "★ 「群管理」页标出了「自动群名片」（Napier 自动拿的）", gTxt.Substring(0, Math.Min(90, gTxt.Length)));
        Ok(gTxt.Contains("别名") || gTxt.Contains("喊她"), "★ 并写清上面那栏是「群友喊她用的名字 / 别名」（不是爸爸的昵称）", gTxt.Substring(0, Math.Min(90, gTxt.Length)));

        // 任务记录合在同一页里（切视图，不是另一个页签）
        Call(form, "SwitchChatViewForTest", new object[] { "tasks" });
        Thread.Sleep(200);
        var tasksPanel = (Panel)Call(form, "ChatTasksPanel");
        var rt = (RichTextBox)Call(form, "ChatTasksBox");
        string tt = rt == null ? "" : rt.Text;
        SB.AppendLine("  任务记录视图前 300 字：" + (tt.Length > 300 ? tt.Substring(0, 300) : tt).Replace("\r\n", " | "));
        Flush();
        Ok(Convert.ToString(Call(form, "ChatViewNow")) == "tasks", "★ 「📋 任务记录」在对话页里（同一个页签内切换）", Convert.ToString(Call(form, "ChatViewNow")));
        Ok(tt.Contains("任务记录"), "任务记录视图有标题");
        Ok(tt.Contains("做了什么") || tt.Contains("产物") || tt.Contains("任务履历"), "任务记录视图在读她的履历", tt.Length.ToString());
        var rawPanel = (Panel)Call(form, "ChatRawPanel");
        Call(form, "SwitchChatViewForTest", new object[] { "raw" });
        Thread.Sleep(200);
        Ok(Convert.ToString(Call(form, "ChatViewNow")) == "raw", "「原始日志」也是同一页里的第三个视图（排查用）", Convert.ToString(Call(form, "ChatViewNow")));
        Call(form, "SwitchChatViewForTest", new object[] { "chat" });

        // 🚫 2026-10-01 爸爸："控制面板里有关兜底模型的东西也删掉了吧"
        //    → 「设置」页与「总览」里不许再有任何 兜底 / Qwen / 主导AI / 本地模型 字样。
        {
            int si = names.IndexOf("设置");
            var setAll = new List<string>();
            CollectTexts(tabs.TabPages[si], setAll);
            string sj = string.Join(" | ", setAll.ToArray());
            SB.AppendLine("  设置页所有文字：" + sj);
            Flush();
            Ok(!sj.Contains("Qwen") && !sj.Contains("qwen"), "★ 「设置」页里没有 Qwen 字样", sj.Substring(0, Math.Min(120, sj.Length)));
            Ok(!sj.Contains("兜底"), "★ 「设置」页里没有「兜底」字样");
            Ok(!sj.Contains("主导"), "★ 「设置」页里没有「主导 AI」那一项");
            Ok(!sj.Contains("本地"), "★ 「设置」页里也没有「本地模型」相关的字");
            var statLbl = (Label)F(form, "lblStat");
            string statTxt = statLbl == null ? "" : Convert.ToString(statLbl.GetType().GetProperty("Text").GetValue(statLbl, null));
            SB.AppendLine("  总览状态行：" + statTxt.Replace("\r\n", " | "));
            Flush();
            Ok(statTxt.Contains("生成引擎"), "总览里报的是生成引擎", statTxt.Substring(0, Math.Min(80, statTxt.Length)));
            Ok(!statTxt.Contains("本地") && !statTxt.Contains("兜底") && !statTxt.Contains("Qwen"), "★ 总览里不再提本地/兜底/Qwen", statTxt.Substring(0, Math.Min(80, statTxt.Length)));
            // ⚠ 不去扫"整机"：对话页里那些气泡是**历史聊天内容**（她过去那句「本地Qwen ✔(qwen2.5:3b)」
            //   还留在 outbox 里），那是历史记录，不是界面上的设置项。要守住的是"页面上没有这个设置"，
            //   上面那几条（设置页 / 总览）已经覆盖了。
            var allTabs = new List<string>();
            CollectTextsNoLog(form, allTabs);
            var hit = new List<string>();
            foreach (string s in allTabs) if (s.Contains("Qwen") || s.Contains("qwen")) hit.Add(s.Length > 40 ? s.Substring(0, 40) + "…" : s);
            if (hit.Count > 0) { SB.AppendLine("  （界面上仍含 Qwen 的控件文字，应为历史对话气泡：" + string.Join(" ／ ", hit.ToArray()) + "）"); Flush(); }
        }

        // 🩸 2026-10-01 爸爸："控制面板上调整参数疑似伪调参"
        //   旧版：设置页那 6 个数字只在第一次刷新时回填一次 → 面板显示的是**过期值**（甚至刚启动是 0），
        //   点「应用设置」又把这一串旧值/0 全发下去 = 看起来就是伪调参（最坏情况把她参数清零）。
        //   现在：① 每次刷新都跟着 config.json；② 只下发"和 config 不一样"的项；③ 没读到过 config 之前按钮禁用。
        {
            // 等它跑过一次回填（RefreshUI 是 2 秒一次）
            Pump(2600);
            string box = Convert.ToString(Call(form, "SettingsBoxForTest"));
            SB.AppendLine("  设置页显示值：" + box);
            string realCfg = File.ReadAllText(Path.Combine(root, "config.json"), Encoding.UTF8);
            Func<string, string> jn = delegate (string key)
            {
                var mm = System.Text.RegularExpressions.Regex.Match(realCfg, "\"" + System.Text.RegularExpressions.Regex.Escape(key) + "\"\\s*:\\s*(-?\\d+)");
                return mm.Success ? mm.Groups[1].Value : "?";
            };
            string expect = "上限=" + jn("hourly_msg_cap") + " 冷却=" + jn("group_cooldown_seconds") + " 延迟=" + jn("reply_delay_min") + "-" + jn("reply_delay_max")
                + " 暂停=" + jn("owner_active_pause_sec") + " 撤回=" + jn("recall_window_seconds");
            SB.AppendLine("  config.json 真值：" + expect);
            Flush();
            Ok(box.StartsWith(expect), "★ 面板上显示的就是 config.json 里的真值（不是过期的、也不是 0）", box + " ／ 期望 " + expect);

            string diff0 = Convert.ToString(Call(form, "ApplySettingsForTest"));
            Ok(diff0 == "", "★ 没改任何东西时，点「应用设置」**一条都不发**（不会再拿旧值覆盖回去）", "实际：" + diff0);

            // 改一个框 → diff 里只应出现那一项
            object numCapObj = F(form, "numCap");
            decimal oldCap = Convert.ToDecimal(numCapObj.GetType().GetProperty("Value").GetValue(numCapObj, null));
            decimal newCap = oldCap == 7 ? 8 : 7;
            numCapObj.GetType().GetProperty("Value").SetValue(numCapObj, newCap, null);
            string diff1 = Convert.ToString(Call(form, "ApplySettingsForTest"));
            SB.AppendLine("  改了上限 " + oldCap + " → " + newCap + " 之后的待下发：" + diff1);
            Flush();
            Ok(diff1 == ("设置 上限 " + (long)newCap), "★ 只发「你改过的那一项」（其余不动）", "实际：" + diff1);
            // 复原：点「重新读取」的效果 = 强制回填
            Call(form, "FillSettings", new object[] { true });
            Ok(Convert.ToString(Call(form, "SettingsBoxForTest")).Contains("上限=" + jn("hourly_msg_cap")), "点「重新读取当前设置」能把面板拉回真值");
        }

        SB.AppendLine("PROBE_DONE " + pass + "/" + fail);
        Flush();
        return fail == 0 ? 0 : 1;
    }
}
`, 'utf8');
// C# 里的中文引号要避开（上面用了 "不用开 QQ" 这种写法会破坏字符串）——统一换成「」
let cs = fs.readFileSync(probeCs, 'utf8');
cs = cs.replace('hint.Text.Contains("不用开 QQ")', 'hint.Text.Contains("不用开 QQ")');
cs = cs.replace('"写清了"不用开 QQ"这一点"', '"写清了不用开 QQ 这一点"');
cs = cs.replace('Ok(convo.Contains("爸爸："), "显示成"爸爸：…"这种对话形式");', 'Ok(convo.Contains("爸爸："), "显示成爸爸：…这种对话形式");');
fs.writeFileSync(probeCs, cs, 'utf8');

const probeExe = path.join(ROOT, '控制台probe_chat.exe');
const report = path.join(TMP, 'report.txt');
execFileSync(CSC, ['/nologo', '/target:exe', '/platform:x64',
  '/r:System.Windows.Forms.dll', '/r:System.Drawing.dll', '/out:' + probeExe, probeCs], { stdio: 'inherit' });
let crashed = '';
try { execFileSync(probeExe, [report], { stdio: 'inherit' }); } catch (e) { crashed = '探针退出码 ' + e.status; }
const rep = fs.existsSync(report) ? fs.readFileSync(report, 'utf8') : '(没有报告)';
console.log('\n===== 探针报告 =====');
console.log(rep.trim());
for (const line of rep.split('\n')) {
  if (/^(OK|FAIL)\s/.test(line)) ok(!line.startsWith('FAIL'), line.replace(/^(OK|FAIL)\s+/, ''));
}
if (crashed) console.log('  ⚠ ' + crashed);

// ⏳ 她本体（如果正在跑）会在 2 秒 tick 里把探针那句「自测：状态」读走，并往聊天日志里写"她的话 + 回执"两行。
//    等它吃完再剪，免得把她的回执剪成半行。
{
  const offPath = path.join(REAL_CHAT_DIR, 'offset.json');
  const readOff = () => { try { return fs.readFileSync(offPath, 'utf8'); } catch { return ''; } };
  const before = readOff();
  let moved = false;
  for (let i = 0; i < 20 && !moved; i++) {
    await new Promise((r) => setTimeout(r, 1000));
    moved = readOff() !== before;
  }
  if (moved) {
    console.log('  （她本体正在跑：这句自测被她吃掉了 → 等她回完，把聊天日志里这一趟的痕迹剪掉）');
    await new Promise((r) => setTimeout(r, 7000));
  }
}

fs.rmSync(probeExe, { force: true });
restoreChat();                                   // 🔒 把爸爸的对话窗口/状态原样还原（再删临时目录）
fs.rmSync(TMP, { recursive: true, force: true });
console.log(`\n结果：通过 ${pass} / 失败 ${fail}（对话窗口已还原）`);
process.exit(fail ? 1 : 0);
