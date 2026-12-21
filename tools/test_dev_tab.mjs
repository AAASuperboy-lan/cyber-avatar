// 🔧 开发者模式 · 控制台侧自测（隐藏页签）
//
// 爸爸的原话：「新增开发者模式，在对话中输入"开发者模式"后打开隐藏签页，显示完整提示词和 agent 调用工具记录。」
// 这个自测守住：
//   ① 平时**没有**「开发者」页签（隐藏）
//   ② 在对话输入框里打「开发者模式」→ 冒出页签、自动切过去、开关文件写成 on，而且**这句话不转发给她**
//   ③ 页签里真的显示提示词流水（读 data\dev\prompts.jsonl）和工具调用流水（data\dev\toolcalls.jsonl）
//   ④ 打「关闭开发者模式」→ 页签消失、开关写成 off
// ⚠ 会临时替换 data\dev\* 与 data\console_chat\*，跑完原样还原（不打扰爸爸）。
// 用法：node tools/test_dev_tab.mjs
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const CSC = 'C:\\Windows\\Microsoft.NET\\Framework64\\v4.0.30319\\csc.exe';
const TMP = path.join(ROOT, 'data', 'tmp', 'devtab');
fs.rmSync(TMP, { recursive: true, force: true });
fs.mkdirSync(TMP, { recursive: true });

let pass = 0, fail = 0;
const ok = (c, l, extra = '') => { if (c) { pass++; console.log('  ✅ ' + l); } else { fail++; console.log('  ❌ ' + l + (extra ? '  → ' + extra : '')); } };

// ---------- 备份真的 data\dev 与 data\console_chat ----------
const DEV_DIR = path.join(ROOT, 'data', 'dev');
const CHAT_DIR = path.join(ROOT, 'data', 'console_chat');
const BK = path.join(TMP, 'backup');
fs.mkdirSync(BK, { recursive: true });
const had = {};
const backupDir = (dir, name) => {
  const out = path.join(BK, name);
  fs.mkdirSync(out, { recursive: true });
  had[name] = fs.existsSync(dir);
  if (!had[name]) return;
  for (const f of fs.readdirSync(dir)) {
    if (fs.statSync(path.join(dir, f)).isFile()) fs.copyFileSync(path.join(dir, f), path.join(out, f));
  }
};
backupDir(DEV_DIR, 'dev');
backupDir(CHAT_DIR, 'chat');
const restore = () => {
  for (const [name, dir] of [['dev', DEV_DIR], ['chat', CHAT_DIR]]) {
    try {
      if (!had[name]) { fs.rmSync(dir, { recursive: true, force: true }); continue; }
      for (const f of fs.readdirSync(path.join(BK, name))) {
        fs.copyFileSync(path.join(BK, name, f), path.join(dir, f));
      }
      // 备份里没有、现在多出来的文件（例如测试写的 prompts.jsonl）删掉
      for (const f of fs.readdirSync(dir)) {
        if (!fs.existsSync(path.join(BK, name, f))) { try { fs.unlinkSync(path.join(dir, f)); } catch { /* ignore */ } }
      }
    } catch { /* ignore */ }
  }
};
process.on('exit', restore);

// ---------- 造一份"她的流水"（模拟她真发过一次提示词、真调过一次工具）----------
fs.mkdirSync(DEV_DIR, { recursive: true });
const now = Date.now();
fs.writeFileSync(path.join(DEV_DIR, 'state.json'), JSON.stringify({ enabled: false, at: 0, by: '' }), 'utf8');
fs.writeFileSync(path.join(DEV_DIR, 'prompts.jsonl'), [
  JSON.stringify({
    t: now - 60000, label: '群 999000801 · 群聊完整提示词', kind: 'chat', model: 'deepseek-chat',
    chars: { system: 123, rest: 45, msgs: 2 }, tools: [],
    system: '【人设·自测标记】你是霄，爸爸的女儿。\n【群友记忆】\n· 小明(7001)：爱打游戏',
    user: '群里最近的对话：\n小明：霄在吗',
  }),
  JSON.stringify({
    t: now - 45000, label: '主人指令 · 群 999000801 的 agent 工具轮', kind: 'tools', model: 'deepseek-chat',
    chars: { system: 88, rest: 20, msgs: 2 }, tools: [{ function: { name: 'pc_screenshot' } }],
    system: '【agent 人设·自测标记】你在群里干活，能调工具。',
    user: '爸爸：截图发过来',
  }),
].join('\n') + '\n', 'utf8');
fs.writeFileSync(path.join(DEV_DIR, 'toolcalls.jsonl'), [
  JSON.stringify({
    t: now - 30000, gid: '999000801', where: '群 999000801', who: 'master', tool: 'pc_screenshot',
    args: '{"path":"C:\\\\x.png"}', result: '已截图 C:\\x.png（33960 字节）', ms: 812, ok: true,
  }),
].join('\n') + '\n', 'utf8');
console.log('已准备一份假的提示词/工具调用流水（跑完删掉）\n');

// ---------- 探针 ----------
const probeCs = path.join(TMP, 'DevProbe.cs');
fs.writeFileSync(probeCs, String.raw`
using System;
using System.Collections.Generic;
using System.Drawing;
using System.IO;
using System.Reflection;
using System.Text;
using System.Threading;
using System.Windows.Forms;

class DevProbe
{
    static StringBuilder SB = new StringBuilder();
    static int pass = 0, fail = 0;
    static string OUT = "", ROOTD = "";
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
    static List<string> TabNames(Form f)
    {
        var tabs = (TabControl)F(f, "tabs");
        var names = new List<string>();
        if (tabs != null) foreach (TabPage p in tabs.TabPages) names.Add(p.Text);
        return names;
    }
    static long CountLines(string f) { try { return File.ReadAllLines(f).Length; } catch { return -1; } }

    [STAThread]
    static int Main(string[] a)
    {
        string root = AppDomain.CurrentDomain.BaseDirectory.TrimEnd('\\');
        ROOTD = root; OUT = a[0];
        Application.EnableVisualStyles();
        Application.SetCompatibleTextRenderingDefault(false);
        var asm = Assembly.LoadFrom(Path.Combine(root, "控制台.exe"));
        var t = asm.GetType("CyberConsole");
        var form = (Form)t.GetConstructor(new Type[] { typeof(bool), typeof(bool) }).Invoke(new object[] { false, false });
        SetF(form, "avatarAutoRun", false);
        form.StartPosition = FormStartPosition.Manual;
        form.Location = new Point(-4000, -4000);      // 屏幕外，别打扰爸爸
        form.ClientSize = new Size(1180, 720);
        form.Show();
        var tabs = (TabControl)F(form, "tabs");
        if (tabs != null) for (int i = 0; i < tabs.TabPages.Count; i++) if (tabs.TabPages[i].Text == "对话") tabs.SelectedIndex = i;
        Pump(900);

        var before = TabNames(form);
        SB.AppendLine("初始页签：" + string.Join(" / ", before.ToArray()));
        Ok(!before.Contains("开发者"), "★ 平时**没有**「开发者」页签（隐藏的）", string.Join("/", before.ToArray()));
        Ok(Convert.ToString(Call(form, "DevStateTextForTest")) == "off", "开关文件里也是关的", Convert.ToString(Call(form, "DevStateTextForTest")));

        // 在对话输入框里打「开发者模式」——跟爸爸的操作一模一样（走 SendChat + 回车那条路）
        string inbox = Path.Combine(root, "data", "console_chat", "inbox.jsonl");
        long inboxBefore = 0; try { inboxBefore = new FileInfo(inbox).Length; } catch { }
        Call(form, "SendChat", new object[] { "开发者模式" });
        Pump(700);
        var after = TabNames(form);
        SB.AppendLine("输入「开发者模式」后的页签：" + string.Join(" / ", after.ToArray()));
        Ok(after.Contains("开发者"), "★ 输入「开发者模式」→ 冒出「开发者」页签", string.Join("/", after.ToArray()));
        Ok(tabs != null && tabs.SelectedTab != null && tabs.SelectedTab.Text == "开发者", "★ 自动切到那个页签");
        Ok(Convert.ToString(Call(form, "DevStateTextForTest")) == "on", "★ 开关文件写成 on（她那边也开始记录）", Convert.ToString(Call(form, "DevStateTextForTest")));
        long inboxAfter = 0; try { inboxAfter = new FileInfo(inbox).Length; } catch { }
        Ok(inboxAfter == inboxBefore, "★ 这句话**没有**转发给她（本机开关，不是给她的指令）", inboxBefore + "→" + inboxAfter);

        // 页签里读得到提示词流水
        // ⚠ 她线上可能**同时在写新记录**（开发者模式开着就一直在记），所以不能只认"最新那条" ——
        //   按内容挑出我们造的那条来看（DevShowRecordForTest），这样测试才稳定。
        Call(form, "DevShowRecordForTest", new object[] { "【人设·自测标记】" });
        Pump(400);
        string ptxt = Convert.ToString(Call(form, "DevPromptText"));
        SB.AppendLine("提示词框前 160 字：" + (ptxt.Length > 160 ? ptxt.Substring(0, 160).Replace("\r\n", " | ") : ptxt));
        Ok(Convert.ToBoolean(Call(form, "DevShowRecordForTest", new object[] { "【人设·自测标记】" })), "按内容挑到了自测那条记录");
        Ok(ptxt.Contains("【人设·自测标记】"), "★ 显示完整提示词（system 整段原样）", ptxt.Length.ToString());
        Ok(ptxt.Contains("群友记忆"), "提示词里的记忆那几段也在");
        Ok(ptxt.Contains("小明：霄在吗"), "这一轮的对话上下文（user）也在");
        // 2026-10-01 爸爸：提示词那块**只显示提示词**（别混我加的标题/工具清单）
        Ok(!ptxt.Contains("══════") && !ptxt.Contains("这一条就是她当时"), "★ 只显示提示词本身（没有我加的标题/页脚）", ptxt.Substring(0, Math.Min(40, ptxt.Length)));

        // 换一条（agent 工具轮）也能挑出来看 —— 说明"按通道看不同提示词"这条路是通的
        bool realOne = Convert.ToBoolean(Call(form, "DevShowRecordForTest", new object[] { "agent 工具轮" }));
        string ptxt2 = Convert.ToString(Call(form, "DevPromptText"));
        SB.AppendLine("按通道挑 agent 工具轮：" + realOne + "　前 140 字：" + (ptxt2.Length > 140 ? ptxt2.Substring(0, 140).Replace("\r\n", " | ") : ptxt2));
        Ok(realOne && ptxt2.Contains("【agent 人设·自测标记】") && !ptxt2.Contains("【人设·自测标记】你是霄"),
          "★ 按通道切换能看到**另一条**提示词（agent 工具轮）");

        // ✏️ 可改动：改完之后自动刷新不许覆盖他的改动
        Call(form, "DevShowRecordForTest", new object[] { "【人设·自测标记】" });
        Pump(300);
        bool kept = Convert.ToBoolean(Call(form, "DevEditPromptForTest", new object[] { "// 爸爸手改的一行" }));
        Pump(2500);                                  // 跨过几个 2 秒自动刷新
        string afterEdit = Convert.ToString(Call(form, "DevPromptText"));
        Ok(kept && afterEdit.Contains("// 爸爸手改的一行"), "★ 提示词框可以改，而且**自动刷新不会覆盖**你的改动", afterEdit.Substring(Math.Max(0, afterEdit.Length - 40)));

        // 子页签：提示词 / 任务·工具调用记录 是两块
        string subs = Convert.ToString(Call(form, "DevSubtabs"));
        SB.AppendLine("开发者页的子页签：" + subs);
        Ok(subs.Contains("提示词") && subs.Contains("工具"), "★ 提示词和工具调用记录是**两块分开的**子页签", subs);
        Ok(Convert.ToBoolean(Call(form, "DevPromptEditable")), "★ 提示词那块是可编辑的（不是只读）");
        Ok(Convert.ToBoolean(Call(form, "DevToolsReadOnly")), "工具记录那块是只读的（流水不给改）");
        Ok(Convert.ToBoolean(Call(form, "DevHasCloseButton")), "★ 开发者模式有「✕ 关闭开发者模式」按钮");

        // 切到"工具调用"
        Call(form, "DevSwitchForTest", new object[] { "tools" });
        Pump(400);
        string ttxt = Convert.ToString(Call(form, "DevToolsText"));
        SB.AppendLine("工具框前 200 字：" + (ttxt.Length > 200 ? ttxt.Substring(0, 200).Replace("\r\n", " | ") : ttxt));
        Ok(ttxt.Contains("pc_screenshot"), "★ 工具调用记录里有工具名");
        Ok(ttxt.Contains("master") && ttxt.Contains("群 999000801"), "记了「哪个通道、谁让调的」");
        Ok(ttxt.Contains("33960 字节") || ttxt.Contains("已截图"), "返回结果也在");
        Ok(ttxt.Contains("812ms"), "耗时也在");

        // 关闭
        Call(form, "SendChat", new object[] { "关闭开发者模式" });
        Pump(600);
        var closed = TabNames(form);
        Ok(!closed.Contains("开发者"), "★ 输入「关闭开发者模式」→ 页签收起来了", string.Join("/", closed.ToArray()));
        Ok(Convert.ToString(Call(form, "DevStateTextForTest")) == "off", "开关文件写成 off（她不再记录）", Convert.ToString(Call(form, "DevStateTextForTest")));
        Ok(Convert.ToBoolean(Call(form, "DevTabExists")) == false, "DevTabExists() 也是 false");

        SB.AppendLine("PROBE_DONE " + pass + "/" + fail);
        Flush();
        Environment.Exit(fail);
        return fail;
    }
}
`, 'utf8');

const probeExe = path.join(ROOT, '控制台probe_dev.exe');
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
if (crashed && !/退出码 0$/.test(crashed)) console.log('  ⚠ ' + crashed);

fs.rmSync(probeExe, { force: true });
restore();
fs.rmSync(TMP, { recursive: true, force: true });
console.log(`\n结果：通过 ${pass} / 失败 ${fail}（data\\dev 与对话文件已还原）`);
process.exit(fail ? 1 : 0);
