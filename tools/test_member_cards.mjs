// ② 群友档案「可收起/展开」卡片 —— 离线自测
// 爸爸 2026-10-14：「是不是控制台上只能显示一部分（数量是一样的），对每个人完整记忆做成可收起展开的，
//                  收起时只能看到近期的记忆点和对该群友的印象」
//
// 做法跟 test_day_cards 一样：造一个假群 + 一个假群友（3 天要点 + 一条印象）→ 编译探针反射进真 exe →
// 真的构造控制台窗口、真的点卡片标题 → 断言。用完把假群和探针都删掉（假群不在 config.groups 里，夜里归档不会碰）。
// 用法：node tools/test_member_cards.mjs
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const EXE = path.join(ROOT, '控制台.exe');
const CSC = 'C:\\Windows\\Microsoft.NET\\Framework64\\v4.0.30319\\csc.exe';
const TMP = path.join(ROOT, 'data', 'tmp', 'memcards');
const GID = '999900881';
const QQ = '777000111';
const NAME = '假群友甲';
const IMP = 'TOKEN-印象-嘴上爱抬杠但没恶意';
const D1 = '2026-10-12', D2 = '2026-10-13', D3 = '2026-10-14';
const T1 = 'TOKEN-最早的那天-12', T2 = 'TOKEN-中间那天-13', T3 = 'TOKEN-今天-14';

let pass = 0, fail = 0;
const ok = (c, l, extra = '') => { if (c) { pass++; console.log('  ✅ ' + l); } else { fail++; console.log('  ❌ ' + l + (extra ? '  → ' + extra : '')); } };

// ---------- 1. 造假数据 ----------
fs.rmSync(TMP, { recursive: true, force: true });
fs.mkdirSync(TMP, { recursive: true });
const gdir = path.join(ROOT, 'data', 'persona', 'groups', GID);
fs.mkdirSync(gdir, { recursive: true });
const lines = [
  `# 群友档案 · ${NAME}（${QQ}） · 群 ${GID}`,
  '',
  `> 霄自己写的（她攒的，可人工修正）｜更新于 2026-10-14 12:00:00｜最近说话 2026-10-14 11:00:00｜共 12 条要点（上限 100）｜覆盖 3 天（最早 ${D1}）`,
  '> **只属于本群**：这份档案只在这个群里有效。',
  '> 新的在上；同一条事实**沿用第一次记下的日期**。',
  '',
  '═══ ① 记忆要点 ═══',
  `- ${D3} 11:00:00 ｜ ${T3}`,
  `- ${D3} 10:30:00 ｜ 今天的第二条（较长的内容：${'很长的描述'.repeat(6)}）`,
  `- ${D3} 10:00:00 ｜ 今天的第三条`,
  `- ${D2} 21:00:00 ｜ ${T2}`,
  `- ${D2} 20:30:00 ｜ 中间那天第二条`,
  `- ${D2} 20:00:00 ｜ 中间那天第三条`,
  `- ${D2} 19:00:00 ｜ 中间那天第四条`,
  `- ${D1} 09:00:00 ｜ [黑话] ${T1}`,
  `- ${D1} 08:30:00 ｜ 最早那天第二条`,
  `- ${D1} 08:00:00 ｜ 最早那天第三条`,
  `- ${D1} 07:30:00 ｜ 最早那天第四条`,
  `- ${D1} 07:00:00 ｜ 最早那天第五条`,
  '',
  '═══ ② 印象（她对这个人整体的判断）═══',
  `- ${D3} 12:00:00 ｜ [印象] ${IMP}——${'这一段的其它内容'.repeat(8)}`,
  '',
].join('\n');
fs.writeFileSync(path.join(gdir, QQ + '.md'), lines, 'utf8');

// ---------- 2. 探针源码 ----------
const probeCs = path.join(TMP, 'MemCardsProbe.cs');
fs.writeFileSync(probeCs, String.raw`
using System;
using System.Collections;
using System.Collections.Generic;
using System.ComponentModel;
using System.IO;
using System.Reflection;
using System.Text;
using System.Windows.Forms;

class MemCardsProbe
{
    static StringBuilder SB = new StringBuilder();
    static int pass = 0, fail = 0;
    static string OUT = "";
    static void Flush() { try { File.WriteAllText(OUT, SB.ToString(), new UTF8Encoding(false)); } catch { } }
    static void Step(string s) { SB.AppendLine("… " + s); Flush(); }
    static void Ok(bool cond, string label, string extra = "")
    {
        if (cond) { pass++; SB.AppendLine("OK   " + label); }
        else { fail++; SB.AppendLine("FAIL " + label + (extra == "" ? "" : "  -> " + extra)); }
        Flush();
    }
    static object F(object o, string name)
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
    static void FireClick(Control c)
    {
        var evProp = typeof(Component).GetProperty("Events", BindingFlags.NonPublic | BindingFlags.Instance);
        var list = (EventHandlerList)evProp.GetValue(c, null);
        var key = typeof(Control).GetField("EventClick", BindingFlags.NonPublic | BindingFlags.Static).GetValue(null);
        var d = list[key];
        if (d == null) { SB.AppendLine("（注意：这个控件没有 Click 处理器）"); return; }
        d.DynamicInvoke(new object[] { c, EventArgs.Empty });
    }
    static List<Label> Labels(Panel p) { var r = new List<Label>(); foreach (Control c in p.Controls) if (c is Label) r.Add((Label)c); return r; }
    static List<TextBox> Boxes(Panel p) { var r = new List<TextBox>(); foreach (Control c in p.Controls) if (c is TextBox) r.Add((TextBox)c); return r; }
    static string AllText(Panel p) { var sb = new StringBuilder(); foreach (Control c in p.Controls) sb.Append(c.Text).Append('\n'); return sb.ToString(); }
    static string Short(string s, int n = 100) { return s == null ? "" : (s.Length <= n ? s : s.Substring(0, n) + "…"); }
    static string Joined(List<TextBox> boxes) { var sb = new StringBuilder(); foreach (var b in boxes) sb.Append(b.Text).Append('\n'); return sb.ToString(); }

    [STAThread]
    static int Main(string[] args)
    {
        string root = AppDomain.CurrentDomain.BaseDirectory.TrimEnd('\\');
        string outPath = args[0];
        string gid = args[1], qq = args[2];
        string imp = args[3], t1 = args[4], t2 = args[5], t3 = args[6];
        OUT = outPath;
        SB.AppendLine("探针开始 " + DateTime.Now.ToString("HH:mm:ss"));
        Flush();
        Application.EnableVisualStyles();
        Application.SetCompatibleTextRenderingDefault(false);
        var asm = Assembly.Load(File.ReadAllBytes(Path.Combine(root, "控制台.exe")));
        var t = asm.GetType("CyberConsole");
        var ctor = t.GetConstructor(new Type[] { typeof(bool) });
        var form = (Form)ctor.Invoke(new object[] { false });
        SetF(form, "avatarAutoRun", false);
        Call(form, "RefreshMemMembers", new object[] { false });
        SetF(form, "arcSelMemberGid", gid);
        SetF(form, "arcSelQq", qq);
        Call(form, "FillArcMember", new object[] { gid, qq });
        Step("FillArcMember 完成");

        var panel = (Panel)F(form, "pnlMemCards");
        var carrier = (TextBox)F(form, "tbArcDetail");
        if (panel == null)
        {
            // 现役 exe 还没换上带这个功能的版本 → 直接说清楚，别在后面空指针崩掉
            SB.AppendLine("FAIL 现役 控制台.exe 里没有 pnlMemCards（还没换上新 exe？先跑 data\\tmp\\swap_console.ps1）");
            Flush();
            return 1;
        }
        Ok(true, "① 群友档案页有卡片区 pnlMemCards");
        Ok(carrier != null, "② 数据载体 tbArcDetail 还在（自检/诊断用）");
        Ok(carrier != null && !carrier.Visible, "③ 数据载体不显示（界面只给卡片）", carrier == null ? "" : ("Visible=" + carrier.Visible));

        var labels = Labels(panel);
        var boxes = Boxes(panel);
        SB.AppendLine("--- 首次渲染 ---");
        foreach (var l in labels) SB.AppendLine("  标题：" + Short(l.Text, 120));
        SB.AppendLine("  label 数=" + labels.Count + "  可见正文框=" + boxes.Count);

        Ok(labels.Count >= 5, "④ 印象卡 + 分组标题 + 3 天 = 至少 5 个标题", "实际 " + labels.Count);
        Ok(boxes.Count == 1, "⑤ 默认只展开【印象】那一张（每天的都是收起的）", "可见正文框 " + boxes.Count);
        string first = boxes.Count > 0 ? boxes[0].Text : "";
        Ok(first.Contains(imp), "⑥ 收起状态下能看到【印象】", Short(first, 60));
        Ok(first.Contains(t3), "⑦ 收起状态下能看到最近期的记忆点（今天那条）", Short(first, 60));
        Ok(!first.Contains(t1), "⑧ 收起状态下不铺开最早那天（那要展开才看）");
        bool oneOpen = false, othersShut = false;
        foreach (var l in labels)
        {
            if (l.Text.Contains("印象")) oneOpen = l.Text.TrimStart().StartsWith("▾");
            if (l.Text.Contains("2026-10-12")) othersShut = l.Text.TrimStart().StartsWith("▸");
        }
        Ok(oneOpen, "⑨ 印象卡是展开态（▾）");
        Ok(othersShut, "⑩ 最早的每天卡是收起态（▸）");
        Ok(AllText(panel).Contains("共 12 条要点") && AllText(panel).Contains("覆盖 3 天"), "⑪ 卡片头/正文写了统计（共 N 条 / 覆盖 D 天）");
        foreach (string d in new string[] { "2026-10-12", "2026-10-13", "2026-10-14" })
            Ok(AllText(panel).Contains(d), "⑫ 卡片里能看到 " + d);

        // ★ 关键：一条都不少（回答"是不是只能显示一部分"）
        string full = carrier == null ? "" : carrier.Text;
        Ok(full.Contains(t1) && full.Contains(t2) && full.Contains(t3), "★★ 数据载体里有全部三天的要点（一条没丢）");
        Ok(full.Contains(imp), "★★ 数据载体里有印象");
        Ok(full.Contains("很长的描述"), "★★ 长条目也没被截掉");

        // 展开最早那天
        Label d1 = null;
        foreach (var l in labels) if (l.Text.Contains("2026-10-12")) d1 = l;
        Ok(d1 != null, "⑬ 找得到 2026-10-12 那张卡的标题");
        if (d1 != null)
        {
            FireClick(d1);
            boxes = Boxes(panel);
            Ok(boxes.Count == 2, "⑭ 点标题 → 那天展开（可见正文框 1 → 2）", "实际 " + boxes.Count);
            Ok(Joined(boxes).Contains(t1), "⑮ 展开出来的是那一天自己的内容");
            var st = (Dictionary<string, bool>)F(form, "memExpanded");
            bool open12 = false;
            try { open12 = st["mem|" + gid + "|" + qq + "|2026-10-12"]; } catch { }
            Ok(open12, "⑯ 展开状态记在 memExpanded 里（切走再回来还开着）");
            FireClick(d1);
            boxes = Boxes(panel);
            Ok(boxes.Count == 1, "⑰ 再点一次 → 又收起（可见正文框回到 1）", "实际 " + boxes.Count);
        }

        // 切到另一个人再切回来：印象卡仍然常开
        SetF(form, "arcSelQq", "888000222");
        Call(form, "FillArcMember", new object[] { gid, "888000222" });
        var boxes2 = Boxes(panel);
        Ok(boxes2.Count == 1 && boxes2[0].Text.Contains("还不存在"), "⑱ 没档案的人也有一张卡（写清「还没档案」）", boxes2.Count == 1 ? Short(boxes2[0].Text, 40) : ("框数 " + boxes2.Count));

        SB.AppendLine("结果：OK " + pass + " / FAIL " + fail);
        Flush();
        return fail == 0 ? 0 : 1;
    }
}
`, 'utf8');

// ---------- 3. 编译 + 跑 ----------
const probeExe = path.join(ROOT, 'memcardsprobe.exe');
execFileSync(CSC, ['/nologo', '/target:exe', '/platform:x64', '/r:System.Windows.Forms.dll', '/r:System.Drawing.dll',
  '/out:' + probeExe, probeCs], { stdio: 'inherit' });
const report = path.join(TMP, 'report.txt');
let code = 0;
try { execFileSync(probeExe, [report, GID, QQ, IMP, T1, T2, T3], { stdio: 'inherit' }); }
catch (e) { code = e.status || 1; console.log('（探针退出码 ' + code + '）'); }

const rep = fs.existsSync(report) ? fs.readFileSync(report, 'utf8') : '';
console.log('\n===== 探针报告 =====');
console.log(rep.trim());
for (const line of rep.split('\n')) {
  if (line.startsWith('OK   ')) ok(true, line.slice(5));
  else if (line.startsWith('FAIL ')) ok(false, line.slice(5));
}

// ---------- 4. 清理 ----------
fs.rmSync(probeExe, { force: true });
fs.rmSync(TMP, { recursive: true, force: true });
fs.rmSync(gdir, { recursive: true, force: true });

console.log(`\n结果：通过 ${pass} / 失败 ${fail}`);
process.exit(fail ? 1 : 0);
