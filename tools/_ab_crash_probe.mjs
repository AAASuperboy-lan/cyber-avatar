// 🧪 A/B 崩溃复现探针（只读现役 exe，绝不碰它、绝不碰剑灵）
//   用法：node tools\_ab_crash_probe.mjs <被验exe> <秒数> <标签>
//   ① 在 data\tmp\abcrash\<标签>\ 建一个**独立沙箱**（自己的数据目录，绝不写现役 data\）
//   ② 把被验 exe 复制成沙箱里的 控制台.exe，用反射把它跑起来（跟 tools\_shot_devcat.mjs 一个路子）
//   ③ 依次点一遍新加的东西：设置页三个复选框（含 🔥 火力全开）、总览页状态行、开发者页各分类按钮
//   ④ 全程每 2 秒写一行心跳；进程死了心跳就断 —— 断点时间戳就是死亡时刻
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const CSC = 'C:\\Windows\\Microsoft.NET\\Framework64\\v4.0.30319\\csc.exe';

const targetExe = process.argv[2] || path.join(ROOT, '控制台.exe');
const seconds = Number(process.argv[3] || 210);
const tag = process.argv[4] || 'cur';

const SBX = path.join(ROOT, 'data', 'tmp', 'abcrash', tag);
fs.rmSync(SBX, { recursive: true, force: true });
fs.mkdirSync(path.join(SBX, 'data'), { recursive: true });

// ---- 沙箱数据：真实 config.json / status.json（好让 Token() 正则跑在真体积上），panel_ui 关掉自动拉起 ----
fs.copyFileSync(targetExe, path.join(SBX, '控制台.exe'));
fs.copyFileSync(path.join(ROOT, 'config.json'), path.join(SBX, 'config.json'));
for (const f of ['status.json', 'bot.pid']) {
  const s = path.join(ROOT, 'data', f);
  if (fs.existsSync(s)) fs.copyFileSync(s, path.join(SBX, 'data', f));
}
fs.writeFileSync(path.join(SBX, 'data', 'panel_ui.json'),
  '{"theme":"暗色科技","w":1180,"h":660,"autostart_avatar":false,"last_start_method":0,"sidebar_collapsed":false,"ball":false}');
fs.writeFileSync(path.join(SBX, 'data', 'panel_cmd.jsonl'), '');
fs.writeFileSync(path.join(SBX, 'data', 'panel_log.txt'), '');
fs.writeFileSync(path.join(SBX, 'data', 'fire_mode.json'), '{"on":false,"at":0}');
for (const d of ['dev', 'console_chat', 'persona', 'tmp', 'logs']) fs.mkdirSync(path.join(SBX, 'data', d), { recursive: true });

const heart = path.join(SBX, 'heartbeat.txt');
const report = path.join(SBX, 'report.txt');

fs.writeFileSync(path.join(SBX, 'AbProbe.cs'), String.raw`
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Reflection;
using System.Text;
using System.Threading;
using System.Windows.Forms;

class AbProbe
{
    static string Heart, Report;
    static object F(object o, string n) { var f = o.GetType().GetField(n, BindingFlags.NonPublic | BindingFlags.Instance | BindingFlags.Public); return f == null ? null : f.GetValue(o); }
    static void SetF(object o, string n, object v) { var f = o.GetType().GetField(n, BindingFlags.NonPublic | BindingFlags.Instance | BindingFlags.Public); if (f != null) f.SetValue(o, v); }
    static object Call(object o, string n, params object[] a) { var m = o.GetType().GetMethod(n, BindingFlags.NonPublic | BindingFlags.Instance | BindingFlags.Public); return m == null ? null : m.Invoke(o, a); }
    static void Pump(int ms) { var e = DateTime.Now.AddMilliseconds(ms); while (DateTime.Now < e) { Application.DoEvents(); Thread.Sleep(20); } }
    static void H(string s) { try { File.AppendAllText(Heart, DateTime.Now.ToString("HH:mm:ss.fff") + " " + s + Environment.NewLine, new UTF8Encoding(false)); } catch { } }
    static void R(string s) { try { File.AppendAllText(Report, s + Environment.NewLine, new UTF8Encoding(false)); } catch { } }

    [STAThread]
    static void Main(string[] a)
    {
        Report = a[0]; Heart = a[1];
        int secs = int.Parse(a[2]);
        int pid = Process.GetCurrentProcess().Id;
        R("=== A/B 探针 pid=" + pid + " 目标exe=" + Path.GetFileName(Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "控制台.exe")) + " 时长=" + secs + "s ===");
        H("probe-start pid=" + pid);
        Application.EnableVisualStyles();
        Application.SetCompatibleTextRenderingDefault(false);
        // 探针自己兜住：托管异常一律记下来（对齐控制台的 ThreadException/UnhandledException 兜底）
        Application.ThreadException += delegate (object s, ThreadExceptionEventArgs e) { R("!! ThreadException " + e.Exception.GetType().FullName + ": " + e.Exception.Message); };
        AppDomain.CurrentDomain.UnhandledException += delegate (object s, UnhandledExceptionEventArgs e) { R("!! UnhandledException " + Convert.ToString(e.ExceptionObject)); };

        Form form = null;
        try
        {
            var asm = Assembly.Load(File.ReadAllBytes(Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "控制台.exe")));
            var t = asm.GetType("CyberConsole");
            var ctor = t.GetConstructor(new Type[] { typeof(bool), typeof(bool) });
            form = (Form)ctor.Invoke(new object[] { false, false });
            SetF(form, "avatarAutoRun", false);          // ⚠ 绝不拉起剑灵（沙箱里也没 status 心跳）
            form.StartPosition = FormStartPosition.Manual;
            form.Location = new Point(-4000, -4000);     // 屏幕外，不打扰爸爸
            form.Show();
            Pump(600);
            R("① 构造 + Show 成功；IsDisposed=" + form.IsDisposed);
            H("shown");
        }
        catch (Exception e) { R("!! 构造/Show 异常 " + e.ToString()); H("ctor-fail"); }

        try { Exercise(form); }
        catch (Exception e) { R("!! 动作阶段异常 " + e.ToString()); H("exercise-exception"); }

        // ④ 心跳阶段：每 2 秒一次，同时确认窗体没被 Dispose、定时器还在跑
        var t0 = DateTime.Now;
        int n = 0;
        while ((DateTime.Now - t0).TotalSeconds < secs)
        {
            Pump(2000);
            n++;
            bool dead = (form == null) || form.IsDisposed;
            H("tick " + n + " formAlive=" + (!dead) + " openForms=" + Application.OpenForms.Count);
            if (dead) { R("!! 窗体已 Dispose（第 " + n + " 拍）"); break; }
            // 每 5 拍再回到「设置/总览」过一遍新代码路径
            if (n % 5 == 0) { try { Exercise(form); } catch (Exception e) { R("!! 复访异常 " + e.ToString()); } }
        }
        R("主循环退出：共 " + n + " 拍；IsDisposed=" + (form == null ? -1 : (form.IsDisposed ? 1 : 0)));
        H("probe-end");
        R("SURVIVED_TO_END");
        try { if (form != null) form.Hide(); } catch { }
        Environment.Exit(0);
    }

    /// 把新加的东西点一遍：三个复选框（🔥 火力全开）、总览状态行、开发者页各分类按钮
    static void Exercise(Form form)
    {
        if (form == null || form.IsDisposed) return;
        var tabs = (TabControl)F(form, "tabs");
        var sb = new StringBuilder();
        // ---- ① 「设置」页：三个复选框（含新加的 🔥 火力全开）----
        int setIdx = -1;
        for (int i = 0; i < tabs.TabPages.Count; i++) if (tabs.TabPages[i].Text == "设置") setIdx = i;
        if (setIdx >= 0)
        {
            tabs.SelectedIndex = setIdx;
            Pump(400);
            string[] names = new string[] { "chkNyan", "chkSplit", "chkFire" };
            foreach (string nm in names)
            {
                var cb = F(form, nm) as CheckBox;
                if (cb == null) { sb.Append(nm + "=不存在 "); continue; }
                for (int k = 0; k < 3; k++)
                {
                    cb.Checked = !cb.Checked;      // 触发 CheckedChanged → Send(...) + LogLine(...)
                    Pump(250);
                }
                sb.Append(nm + "=点了6下(现值" + (cb.Checked ? "开" : "关") + ") ");
            }
            // ⚠ 不调 ApplySettings：它结尾是模态 MessageBox，关在屏幕外的窗口没人点 → 会把探针自己挂住
            //   （2026-10-16 实测：第一版探针就是这么"假死"的，不是控制台的问题）
            try { sb.Append("会下发的条目=" + (string)Call(form, "ApplySettingsForTest") + " "); }
            catch (Exception e) { sb.Append("ComputeSettingsDiff异常:" + e.GetBaseException().Message + " "); }
        }
        else sb.Append("没找到「设置」页 ");
        R("  动作：" + sb.ToString());

        // ---- ② 「总览」页：状态行（🔥 火力全开三态）每 2 秒被 RefreshUI 重画 ----
        int homeIdx = -1;
        for (int i = 0; i < tabs.TabPages.Count; i++) if (tabs.TabPages[i].Text == "总览") homeIdx = i;
        if (homeIdx >= 0) { tabs.SelectedIndex = homeIdx; Pump(2200); }
        var lblStat = F(form, "lblStat") as Label;
        if (lblStat != null)
        {
            string txt = lblStat.Text ?? "";
            int p = txt.IndexOf("火力全开");
            R("  总览状态行火力那段：" + (p < 0 ? "(没找到「火力全开」)" : txt.Substring(Math.Max(0, p - 4), Math.Min(90, txt.Length - Math.Max(0, p - 4))).Replace("\r", " ").Replace("\n", " ")));
        }

        // ---- ③ 「开发者」页：打开 + 各分类按钮 ----
        try
        {
            Call(form, "ShowDevTab", new object[] { true });
            Pump(500);
            string[] cats = new string[] { "群聊", "人格·档案", "其它", "全部" };
            foreach (string c in cats) { Call(form, "DevPickCategoryForTest", new object[] { c }); Pump(300); }
            R("  开发者页分类按钮：已逐个点 " + cats.Length + " 个");
        }
        catch (Exception e) { R("  开发者页异常：" + e.GetBaseException().Message); }
    }
}
`, 'utf8');

const probeExe = path.join(SBX, 'abprobe.exe');
execFileSync(CSC, ['/nologo', '/target:exe', '/platform:x64', '/codepage:65001',
  '/r:System.Windows.Forms.dll', '/r:System.Drawing.dll', '/out:' + probeExe,
  path.join(SBX, 'AbProbe.cs')], { stdio: 'inherit' });

console.log('=== A/B 沙箱 ' + SBX);
console.log('=== 被验 exe: ' + targetExe + ' (' + fs.statSync(targetExe).size + ' 字节)');
let code = 0, err = '';
const t0 = Date.now();
try {
  execFileSync(probeExe, [report, heart, String(seconds)], { stdio: 'inherit', timeout: (seconds + 120) * 1000 });
} catch (e) { code = e.status === undefined ? -999 : e.status; err = String(e.message); }
const dur = ((Date.now() - t0) / 1000).toFixed(1);
console.log('\n=== 探针进程退出码 = ' + code + '（0=自己正常退出；其它=被直接终止/崩溃）  实际跑了 ' + dur + ' 秒（要求 ' + seconds + ' 秒）');
if (err) console.log('   execFileSync: ' + err.slice(0, 300));
console.log('\n--- report.txt ---');
console.log(fs.existsSync(report) ? fs.readFileSync(report, 'utf8') : '(没有 report)');
const hb = fs.existsSync(heart) ? fs.readFileSync(heart, 'utf8').trim().split(/\r?\n/) : [];
console.log('\n--- heartbeat（共 ' + hb.length + ' 行）最后 8 行 ---');
console.log(hb.slice(-8).join('\n'));
const alive = hb.filter((l) => l.includes('formAlive=True')).length;
const dead = hb.filter((l) => l.includes('formAlive=False')).length;
console.log('\n=== 心跳统计：formAlive=True ' + alive + ' 拍，formAlive=False ' + dead + ' 拍');
console.log(fs.existsSync(report) && fs.readFileSync(report, 'utf8').includes('SURVIVED_TO_END')
  ? '✅ 结论：跑满全程活到最后（无静默退出）'
  : '❌ 结论：没跑满 —— 有静默退出或异常，看上面的心跳断点与 report');
