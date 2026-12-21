// 🖼 把**控制台每一个标签页**渲染成 PNG（加上每个按钮的类型/文字清单），用来做"整站外观审计"。
// 爸爸 2026-10-14："你就改了第一页？！还有第一页下半排就是我要的效果，所有都照着这个整改"
//   → 光看代码不算数：这里真构造控制台窗口（挪到屏幕外，不闪他的桌面）、逐页截图、把按钮列出来。
// 产物：data/tmp/tabs/<页名>.png + data/tmp/tabs/buttons.txt
// 用法：node tools/render_console_tabs.mjs
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const CSC = 'C:\\Windows\\Microsoft.NET\\Framework64\\v4.0.30319\\csc.exe';
const TMP = path.join(ROOT, 'data', 'tmp', 'tabs');
fs.rmSync(TMP, { recursive: true, force: true });
fs.mkdirSync(TMP, { recursive: true });

const probeCs = path.join(TMP, 'TabsProbe.cs');
fs.writeFileSync(probeCs, String.raw`
using System;
using System.Collections.Generic;
using System.Drawing;
using System.Drawing.Imaging;
using System.IO;
using System.Reflection;
using System.Text;
using System.Windows.Forms;

class TabsProbe
{
    static object F(object o, string name)
    {
        var f = o.GetType().GetField(name, BindingFlags.NonPublic | BindingFlags.Instance | BindingFlags.Public);
        return f == null ? null : f.GetValue(o);
    }
    static void SetF(object o, string name, object v)
    {
        var f = o.GetType().GetField(name, BindingFlags.NonPublic | BindingFlags.Instance | BindingFlags.Public);
        if (f != null) f.SetValue(o, v);
    }
    static object Call(object o, string name, params object[] args)
    {
        var m = o.GetType().GetMethod(name, BindingFlags.NonPublic | BindingFlags.Instance | BindingFlags.Public);
        return m == null ? null : m.Invoke(o, args);
    }
    static string Safe(string s, int n) { return s == null ? "" : (s.Length <= n ? s : s.Substring(0, n)); }

    static void Dump(Control c, StringBuilder sb, string indent, string pagePath)
    {
        foreach (Control k in c.Controls)
        {
            string kind = k.GetType().Name;
            bool isBtn = k is Button;
            if (isBtn || k is CheckBox || k is RadioButton || k is NumericUpDown)
            {
                sb.AppendLine(pagePath + "\t" + kind + "\t" + Safe(k.Text, 40) + "\t" + k.Bounds.X + "," + k.Bounds.Y + " " + k.Bounds.Width + "x" + k.Bounds.Height + "\t" + (k.Visible ? "" : "(隐藏)"));
            }
            if (k.HasChildren) Dump(k, sb, indent + "  ", pagePath);
        }
    }

    [STAThread]
    static int Main(string[] args)
    {
        string root = AppDomain.CurrentDomain.BaseDirectory.TrimEnd('\\');
        string outDir = args[0];
        Application.EnableVisualStyles();
        Application.SetCompatibleTextRenderingDefault(false);
        var asm = Assembly.Load(File.ReadAllBytes(Path.Combine(root, "控制台.exe")));
        var t = asm.GetType("CyberConsole");
        var ctor = t.GetConstructor(new Type[] { typeof(bool) });
        var form = (Form)ctor.Invoke(new object[] { false });
        SetF(form, "avatarAutoRun", false);
        form.StartPosition = FormStartPosition.Manual;
        form.Location = new Point(-4000, -4000);          // 挪到屏幕外，别闪爸爸的桌面
        form.Size = new Size(1040, 720);
        form.Show();
        Application.DoEvents();
        try { Call(form, "RefreshUI"); } catch { }
        Application.DoEvents();

        var tabs = (TabControl)F(form, "tabs");
        var sb = new StringBuilder();
        var made = new List<string>();
        if (tabs == null) { File.WriteAllText(Path.Combine(outDir, "buttons.txt"), "没有找到 tabs\n", new UTF8Encoding(false)); return 1; }

        for (int i = 0; i < tabs.TabPages.Count; i++)
        {
            var page = tabs.TabPages[i];
            tabs.SelectedIndex = i;
            Application.DoEvents();
            string name = page.Text.Replace(" ", "_").Replace("/", "-").Replace("\\", "-");
            // 该页的子页签也逐个渲染
            var sub = (TabControl)F(form, "tabs");
            Control inner = null;
            foreach (Control c in page.Controls) if (c is TabControl) inner = c;
            string[] subNames = null;
            int subCount = 0;
            if (inner != null) { subCount = ((TabControl)inner).TabPages.Count; }
            for (int s = -1; s < subCount; s++)
            {
                if (s >= 0)
                {
                    ((TabControl)inner).SelectedIndex = s;
                    Application.DoEvents();
                    name = page.Text.Replace(" ", "_").Replace("/", "-") + "__" + ((TabControl)inner).TabPages[s].Text.Replace(" ", "_").Replace("/", "-").Replace("\\", "-");
                }
                try
                {
                    var bmp = new Bitmap(page.Width, page.Height);
                    page.DrawToBitmap(bmp, new Rectangle(0, 0, page.Width, page.Height));
                    bmp.Save(Path.Combine(outDir, Safe(name, 60) + ".png"), ImageFormat.Png);
                    made.Add(name + ".png");
                    bmp.Dispose();
                }
                catch (Exception e) { sb.AppendLine("截图失败 " + name + "：" + e.Message); }
                Dump(page, sb, "", page.Text);
            }
        }
        File.WriteAllText(Path.Combine(outDir, "buttons.txt"), sb.ToString(), new UTF8Encoding(false));
        File.WriteAllText(Path.Combine(outDir, "pages.txt"), string.Join("\n", made.ToArray()), new UTF8Encoding(false));
        form.Hide();
        form.Dispose();
        return 0;
    }
}
`, 'utf8');

const probeExe = path.join(ROOT, 'tabsprobe.exe');
execFileSync(CSC, ['/nologo', '/target:exe', '/platform:x64', '/r:System.Windows.Forms.dll', '/r:System.Drawing.dll',
  '/out:' + probeExe, probeCs], { stdio: 'inherit' });
let code = 0;
try { execFileSync(probeExe, [TMP], { stdio: 'inherit' }); } catch (e) { code = e.status || 1; console.log('（探针退出码 ' + code + '）'); }
fs.rmSync(probeExe, { force: true });

const pages = fs.existsSync(path.join(TMP, 'pages.txt')) ? fs.readFileSync(path.join(TMP, 'pages.txt'), 'utf8').trim().split('\n').filter(Boolean) : [];
console.log(`渲染了 ${pages.length} 张页面图 → ${path.relative(ROOT, TMP)}`);
for (const p of pages) console.log('  · ' + p);

const btns = fs.existsSync(path.join(TMP, 'buttons.txt')) ? fs.readFileSync(path.join(TMP, 'buttons.txt'), 'utf8') : '';
const byKind = {};
const byPage = {};
for (const line of btns.split('\n')) {
  const [page, kind] = line.split('\t');
  if (!page || !kind) continue;
  byKind[kind] = (byKind[kind] || 0) + 1;
  byPage[page] = (byPage[page] || 0) + 1;
}
console.log('\n按钮类控件统计：' + Object.entries(byKind).map(([k, v]) => k + '×' + v).join('、'));
console.log('每页几条：' + Object.entries(byPage).map(([k, v]) => k + '=' + v).join('、'));
const legacy = btns.split('\n').filter((l) => /^[^\t]*\tButton\t/.test(l) && !/RoundButton/.test(l));
console.log('\n还是老样式的 Button：' + (legacy.length ? '\n  ' + legacy.join('\n  ') : '（没有）'));
console.log('\n（页面图在 data\\tmp\\tabs\\，按钮清单在 buttons.txt）');
process.exit(0);
