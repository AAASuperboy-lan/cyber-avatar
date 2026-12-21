// 🖼 给现役 控制台.exe 的「开发者」页截图（只读：不写 state.json、不碰提示词数据）
// 顺便查一件事：开发者模式开着时，控制台启动会不会自动带着那个页签起来。
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const CSC = 'C:\\Windows\\Microsoft.NET\\Framework64\\v4.0.30319\\csc.exe';
const TMP = path.join(ROOT, 'data', 'tmp', 'devshot');
fs.rmSync(TMP, { recursive: true, force: true });
fs.mkdirSync(TMP, { recursive: true });
const cs = path.join(TMP, 'DevShot.cs');
fs.writeFileSync(cs, String.raw`
using System;
using System.Drawing;
using System.Drawing.Imaging;
using System.IO;
using System.Reflection;
using System.Text;
using System.Threading;
using System.Windows.Forms;
class DevShot
{
    static object F(object o, string n) { var f = o.GetType().GetField(n, BindingFlags.NonPublic | BindingFlags.Instance | BindingFlags.Public); return f == null ? null : f.GetValue(o); }
    static void SetF(object o, string n, object v) { var f = o.GetType().GetField(n, BindingFlags.NonPublic | BindingFlags.Instance | BindingFlags.Public); if (f != null) f.SetValue(o, v); }
    static object Call(object o, string n, params object[] a) { var m = o.GetType().GetMethod(n, BindingFlags.NonPublic | BindingFlags.Instance | BindingFlags.Public); return m == null ? null : m.Invoke(o, a); }
    static void Pump(int ms) { var e = DateTime.Now.AddMilliseconds(ms); while (DateTime.Now < e) { Application.DoEvents(); Thread.Sleep(20); } }
    [System.Runtime.InteropServices.DllImport("user32.dll")] static extern bool PrintWindow(IntPtr hWnd, IntPtr hdcBlt, uint nFlags);
    /// ⚠ 截图必须用 PrintWindow（跟"抓窗口"一个路子）：
    ///   DrawToBitmap 画不出嵌在页签里的 RichTextBox 的字 —— 2026-10-15 实测，差点误判成"提示词框是空的"。
    static void Shot(Control c, string file)
    {
        try
        {
            Form f = c as Form;
            if (f == null) f = c.FindForm();
            var bmp = new Bitmap(f.Width, f.Height);
            using (var g = Graphics.FromImage(bmp))
            {
                IntPtr hdc = g.GetHdc();
                PrintWindow(f.Handle, hdc, 2);
                g.ReleaseHdc(hdc);
            }
            bmp.Save(file, ImageFormat.Png);
            bmp.Dispose();
        }
        catch (Exception e) { File.AppendAllText(file + ".err", e.Message); }
    }
    [STAThread]
    static void Main(string[] a)
    {
        string outDir = a[0];
        string root = AppDomain.CurrentDomain.BaseDirectory.TrimEnd('\\');
        Application.EnableVisualStyles();
        Application.SetCompatibleTextRenderingDefault(false);
        var asm = Assembly.Load(File.ReadAllBytes(Path.Combine(root, "控制台.exe")));
        var t = asm.GetType("CyberConsole");
        var form = (Form)t.GetConstructor(new Type[] { typeof(bool), typeof(bool) }).Invoke(new object[] { false, false });
        SetF(form, "avatarAutoRun", false);                  // 绝不拉起剑灵
        form.StartPosition = FormStartPosition.Manual;
        form.Location = new Point(-4000, -4000);
        form.ClientSize = new Size(1180, 740);
        form.Show();
        Pump(900);
        var tabs = (TabControl)F(form, "tabs");
        var sb = new StringBuilder();
        bool has = false;
        foreach (TabPage p in tabs.TabPages) { if (p.Text == "开发者") has = true; }
        sb.AppendLine("① 启动后就有「开发者」页签吗？" + has + "（页签：" + TabNames(tabs) + "）");
        sb.AppendLine("   dev 开关文件说 enabled=true 吗？" + Convert.ToString(Call(form, "DevStateTextForTest")));
        // 手动开一下（跟爸爸在输入框打「开发者模式」之后页签的样子一模一样，只是不写开关文件）
        Call(form, "ShowDevTab", new object[] { true });
        Pump(800);
        foreach (TabPage p in tabs.TabPages) if (p.Text == "开发者") { tabs.SelectedTab = p; }
        Pump(600);
        sb.AppendLine("② ShowDevTab(true) 之后页签：" + TabNames(tabs));
        foreach (TabPage p in tabs.TabPages)
        {
            if (p.Text != "开发者") continue;
            var sub = (TabControl)F(form, "devSub");
            for (int s = 0; s < sub.TabPages.Count; s++)
            {
                sub.SelectedIndex = s;
                Pump(700);
                string nm = "开发者__" + sub.TabPages[s].Text.Replace(" ", "_").Replace("/", "-");
                Shot(p, Path.Combine(outDir, nm + ".png"));
                sb.AppendLine("   截图 " + nm + ".png　按钮：" + BtnTexts(p));
            }
        }
        // 逐类点一遍并截图（点的是页面上真实那几个按钮）
        var sub2 = (TabControl)F(form, "devSub");
        sub2.SelectedIndex = 0;
        string[] cats = new string[] { "群聊", "人格·档案", "其它", "全部" };
        for (int i = 0; i < cats.Length; i++)
        {
            Call(form, "DevPickCategoryForTest", new object[] { cats[i] });
            Pump(700);
            Shot(form, Path.Combine(outDir, "筛选_" + cats[i] + ".png"));
            sb.AppendLine("   截图 筛选_" + cats[i] + ".png　状态行：" + LabelTxt(form, "lblDevStat"));
        }
        sb.AppendLine("③ 最终分类按钮：" + Convert.ToString(Call(form, "DevCatButtonsForTest")));
        File.WriteAllText(Path.Combine(outDir, "shot.txt"), sb.ToString(), new UTF8Encoding(false));
        form.Hide();
        Environment.Exit(0);
    }
    static string TabNames(TabControl tabs) { var l = new System.Collections.Generic.List<string>(); foreach (TabPage p in tabs.TabPages) l.Add(p.Text); return string.Join("/", l.ToArray()); }
    static string LabelTxt(object o, string n) { var c = F(o, n) as Label; return c == null ? "" : c.Text; }
    static string BtnTexts(Control c)
    {
        var l = new System.Collections.Generic.List<string>();
        Walk(c, l);
        return string.Join(" | ", l.ToArray());
    }
    static void Walk(Control c, System.Collections.Generic.List<string> l)
    {
        foreach (Control k in c.Controls)
        {
            var b = k as Button;
            if (b != null) l.Add(b.Text);
            if (k.HasChildren) Walk(k, l);
        }
    }
}
`, 'utf8');
const exe = path.join(ROOT, 'devshot.exe');
execFileSync(CSC, ['/nologo', '/target:exe', '/platform:x64', '/codepage:65001', '/r:System.Windows.Forms.dll', '/r:System.Drawing.dll', '/out:' + exe, cs], { stdio: 'inherit' });
let code = 0;
try { execFileSync(exe, [TMP], { stdio: 'inherit', timeout: 120000 }); } catch (e) { code = e.status; console.log('探针退出码 ' + code); }
fs.rmSync(exe, { force: true });
console.log(fs.existsSync(path.join(TMP, 'shot.txt')) ? fs.readFileSync(path.join(TMP, 'shot.txt'), 'utf8') : '(没有输出)');
console.log('图片在 ' + path.relative(ROOT, TMP));
