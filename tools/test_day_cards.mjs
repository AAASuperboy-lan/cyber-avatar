// ① 每日群记忆「可收起/展开的每一天」卡片 —— 离线自测
// 爸爸 2026-09-27：「每一天的记忆做成可以收起和展开的；每日群记忆是她总结的，是描述今天发生的事情，
//                  每个群都不一样」
//
// 做法：造两个"假群"的 daily 文件 → 编译一个小探针（反射进真 exe）→ 真的构造控制台窗口、
//      真的点卡片标题（发 Click 事件）、把观察结果写进报告 → 断言。
// 用完把假群和探针都删掉（假群不在 config.groups 里，夜里归档也不会碰它）。
// 用法：node tools/test_day_cards.mjs
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const EXE = path.join(ROOT, '控制台.exe');
const CSC = 'C:\\Windows\\Microsoft.NET\\Framework64\\v4.0.30319\\csc.exe';
const TMP = path.join(ROOT, 'data', 'tmp', 'daycards');
const GA = '999900771';   // 假群 A
const GB = '999900772';   // 假群 B
const MARK_A = 'TOKEN-A-霄今天说的';
const MARK_B = 'TOKEN-B-另一个群的事';
const GROUP_MARK = 'TOKEN-群级长期记忆';
const DAYS = ['2026-09-27', '2026-09-26', '2026-09-25'];

let pass = 0, fail = 0;
const ok = (c, l, extra = '') => { if (c) { pass++; console.log('  ✅ ' + l); } else { fail++; console.log('  ❌ ' + l + (extra ? '  → ' + extra : '')); } };

// ---------- 1. 造假数据 ----------
fs.rmSync(TMP, { recursive: true, force: true });
fs.mkdirSync(TMP, { recursive: true });
function writeGroup(gid, name, mark) {
  const dir = path.join(ROOT, 'data', 'persona', 'groups', gid);
  fs.mkdirSync(dir, { recursive: true });
  DAYS.forEach((d, i) => {
    fs.writeFileSync(path.join(dir, `daily_${d}.md`), [
      `# 群 ${gid} · ${d} 每日群记忆（① 按天按群）`,
      '',
      `> 霄自己写的（夜间记忆归档，可人工修正）｜更新于 ${d} 01:08:01｜今天的事 ${i + 1} 条 · 群规/黑话/梗 0 条 · 今日人物 ${i + 3} 人`,
      `> **这是"${d}"这一天的群记忆**：今天群里发生了什么…`,
      '',
      '## 今天群里发生了什么',
      `- ${mark} —— ${d} 的第 ${i + 1} 件事`,
      '',
      '## 今天每个人在群里怎么样',
      '- 某某今天挺活跃的',
    ].join('\n'), 'utf8');
  });
  fs.writeFileSync(path.join(dir, 'group.md'), [
    `# 群 ${gid} 的群级记忆（群规 / 黑话 / 梗 / 重要事件）`,
    '',
    '> 霄自己攒的（夜间记忆归档 + 她随口记，可人工修正）｜更新于 2026-09-27 01:08:01｜共 2 条（上限 60）',
    '> **只属于本群**：别的群的任何人、任何事都不会写进这个文件。',
    '',
    `- ${GROUP_MARK}（${name}）`,
  ].join('\n'), 'utf8');
}
writeGroup(GA, '假群A', MARK_A);
writeGroup(GB, '假群B', MARK_B);

// ---------- 2. 写探针源码 ----------
const probeCs = path.join(TMP, 'DayCardsProbe.cs');
fs.writeFileSync(probeCs, String.raw`
using System;
using System.Collections;
using System.Collections.Generic;
using System.ComponentModel;
using System.Drawing;
using System.IO;
using System.Reflection;
using System.Text;
using System.Windows.Forms;

class DayCardsProbe
{
    static StringBuilder SB = new StringBuilder();
    static int pass = 0, fail = 0;
    static string OUT = "";
    // 每一步都**立刻**追加到报告文件：万一某一步把进程搞崩了，也能看出崩在哪
    static void Flush()
    {
        try { File.WriteAllText(OUT, SB.ToString(), new UTF8Encoding(false)); } catch { }
    }
    static void Step(string s) { SB.AppendLine("… " + s); Flush(); }
    static void Ok(bool cond, string label, string extra = "")
    {
        if (cond) { pass++; SB.AppendLine("OK   " + label); }
        else { fail++; SB.AppendLine("FAIL " + label + (extra == "" ? "" : "  -> " + extra)); }
        Flush();
    }

    static object F(object o, string name)   // 取私有字段
    {
        var f = o.GetType().GetField(name, BindingFlags.NonPublic | BindingFlags.Instance);
        return f == null ? null : f.GetValue(o);
    }
    static void SetF(object o, string name, object v)
    {
        var f = o.GetType().GetField(name, BindingFlags.NonPublic | BindingFlags.Instance);
        if (f != null) f.SetValue(o, v);
    }
    static object Call(object o, string name, params object[] args)
    {
        var m = o.GetType().GetMethod(name, BindingFlags.NonPublic | BindingFlags.Instance);
        return m == null ? null : m.Invoke(o, args);
    }
    static void FireClick(Control c)   // 真的把 Click 事件发出去
    {
        var evProp = typeof(Component).GetProperty("Events", BindingFlags.NonPublic | BindingFlags.Instance);
        var list = (EventHandlerList)evProp.GetValue(c, null);
        var key = typeof(Control).GetField("EventClick", BindingFlags.NonPublic | BindingFlags.Static).GetValue(null);
        var d = list[key];
        if (d == null) { SB.AppendLine("（注意：这个控件没有 Click 处理器）"); return; }
        d.DynamicInvoke(new object[] { c, EventArgs.Empty });
    }

    static List<Label> Labels(Panel p)
    {
        var r = new List<Label>();
        foreach (Control c in p.Controls) if (c is Label) r.Add((Label)c);
        return r;
    }
    static List<TextBox> Boxes(Panel p)
    {
        var r = new List<TextBox>();
        foreach (Control c in p.Controls) if (c is TextBox) r.Add((TextBox)c);
        return r;
    }
    static string AllText(Panel p)
    {
        var sb = new StringBuilder();
        foreach (Control c in p.Controls) sb.Append(c.Text).Append('\n');
        return sb.ToString();
    }
    static string Short(string s, int n = 90) { return s == null ? "" : (s.Length <= n ? s : s.Substring(0, n) + "…"); }

    [STAThread]
    static int Main(string[] args)
    {
        string root = AppDomain.CurrentDomain.BaseDirectory.TrimEnd('\\');
        string outPath = args.Length > 0 ? args[0] : Path.Combine(root, "data", "tmp", "daycards_report.txt");
        string A = args.Length > 1 ? args[1] : "999900771";
        string B = args.Length > 2 ? args[2] : "999900772";
        string markA = args.Length > 3 ? args[3] : "TOKEN-A";
        string markB = args.Length > 4 ? args[4] : "TOKEN-B";
        string groupMark = args.Length > 5 ? args[5] : "TOKEN-群级长期记忆";

        OUT = outPath;
        SB.AppendLine("探针开始 " + DateTime.Now.ToString("HH:mm:ss"));
        Flush();
        Application.EnableVisualStyles();
        Application.SetCompatibleTextRenderingDefault(false);
        Step("加载 控制台.exe");
        var asm = Assembly.LoadFrom(Path.Combine(root, "控制台.exe"));
        var t = asm.GetType("CyberConsole");
        var ctor = t.GetConstructor(new Type[] { typeof(bool) });
        Step("构造窗口");
        var form = (Form)ctor.Invoke(new object[] { false });
        SetF(form, "avatarAutoRun", false);        // 探针绝不拉起剑灵
        Step("构造完成，调 RefreshMemDaily");
        Call(form, "RefreshMemDaily", new object[] { false });
        Step("RefreshMemDaily 完成");

        var panel = (Panel)F(form, "pnlDayCards");
        Ok(panel != null, "① 页面里有卡片区 pnlDayCards");

        // ---- 选假群 A ----
        SetF(form, "daySelGid", A);
        SetF(form, "daySelDate", "");
        Call(form, "FillMemDaily");
        var labels = Labels(panel);
        var boxes = Boxes(panel);
        SB.AppendLine("--- 群 A 首次渲染 ---");
        foreach (var l in labels) SB.AppendLine("  标题：" + Short(l.Text, 120));
        SB.AppendLine("  label 数=" + labels.Count + "  可见正文框=" + boxes.Count);
        Ok(labels.Count == 4, "② 3 天 + 群级长期记忆 = 4 张卡片（label 4 个）", "实际 " + labels.Count);
        Ok(boxes.Count == 1, "③ 默认只展开最新的一天（其他卡片收起）", "可见正文框 " + boxes.Count);
        string firstBody = boxes.Count > 0 ? boxes[0].Text : "";
        Ok(firstBody.Contains(markA), "④ 最新一天的正文是她写的今天的事", Short(firstBody));
        Ok(!firstBody.Contains("可人工修正") && !firstBody.Contains("只属于本群"), "⑤ 正文里没有那几行「>」元信息（面板不显示说明）");
        Ok(!firstBody.Contains("每日群记忆（① 按天按群）") && !firstBody.Contains("的群级记忆（群规"), "⑥ 正文里没有重复的文件标题行（卡片头已经写了日期/群名）", Short(firstBody, 60));
        bool datesInHeads = true;
        foreach (string d in new string[] { "2026-09-27", "2026-09-26", "2026-09-25" })
            if (!AllText(panel).Contains(d)) datesInHeads = false;
        Ok(datesInHeads, "⑦ 每张卡片标题上都有它自己那一天");
        Ok(AllText(panel).Contains("今天的事"), "⑧ 卡片标题带着那天的统计（今天的事 N 条…）");
        Ok(AllText(panel).Contains("周"), "⑨ 标题里带星期几");

        // ---- 点第 2 天的标题 → 展开 ----
        Label day2 = null;
        foreach (var l in labels) if (l.Text.Contains("2026-09-26")) day2 = l;
        Ok(day2 != null, "⑩ 找得到第 2 天（2026-09-26）的标题");
        if (day2 != null)
        {
            SB.AppendLine("--- 点第 2 天标题（展开）---");
            FireClick(day2);
            boxes = Boxes(panel);
            SB.AppendLine("  点后可见正文框=" + boxes.Count);
            Ok(boxes.Count == 2, "⑪ 点标题 → 那天展开了（可见正文框 1 → 2）", "实际 " + boxes.Count);
            bool has26 = false;
            foreach (var b in boxes) if (b.Text.Contains("2026-09-26 的第 2 件事")) has26 = true;
            Ok(has26, "⑫ 展开出来的是那一天自己的内容");
            var exp = (Dictionary<string, bool>)F(form, "dayExpanded");
            bool open26 = false;
            try { open26 = exp[A + "|2026-09-26"]; } catch { }
            Ok(open26, "⑬ 展开状态记在 dayExpanded 里（重读不会丢）", "Keys=" + exp.Count);

            SB.AppendLine("--- 再点一次（收起）---");
            var day2b = null as Label;
            foreach (var l in Labels(panel)) if (l.Text.Contains("2026-09-26")) day2b = l;
            FireClick(day2b);
            boxes = Boxes(panel);
            Ok(boxes.Count == 1, "⑭ 再点一次 → 收起（可见正文框回到 1）", "实际 " + boxes.Count);
            bool open26b = true;
            try { open26b = exp[A + "|2026-09-26"]; } catch { }
            Ok(open26b == false, "⑮ 收起状态也记住了");
        }

        // ---- 群级长期记忆那张卡 ----
        Label groupCard = null;
        foreach (var l in Labels(panel)) if (l.Text.Contains("群级长期记忆")) groupCard = l;
        Ok(groupCard != null, "⑯ 有一张单独的「群级长期记忆」卡片");
        if (groupCard != null)
        {
            FireClick(groupCard);
            boxes = Boxes(panel);
            bool hasGroup = false;
            foreach (var b in boxes) if (b.Text.Contains(groupMark)) hasGroup = true;
            Ok(boxes.Count == 2 && hasGroup, "⑰ 点它能展开群级长期记忆的内容", "可见框 " + boxes.Count);
            Ok(!boxes[0].Text.Contains(groupMark), "⑱ 群级长期记忆没有混进「某一天」的正文里");
        }

        // ---- 跨群隔离：A 的页面里绝不能出现 B 的东西 ----
        string allA = AllText(panel);
        Ok(!allA.Contains(markB) && !allA.Contains(B), "⑲ ★ A 群的页面里没有 B 群的任何内容（每个群都不一样）", allA.Contains(markB) ? "混进了 " + markB : "");

        // ---- 切到 B 群 ----
        SetF(form, "daySelGid", B);
        SetF(form, "daySelDate", "");
        Call(form, "FillMemDaily");
        string allB = AllText(panel);
        SB.AppendLine("--- 切到群 B ---");
        SB.AppendLine("  可见正文框=" + Boxes(panel).Count);
        Ok(BodyText(panel).Contains(markB), "⑳ ★ 切到 B 群 → 显示的是 B 群自己的记忆", Short(BodyText(panel)));
        Ok(!BodyText(panel).Contains(markA), "㉑ ★ B 群里没有 A 群的内容");
        Ok(Boxes(panel).Count == 1, "㉒ B 群同样默认只展开最新一天", "可见框 " + Boxes(panel).Count);

        // ---- 高度合理 ----
        int h = 0;
        foreach (var b in Boxes(panel)) h = Math.Max(h, b.Height);
        Ok(h >= 52 && h <= 420, "㉓ 展开的正文高度在 52~420 之间（自己会滚）", "最高 " + h);

        SB.AppendLine();
        SB.AppendLine("结果：通过 " + pass + " / 失败 " + fail);
        try { Directory.CreateDirectory(Path.GetDirectoryName(outPath)); } catch { }
        Flush();
        return fail == 0 ? 0 : 1;
    }

    static string BodyText(Panel p)
    {
        var sb = new StringBuilder();
        foreach (Control c in p.Controls) if (c is TextBox) sb.Append(c.Text).Append('\n');
        return sb.ToString();
    }
}
`, 'utf8');

// ---------- 3. 编译 + 跑探针 ----------
const probeExe = path.join(ROOT, '控制台probe_daycards.exe');
const report = path.join(TMP, 'report.txt');
execFileSync(CSC, ['/nologo', '/target:exe', '/platform:x64',
  '/r:System.Windows.Forms.dll', '/r:System.Drawing.dll',
  '/out:' + probeExe, probeCs], { stdio: 'inherit' });
ok(fs.existsSync(probeExe), '探针编译成功');
let crashed = '';
try {
  execFileSync(probeExe, [report, GA, GB, MARK_A, MARK_B, GROUP_MARK], { stdio: 'inherit' });
} catch (e) {
  crashed = '探针进程异常退出（' + (e.status !== undefined ? e.status : e.message) + '）';
  console.log('  ⚠ ' + crashed + '，下面读它崩溃前写下的报告');
}
const rep = fs.existsSync(report) ? fs.readFileSync(report, 'utf8') : '(没有报告)';
console.log('\n===== 探针报告 =====');
console.log(rep.trim());
for (const line of rep.split('\n')) {
  if (/^(OK|FAIL)\s/.test(line)) ok(!line.startsWith('FAIL'), line.replace(/^(OK|FAIL)\s+/, ''));
}

// ---------- 4. 清理 ----------
for (const g of [GA, GB]) fs.rmSync(path.join(ROOT, 'data', 'persona', 'groups', g), { recursive: true, force: true });
fs.rmSync(probeExe, { force: true });
fs.rmSync(TMP, { recursive: true, force: true });
console.log(`\n结果：通过 ${pass} / 失败 ${fail}`);
process.exit(fail ? 1 : 0);
