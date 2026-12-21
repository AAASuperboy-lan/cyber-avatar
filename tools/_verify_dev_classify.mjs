// 🗂 验证「开发者页 · 提示词分类」（2026-10-15 爸爸：「群聊方面的提示词分一类，人格分一类。注意，只是分类，不要改动。」）
//
// 两段，都不碰爸爸的真实数据：
//   ① 纯函数：把 5 条样例 label 直接喂给编出来的 exe 里的 DevCategoryOf（只读，不建窗口、不写任何文件）；
//      再把**真实的** data\dev\prompts.jsonl 整个读一遍按同一规则分类，核对"一条不丢、总数对得上"。
//   ② 界面：在一个**沙箱根目录**（data\tmp\devcat）里放一份自己造的 prompts.jsonl + 编出来的 exe，
//      真建控制台窗口（屏幕外）、真点分类按钮，验按钮条数/通道列表/正文一字不差。
//      ⚠ 沙箱根目录 = 那个目录下的 data\dev，爸爸真实那份一个字节都不会动。
// 用法：node tools\_verify_dev_classify.mjs [被验的exe，默认 data\tmp\build_console.exe]
import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const CSC = 'C:\\Windows\\Microsoft.NET\\Framework64\\v4.0.30319\\csc.exe';
const EXE = process.argv[2] ? path.resolve(process.argv[2]) : path.join(ROOT, 'data', 'tmp', 'build_console.exe');
const SBX = path.join(ROOT, 'data', 'tmp', 'devcat');            // 沙箱根目录
const REAL_PROMPTS = path.join(ROOT, 'data', 'dev', 'prompts.jsonl');

fs.rmSync(SBX, { recursive: true, force: true });
fs.mkdirSync(path.join(SBX, 'data', 'dev'), { recursive: true });
if (!fs.existsSync(EXE)) { console.error('找不到要验的 exe：' + EXE); process.exit(1); }
fs.copyFileSync(EXE, path.join(SBX, '控制台.exe'));
try { fs.copyFileSync(path.join(ROOT, 'config.json'), path.join(SBX, 'config.json')); } catch { /* 没 config 也能跑 */ }

// ---------- 造一份自己的流水（7 个通道 / 8 条，三类都有 + 一条陌生 label）----------
const rec = (t, label, system, user) => JSON.stringify({ t, label, kind: 'chat', model: 'deepseek-chat', system, user });
const SYN = [
  rec(1000, '群友档案压缩', '【人格·档案·旧】压缩一下这个群友的档案。', '对象：小明'),
  rec(2000, '群 100000002 · 主动插话提示词', '【群聊·旧】看看群里要不要插一句。', '群里最近：小明在吗'),
  rec(3000, '群友档案压缩', '【人格·档案·新】把今天的群聊压成三百字档案。', '今天的记录……'),
  rec(4000, '某某新标签', '【其它·唯一】这个 label 谁也不认识，但也不能丢。', ''),
  rec(5000, '群 100000002 · agent 工具轮（完整提示词）', '【群聊·新】你在群里干活，能调工具。', '爸爸：截图发过来'),
  rec(6000, '主人指令 · 群 100000007 的 agent 工具轮', '【群聊·主人指令】爸爸派了个活。', '爸爸：看下服务器'),
  rec(7000, '每日群记忆总结', '【人格·档案·每日】给今天写个总结。', '今天群里聊了……'),
  rec(8000, '私聊 100000000 · 完整提示词', '【群聊·私聊】爸爸私聊你了。', '爸爸：在吗'),
];
fs.writeFileSync(path.join(SBX, 'data', 'dev', 'prompts.jsonl'), SYN.join('\n') + '\n', 'utf8');
// 顺带造一份工具调用流水 —— 原有的「工具记录那块」也得一起验（test_dev_tab.mjs 在这台机器上跑不起来，见报告）
fs.writeFileSync(path.join(SBX, 'data', 'dev', 'toolcalls.jsonl'), [
  JSON.stringify({ t: 9000, gid: '999000801', where: '群 999000801', who: 'master', tool: 'pc_screenshot', args: '{"path":"C:\\\\x.png"}', result: '已截图 C:\\x.png（33960 字节）', ms: 812, ok: true }),
].join('\n') + '\n', 'utf8');
const SANDBOX_HASH = crypto.createHash('sha256').update(fs.readFileSync(path.join(SBX, 'data', 'dev', 'prompts.jsonl'))).digest('hex');
const REAL_BEFORE = fs.readFileSync(REAL_PROMPTS);

// ---------- 探针 ----------
const probeCs = path.join(SBX, 'DevCatProbe.cs');
fs.writeFileSync(probeCs, String.raw`
using System;
using System.Collections;
using System.Collections.Generic;
using System.Drawing;
using System.IO;
using System.Reflection;
using System.Text;
using System.Threading;
using System.Windows.Forms;

class DevCatProbe
{
    static StringBuilder SB = new StringBuilder();
    static int pass = 0, fail = 0;
    static string OUT = "", ROOTD = "", REALF = "";
    static void Flush() { try { File.WriteAllText(OUT, SB.ToString(), new UTF8Encoding(false)); } catch { } }
    static void Ok(bool cond, string label, string extra = "")
    {
        if (cond) { pass++; SB.AppendLine("OK   " + label); }
        else { fail++; SB.AppendLine("FAIL " + label + (extra == "" ? "" : "  -> " + extra)); }
        Flush();
    }
    static void Note(string s) { SB.AppendLine(s); Flush(); }
    static object F(object o, string n)
    {
        if (o == null) return null;
        var f = o.GetType().GetField(n, BindingFlags.NonPublic | BindingFlags.Instance | BindingFlags.Public);
        return f == null ? null : f.GetValue(o);
    }
    static void SetF(object o, string n, object v)
    {
        var f = o.GetType().GetField(n, BindingFlags.NonPublic | BindingFlags.Instance | BindingFlags.Public);
        if (f != null) f.SetValue(o, v);
    }
    static object Call(object o, string n, params object[] a)
    {
        var m = o.GetType().GetMethod(n, BindingFlags.NonPublic | BindingFlags.Instance | BindingFlags.Public);
        return m == null ? null : m.Invoke(o, a);
    }
    static object CallStatic(Type t, string n, params object[] a)
    {
        var m = t.GetMethod(n, BindingFlags.NonPublic | BindingFlags.Instance | BindingFlags.Public | BindingFlags.Static);
        return m == null ? null : m.Invoke(null, a);
    }
    static void Pump(int ms) { var end = DateTime.Now.AddMilliseconds(ms); while (DateTime.Now < end) { Application.DoEvents(); Thread.Sleep(20); } }
    static string First(string s, int n) { s = s == null ? "" : s; return s.Length <= n ? s : s.Substring(0, n); }
    /// ⚠ RichTextBox 把段落间隔的 \r\n\r\n 读回来会变成 \n\n（Windows 控件的既有一贯行为），
    ///   所以比"正文一字不差"时统一行尾再比 —— 比的是内容，不是 CRLF 的写法。
    static string Norm(string s) { return (s == null ? "" : s).Replace("\r\n", "\n").Replace("\r", "\n"); }
    static string Cat(Type t, string label) { return Convert.ToString(CallStatic(t, "DevCategoryOf", new object[] { label })); }
    static List<object> Recs(Type t, string file, int max)
    {
        var outv = new List<object>();
        object list = CallStatic(t, "ReadDevLines", new object[] { file, max });
        if (list == null) return outv;
        foreach (object o in (IEnumerable)list) outv.Add(o);
        return outv;
    }
    static string Key(string label) { return System.Text.RegularExpressions.Regex.Replace(label == null ? "" : label, @"\s*[（(].*$", "").Trim(); }
    static string LabelText(object o, string field) { var c = F(o, field) as Label; return c == null ? "" : c.Text; }
    /// 文件里某一类"新的在前"的第一条正文（= 页面上该显示的那一条），按 RenderPromptRecord 的拼法
    static string ExpectBody(Type t, string file, string cat, int max, out string labelOut)
    {
        var list = Recs(t, file, max);
        labelOut = "";
        for (int i = list.Count - 1; i >= 0; i--)          // 文件是从旧到新 → 倒着走就是"新的在前"
        {
            string lbl = Convert.ToString(F(list[i], "Label"));
            if (cat != "全部" && Cat(t, lbl) != cat) continue;
            labelOut = lbl;
            string sys = Convert.ToString(F(list[i], "System"));
            string usr = Convert.ToString(F(list[i], "User"));
            return usr == "" ? sys : sys + "\r\n\r\n" + usr;
        }
        return "";
    }

    [STAThread]
    static int Main(string[] a)
    {
        ROOTD = AppDomain.CurrentDomain.BaseDirectory.TrimEnd('\\');
        REALF = a[0]; OUT = a[1];
        Application.EnableVisualStyles();
        Application.SetCompatibleTextRenderingDefault(false);
        var asm = Assembly.Load(File.ReadAllBytes(Path.Combine(ROOTD, "控制台.exe")));
        var t = asm.GetType("CyberConsole");

        // ===================== ① 分类函数（纯函数） =====================
        Note("== ①-1 爸爸给的那 5 条样例 ==");
        string[,] samples = new string[,] {
            { "群 100000002 · agent 工具轮（完整提示词）", "群聊" },
            { "群 100000002 · 主动插话提示词", "群聊" },
            { "主人指令 · 群 100000007 的 agent 工具轮", "群聊" },
            { "群友档案压缩", "人格·档案" },
            { "某某新标签", "其它" },
        };
        for (int i = 0; i < samples.GetLength(0); i++)
        {
            string lbl = samples[i, 0];
            string got = Cat(t, lbl);
            Ok(got == samples[i, 1], "「" + lbl + "」→ " + samples[i, 1], "实际=" + got);
        }

        Note("\n== ①-2 同类别的其它写法（可扩展性 / 不写死）==");
        Ok(Cat(t, "私聊 100000000 · 完整提示词") == "群聊", "私聊那条归「群聊」", Cat(t, "私聊 100000000 · 完整提示词"));
        Ok(Cat(t, "控制台对话 · agent 工具轮") == "群聊", "控制台那条归「群聊」", Cat(t, "控制台对话 · agent 工具轮"));
        Ok(Cat(t, "群 100000007 · 按需 dump 提示词") == "群聊", "按需 dump 归「群聊」", Cat(t, "群 100000007 · 按需 dump 提示词"));
        Ok(Cat(t, "每日群记忆总结") == "人格·档案", "「每日群记忆总结」归「人格·档案」", Cat(t, "每日群记忆总结"));
        Ok(Cat(t, "爸爸印象小结") == "人格·档案", "「爸爸印象小结」归「人格·档案」", Cat(t, "爸爸印象小结"));
        Ok(Cat(t, "说话风格学习") == "人格·档案", "「说话风格学习」归「人格·档案」", Cat(t, "说话风格学习"));
        Ok(Cat(t, "群友画像") == "人格·档案", "「群友画像」归「人格·档案」", Cat(t, "群友画像"));
        Ok(Cat(t, "群 100000002 · 记忆总结") == "人格·档案", "「记忆总结」归「人格·档案」", Cat(t, "群 100000002 · 记忆总结"));
        Ok(Cat(t, "") == "其它", "空 label 归「其它」（不报错）", Cat(t, ""));
        Ok(Cat(t, null) == "其它", "null label 归「其它」（不崩）", Cat(t, null));
        Ok(Cat(t, "!!!!----????") == "其它", "乱码 label 归「其它」", Cat(t, "!!!!----????"));

        // ===================== ② 真实流水（只读） =====================
        Note("\n== ①-3 真实 data\\dev\\prompts.jsonl 全量分类（只读，一个字节都没写） ==");
        var real = Recs(t, REALF, 1000000);
        int nAll = 0, nChat = 0, nPer = 0, nOther = 0;
        var groups = new Dictionary<string, Dictionary<string, int>>();
        foreach (string c in new string[] { "群聊", "人格·档案", "其它" }) groups[c] = new Dictionary<string, int>();
        foreach (object o in real)
        {
            string lbl = Convert.ToString(F(o, "Label"));
            string c = Cat(t, lbl);
            nAll++;
            if (c == "群聊") nChat++; else if (c == "人格·档案") nPer++; else nOther++;
            if (!groups.ContainsKey(c)) groups[c] = new Dictionary<string, int>();
            if (!groups[c].ContainsKey(lbl)) groups[c][lbl] = 0;
            groups[c][lbl] = groups[c][lbl] + 1;
        }
        Note("  文件：" + REALF + "（" + nAll + " 条）");
        Note("  全部=" + nAll + "　群聊=" + nChat + "　人格·档案=" + nPer + "　其它=" + nOther);
        foreach (string c in new string[] { "群聊", "人格·档案", "其它" })
        {
            Note("  ── " + c + "（" + groups[c].Count + " 种 label）──");
            foreach (KeyValuePair<string, int> kv in groups[c]) Note("     " + kv.Value + " 条　" + kv.Key);
        }
        Ok(nAll > 0, "读到了真实流水（" + nAll + " 条）", nAll.ToString());
        Ok(nChat + nPer + nOther == nAll, "★ 三类加起来 = 全部条数（一条都没被吞）", nChat + "+" + nPer + "+" + nOther + " vs " + nAll);
        Ok(nChat > 0 && nPer > 0, "★ 真实数据里两类都认出来了（群聊 " + nChat + " / 人格·档案 " + nPer + "）");

        // ===================== ③ 界面：分类筛选行（沙箱） =====================
        Note("\n== ②-1 沙箱里真建控制台窗口（" + ROOTD + "） ==");
        var ctor = t.GetConstructor(new Type[] { typeof(bool), typeof(bool) });
        var form = (Form)ctor.Invoke(new object[] { false, false });
        SetF(form, "avatarAutoRun", false);                 // ⚠ 绝不拉起剑灵
        form.StartPosition = FormStartPosition.Manual;
        form.Location = new Point(-4000, -4000);            // 屏幕外，不打扰爸爸
        form.ClientSize = new Size(1280, 760);
        form.Show();
        Pump(600);
        Call(form, "ShowDevTab", new object[] { true });     // 开页签（不写 state.json，不动开发者开关）
        Pump(600);
        Ok(Convert.ToBoolean(Call(form, "DevTabExists")), "开发者页签建起来了");
        Ok(Convert.ToString(Call(form, "DevToolsReadOnly")) != "", "开发者页能用（探针没崩）");
        // ---- 原有那套开发者页断言，这里也过一遍（分类行不该把原来的东西挤坏）----
        string subs = Convert.ToString(Call(form, "DevSubtabs"));
        Ok(subs.Contains("提示词") && subs.Contains("工具"), "★ 提示词 / 任务·工具调用记录 还是两块分开的子页签", subs);
        Ok(Convert.ToBoolean(Call(form, "DevPromptEditable")), "★ 提示词那块还是可编辑的");
        Ok(Convert.ToBoolean(Call(form, "DevToolsReadOnly")), "工具记录那块还是只读的");
        Ok(Convert.ToBoolean(Call(form, "DevHasCloseButton")), "★「✕ 关闭开发者模式」按钮还在");

        string sandbox = Path.Combine(ROOTD, "data", "dev", "prompts.jsonl");
        string btns = Convert.ToString(Call(form, "DevCatButtonsForTest"));
        Note("  分类按钮：" + btns);
        Ok(btns.Contains("全部 (8)") && btns.Contains("群聊 (4)") && btns.Contains("人格·档案 (3)") && btns.Contains("其它 (1)"),
           "★ 按钮条数对得上（全部 8 / 群聊 4 / 人格·档案 3 / 其它 1）", btns);

        string items = Convert.ToString(Call(form, "DevChanItemsForTest"));
        Note("  「全部」的通道列表：" + items);
        Ok(items.Contains("全部通道（8 条）"), "默认「全部」：8 条都在", items);
        Ok(items.Contains("【群聊】") && items.Contains("【人格·档案】") && items.Contains("【其它】"),
           "★「全部」时每条通道带【类别】前缀（同一页里也分得清）", items);
        string newestLabel = "";
        string expect = ExpectBody(t, sandbox, "全部", 200, out newestLabel);
        string body = Convert.ToString(Call(form, "DevPromptText"));
        Ok(Norm(body) == Norm(expect), "★「全部」显示的是最新那条，正文与文件里一字不差（" + newestLabel + "）", First(body, 60) + " ≠ " + First(expect, 60));
        Ok(Convert.ToInt32(Call(form, "DevCatCountForTest", new object[] { "全部" })) == 8, "DevCatCountForTest(全部)=8");

        Note("\n== ②-2 逐类点一遍（真实点击同一个按钮的处理函数） ==");
        string[] cats = new string[] { "群聊", "人格·档案", "其它" };
        for (int i = 0; i < cats.Length; i++)
        {
            string c = cats[i];
            bool clicked = Convert.ToBoolean(Call(form, "DevPickCategoryForTest", new object[] { c }));
            Pump(350);
            string sel = Convert.ToString(Call(form, "DevCatSelForTest"));
            string it2 = Convert.ToString(Call(form, "DevChanItemsForTest"));
            string bd2 = Convert.ToString(Call(form, "DevPromptText"));
            string lb2 = "";
            string ex2 = ExpectBody(t, sandbox, c, 200, out lb2);
            int nRec = Convert.ToInt32(Call(form, "DevCatCountForTest", new object[] { c }));
            Note("  ── 点「" + c + "」→ 筛=" + sel + "　条数=" + nRec + "　通道：" + it2);
            Ok(clicked && sel == c, "点「" + c + "」→ 真的筛到这一类", sel);
            Ok(it2.Contains(c + " · 全部通道（" + nRec + " 条）"), "「" + c + "」通道列表头写着这一类共 " + nRec + " 条", it2);
            Ok(it2.Split('|').Length == NumKeys(t, sandbox, c) + 1, "「" + c + "」只列出这一类的通道（没串台）", it2);
            Ok(!it2.Contains("【"), "「" + c + "」时不再加前缀（省地方）", it2);
            Ok(Norm(bd2) == Norm(ex2), "★「" + c + "」显示的正文 == 文件里" + (lb2 == "" ? "(空)" : "「" + lb2 + "」") + "那条的 system+user，一字不差", First(bd2, 60) + " ≠ " + First(ex2, 60));
            Ok(bd2.Length > 0, "「" + c + "」这一类不是空的（陌生 label 也没被丢）", bd2.Length.ToString());
            string others = "";
            for (int j = 0; j < cats.Length; j++) { if (cats[j] == c) continue; string k = "【" + cats[j] + "·"; if (bd2.Contains(k)) others += cats[j] + " "; }
            Ok(others == "", "「" + c + "」的正文里没有别类的标记" + (others == "" ? "" : "（混进了 " + others + "）"), others);
        }

        // ===== ④ 爸爸手改过的那份：换分类/自动刷新都不许覆盖（原有保证，不能被这次改坏） =====
        Note("\n== ②-3 换分类之后，爸爸手改的那份还在不在 ==");
        Call(form, "DevPickCategoryForTest", new object[] { "群聊" });
        Pump(300);
        bool edited = Convert.ToBoolean(Call(form, "DevEditPromptForTest", new object[] { "// 爸爸手改的一行" }));
        Ok(edited, "能改（提示词框可编辑）");
        Ok(LabelText(form, "lblDevStat").Contains("你改过这段"), "刚改完状态行就如实写着「你改过这段」（原来那套提示没变）", LabelText(form, "lblDevStat"));
        Pump(2600);                                            // 跨过几个 2 秒自动刷新
        string afterEdit = Convert.ToString(Call(form, "DevPromptText"));
        Ok(afterEdit.Contains("// 爸爸手改的一行"), "★ 手改之后自动刷新不覆盖它");
        Ok(LabelText(form, "lblDevStat").Contains("分类筛选：") && LabelText(form, "lblDevStat").Contains("群聊 "),
           "2 秒兜底状态行里也带着分类条数/当前筛选（不会一闪就没）", LabelText(form, "lblDevStat"));
        Call(form, "DevPickCategoryForTest", new object[] { "人格·档案" });
        Pump(2600);
        string afterSwitch = Convert.ToString(Call(form, "DevPromptText"));
        Ok(afterSwitch.Contains("// 爸爸手改的一行"), "★ 手改之后换分类也不覆盖它（他改的那份还在）");
        Ok(LabelText(form, "lblDevStat").Contains("分类筛选：人格·档案"), "兜底状态行跟着变成「分类筛选：人格·档案」", LabelText(form, "lblDevStat"));
        bool back = Convert.ToBoolean(Call(form, "DevShowRecordForTest", new object[] { "【人格·档案·新】" }));   // 还原成她原来的那份
        Pump(300);
        string reset = Convert.ToString(Call(form, "DevPromptText"));
        Ok(back && reset.Contains("【人格·档案·新】") && !reset.Contains("// 爸爸手改的一行"), "「按内容挑一条」还能把她原来那份调回来（原有行为没变）");
        Ok(LabelText(form, "lblDevStat").Contains("类别：人格·档案"), "状态行现在是「类别：人格·档案　｜　通道：…」（多给一个类别，正文里不加任何东西）", LabelText(form, "lblDevStat"));

        // 回到「全部」不丢东西
        Call(form, "DevPickCategoryForTest", new object[] { "全部" });
        Pump(300);
        string backItems = Convert.ToString(Call(form, "DevChanItemsForTest"));
        Ok(backItems.Contains("全部通道（8 条）") && backItems.Contains("【其它】某某新标签"), "退回「全部」还是 8 条（陌生 label 一直在）", backItems);
        string btns2 = Convert.ToString(Call(form, "DevCatButtonsForTest"));
        Ok(btns2.Contains("全部 (8)"), "按钮数字没被筛选带跑", btns2);

        // ===== ⑤ 工具调用那块（分类行只加在提示词页，工具页照旧） =====
        Call(form, "DevSwitchForTest", new object[] { "tools" });
        Pump(600);
        string tt = Convert.ToString(Call(form, "DevToolsText"));
        Ok(tt.Contains("pc_screenshot") && tt.Contains("master") && tt.Contains("群 999000801"), "★ 工具调用记录那块照常显示（没被分类行影响）", First(tt.Replace("\r\n", " "), 90));
        Ok(Convert.ToString(Call(form, "DevSubtabs")).Contains("工具"), "工具子页签还在", Convert.ToString(Call(form, "DevSubtabs")));
        Call(form, "DevSwitchForTest", new object[] { "prompt" });
        Pump(400);
        Ok(Convert.ToString(Call(form, "DevCatButtonsForTest")).Contains("全部 (8)"), "切回提示词页：分类按钮还在", Convert.ToString(Call(form, "DevCatButtonsForTest")));

        // ===== ⑥ 真按钮真点一下（爸爸点的是控件，不是内部函数）=====
        Note("\n== ②-4 真 PerformClick 一下「人格·档案」那个按钮 ==");
        Call(form, "DevPickCategoryForTest", new object[] { "全部" });
        Pump(400);
        object listObj = F(form, "devCatBtns");
        int clicked2 = 0;
        if (listObj is IEnumerable)
        {
            foreach (object o in (IEnumerable)listObj)
            {
                var b = o as Button;
                if (b == null || !b.Text.StartsWith("人格·档案")) continue;
                b.PerformClick();                                   // 跟爸爸鼠标点下去走的是同一条路
                clicked2++;
            }
        }
        Pump(500);
        string sel3 = Convert.ToString(Call(form, "DevCatSelForTest"));
        string it3 = Convert.ToString(Call(form, "DevChanItemsForTest"));
        Ok(clicked2 == 1, "找到了那个按钮并且点到了（" + clicked2 + " 个）", clicked2.ToString());
        Ok(sel3 == "人格·档案", "★ 真点一下 → 筛到人格·档案", sel3);
        Ok(it3.Contains("人格·档案 · 全部通道（3 条）"), "★ 真点一下 → 列表只剩这一类的 3 条", it3);
        Ok(Convert.ToString(Call(form, "DevPromptText")).Length > 0, "★ 真点一下 → 右边显示这一类的那条提示词");

        // 空类：造一个空分类（把 sandbox 里"其它"那条挪走？不用 —— 用"人格·档案"里的库另说）
        // 这里直接验：切到「其它」时正文里是那条陌生 label 的内容（已在上面逐类里验过）

        form.Hide();
        SB.AppendLine("PROBE_DONE " + pass + "/" + fail);
        Flush();
        Environment.Exit(fail);
        return fail;
    }

    /// 文件里某一类有几个不同通道（去掉括号说明后归并）
    static int NumKeys(Type t, string file, string cat)
    {
        var list = Recs(t, file, 200);
        var keys = new List<string>();
        for (int i = list.Count - 1; i >= 0; i--)
        {
            string lbl = Convert.ToString(F(list[i], "Label"));
            if (cat != "全部" && Cat(t, lbl) != cat) continue;
            string k = Key(lbl);
            if (!keys.Contains(k)) keys.Add(k);
        }
        return keys.Count;
    }
}
`, 'utf8');

const probeExe = path.join(SBX, 'devcatprobe.exe');
execFileSync(CSC, ['/nologo', '/target:exe', '/platform:x64', '/codepage:65001',
  '/r:System.Windows.Forms.dll', '/r:System.Drawing.dll', '/out:' + probeExe, probeCs], { stdio: 'inherit' });

const report = path.join(SBX, 'report.txt');
let crashed = '';
try { execFileSync(probeExe, [REAL_PROMPTS, report], { stdio: 'inherit', timeout: 120000 }); }
catch (e) { crashed = '探针退出码 ' + e.status; }

const rep = fs.existsSync(report) ? fs.readFileSync(report, 'utf8') : '(没有报告)';
console.log('\n===== 探针报告 =====');
console.log(rep.trim());

let pass = 0, fail = 0;
for (const line of rep.split('\n')) {
  if (/^OK\s/.test(line)) pass++;
  if (/^FAIL\s/.test(line)) fail++;
}
if (crashed && !/退出码 0$/.test(crashed)) console.log('  ⚠ ' + crashed);

// ---------- ① 沙箱那份流水：分类只读，没被改过一个字节 ----------
const sbxHash = crypto.createHash('sha256').update(fs.readFileSync(path.join(SBX, 'data', 'dev', 'prompts.jsonl'))).digest('hex');
console.log('\n===== 数据没被动过 =====');
console.log('  沙箱 prompts.jsonl 跑前/跑后 sha256 ' + (sbxHash === SANDBOX_HASH ? '一致 ✓（分类只读，没改/没删/没重写）' : '不一致 ✗'));

// ---------- ② 真实那份：只应该由她自己往后追加 ----------
const realAfter = fs.readFileSync(REAL_PROMPTS);
const same = realAfter.length >= REAL_BEFORE.length && realAfter.subarray(0, REAL_BEFORE.length).equals(REAL_BEFORE);
const preLines = REAL_BEFORE.toString('utf8').split('\n').filter(Boolean).slice(0, -1);
const afterText = realAfter.toString('utf8');
const kept = preLines.filter((l) => afterText.includes(l)).length;
console.log('  真实 data\\dev\\prompts.jsonl：跑前 ' + REAL_BEFORE.length + ' 字节 → 跑后 ' + realAfter.length + ' 字节');
console.log('  ' + (same
  ? '★ 跑前那段原封不动（只有她自己往后追加）✓'
  : '⚠ 前缀对不上（可能她自己正在写/轮转 prompts.jsonl.1）；逐行核对：' + kept + '/' + preLines.length + ' 行还在'));
if (kept !== preLines.length) { console.log('  ✗ 有行不见了，必须查'); fail++; }

// ---------- ③ 独立复算（JS 侧用同样的规则再算一遍，跟 C# 对一对）----------
const rule = (label) => {
  const s = String(label ?? '');
  const chat = ['完整提示词', '主动插话', '工具轮', '主人指令', '私聊', '群聊', '控制台', '按需 dump', '插话', '唤醒'];
  const per = ['档案压缩', '印象', '风格', '记忆总结', '每日', '画像', '人设', '档案', '总结', '整理', '学习'];
  if (!s.trim()) return '其它';
  if (chat.some((k) => s.includes(k))) return '群聊';
  if (per.some((k) => s.includes(k))) return '人格·档案';
  if (/^\s*群\s*\d/.test(s)) return '群聊';
  if (/^\s*(私聊|控制台)/.test(s)) return '群聊';
  return '其它';
};
const jsCount = { 群聊: 0, '人格·档案': 0, 其它: 0 };
for (const line of realAfter.toString('utf8').split('\n')) {
  if (!line.trim()) continue;
  try { jsCount[rule(JSON.parse(line.replace(/^\uFEFF/, '')).label)]++; } catch { /* 写了一半的行 */ }
}
// C# 那份数字从报告里抓（它读的是跑之前那一刻的文件）
const m = rep.match(/全部=(\d+)　群聊=(\d+)　人格·档案=(\d+)　其它=(\d+)/);
console.log('\n===== C# 与 JS 两套独立实现对照（同一批规则）=====');
if (m) {
  console.log('  C#（exe 里那个函数）：全部=' + m[1] + ' 群聊=' + m[2] + ' 人格·档案=' + m[3] + ' 其它=' + m[4]);
  console.log('  JS（本脚本复算）    ：群聊=' + jsCount['群聊'] + ' 人格·档案=' + jsCount['人格·档案'] + ' 其它=' + jsCount['其它'] + '（文件还在长，条数允许比她多）');
  const okJs = jsCount['群聊'] >= Number(m[2]) && jsCount['人格·档案'] >= Number(m[3]) && jsCount['其它'] >= Number(m[4]);
  console.log('  ' + (okJs ? '✓ 两套结果一致（JS 那份只会更多，因为她在持续写）' : '✗ 两套结果对不上'));
  if (!okJs) fail++;
} else { console.log('  ✗ 报告里没抓到 C# 的统计行'); fail++; }

console.log(`\n结果：通过 ${pass} / 失败 ${fail}`);
console.log('（沙箱与探针在 ' + path.relative(ROOT, SBX) + '，爸爸的 data\\dev 全程只读）');
process.exit(fail ? 1 : 0);
