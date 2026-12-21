// 临时诊断：① RichTextBox.Text 的行尾是不是被换过 ② devPromptDirty 为什么挡住刷新
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const CSC = 'C:\\Windows\\Microsoft.NET\\Framework64\\v4.0.30319\\csc.exe';
const SBX = path.join(ROOT, 'data', 'tmp', 'devcat');
const cs = path.join(SBX, 'Diag.cs');
fs.writeFileSync(cs, String.raw`
using System;
using System.Drawing;
using System.Runtime.InteropServices;
using System.IO;
using System.Reflection;
using System.Text;
using System.Threading;
using System.Windows.Forms;
class Diag
{
    [DllImport("user32.dll")] static extern bool PrintWindow(IntPtr hWnd, IntPtr hdcBlt, uint nFlags);
    static object F(object o, string n) { var f = o.GetType().GetField(n, BindingFlags.NonPublic | BindingFlags.Instance | BindingFlags.Public); return f == null ? null : f.GetValue(o); }
    static void SetF(object o, string n, object v) { var f = o.GetType().GetField(n, BindingFlags.NonPublic | BindingFlags.Instance | BindingFlags.Public); if (f != null) f.SetValue(o, v); }
    static object Call(object o, string n, params object[] a) { var m = o.GetType().GetMethod(n, BindingFlags.NonPublic | BindingFlags.Instance | BindingFlags.Public); return m == null ? null : m.Invoke(o, a); }
    static void Pump(int ms) { var e = DateTime.Now.AddMilliseconds(ms); while (DateTime.Now < e) { Application.DoEvents(); Thread.Sleep(20); } }
    static string Codes(string s) { var sb = new StringBuilder(); foreach (char c in s) { if (c == '\r') sb.Append("[CR]"); else if (c == '\n') sb.Append("[LF]"); else sb.Append(c); } return sb.ToString(); }
    [STAThread]
    static void Main(string[] a)
    {
        string outFile = a[0];
        try { Run(outFile); }
        catch (Exception ex)
        {
            try { File.AppendAllText(outFile, "EXCEPTION " + ex.GetType().FullName + "\r\n" + ex.Message + "\r\n" + ex.StackTrace + "\r\n", new UTF8Encoding(false)); } catch { }
        }
    }
    static void Write(string outFile, string s) { try { File.AppendAllText(outFile, s + "\r\n", new UTF8Encoding(false)); } catch { } }
    static void Run(string outFile)
    {
        Application.EnableVisualStyles();
        Application.SetCompatibleTextRenderingDefault(false);
        var sb = new StringBuilder();
        Write(outFile, "开始");
        var rt = new RichTextBox();
        rt.Text = "第一行\r\n第二行";
        Write(outFile, "① 赋 '第一行\\r\\n第二行' 后 .Text = " + Codes(rt.Text));
        Write(outFile, "   .Text == 原串 ? " + (rt.Text == "第一行\r\n第二行"));
        Write(outFile, "   .Lines[0] = " + Codes(rt.Lines[0]));
        // DrawToBitmap 到底能不能把 RichTextBox 的字画出来？（截图上提示词框是空的，得确认是不是截图工具的锅）
        rt.SetBounds(0, 0, 300, 80);
        rt.Text = "ABC测试 12345";
        var host = new Form();
        host.ClientSize = new Size(320, 100);
        host.Controls.Add(rt);
        host.StartPosition = FormStartPosition.Manual;
        host.Location = new Point(-4000, -4000);
        host.Show();
        Pump(400);
        var bmp = new Bitmap(320, 100);
        host.DrawToBitmap(bmp, new Rectangle(0, 0, 320, 100));
        int dark = 0;
        for (int y = 0; y < 100; y++) for (int x = 0; x < 320; x++) { Color c = bmp.GetPixel(x, y); if (c.R < 160 && c.G < 160 && c.B < 160) dark++; }
        bmp.Save(Path.Combine(Path.GetDirectoryName(outFile), "rtf_drawtobitmap.png"), System.Drawing.Imaging.ImageFormat.Png);
        Write(outFile, "①-b DrawToBitmap 里 RichTextBox 的深色像素数 = " + dark + "（0 = 截图工具画不出 RichTextBox 的字，不代表框里没字）");
        bmp.Dispose();
        host.Hide();

        string root = AppDomain.CurrentDomain.BaseDirectory.TrimEnd('\\');
        var asm = Assembly.Load(File.ReadAllBytes(Path.Combine(root, "控制台.exe")));
        var t = asm.GetType("CyberConsole");
        Write(outFile, "② 程序集装好");
        var form = (Form)t.GetConstructor(new Type[] { typeof(bool), typeof(bool) }).Invoke(new object[] { false, false });
        SetF(form, "avatarAutoRun", false);
        form.StartPosition = FormStartPosition.Manual;
        form.Location = new Point(-4000, -4000);
        form.Show();
        Pump(500);
        Call(form, "ShowDevTab", new object[] { true });
        Pump(500);
        sb = new StringBuilder();
        sb.AppendLine("③ 页签起来后 devPromptDirty=" + F(form, "devPromptDirty") + "  devCatSel=[" + F(form, "devCatSel") + "]");
        string rend = Convert.ToString(F(form, "devPromptRendered"));
        sb.AppendLine("   rendered 尾 30 字=" + Codes(rend.Length <= 30 ? rend : rend.Substring(rend.Length - 30)));
        string box = Convert.ToString(Call(form, "DevPromptText"));
        sb.AppendLine("   box 尾 30 字=" + Codes(box.Length <= 30 ? box : box.Substring(box.Length - 30)));
        sb.AppendLine("   box == rendered ? " + (box == rend));
        Call(form, "DevPickCategoryForTest", new object[] { "人格·档案" });
        Pump(400);
        string box2 = Convert.ToString(Call(form, "DevPromptText"));
        sb.AppendLine("④ 点完「人格·档案」：devPromptDirty=" + F(form, "devPromptDirty") + "  devCatSel=[" + F(form, "devCatSel") + "]  devChanSel=[" + F(form, "devChanSel") + "]");
        sb.AppendLine("   box 前 40：" + Codes(box2.Substring(0, Math.Min(40, box2.Length))));
        sb.AppendLine("   rendered == box ? " + (Convert.ToString(F(form, "devPromptRendered")) == box2));
        // 🖼 提示词那个框自己画一遍，看它到底有没有字（截图上它是空的，必须排除"框里真空了"）
        var rtb = F(form, "rtDevPrompt") as RichTextBox;
        if (rtb != null)
        {
            var tabsC = F(form, "tabs") as TabControl;
            sb.AppendLine("⑤ rtDevPrompt: Text.Length=" + rtb.Text.Length + "  Lines=" + rtb.Lines.Length + "  Visible=" + rtb.Visible
                + "  Bounds=" + rtb.Bounds + "  父页签选中=" + (tabsC != null && tabsC.SelectedTab != null && tabsC.SelectedTab.Text == "开发者"));
            var shot = Path.Combine(Path.GetDirectoryName(outFile), "rtdevprompt.png");
            var b3 = new Bitmap(Math.Max(1, rtb.Width), Math.Max(1, rtb.Height));
            rtb.DrawToBitmap(b3, new Rectangle(0, 0, rtb.Width, rtb.Height));
            int dark3 = 0;
            for (int y = 0; y < b3.Height; y++) for (int x = 0; x < b3.Width; x++) { Color c = b3.GetPixel(x, y); if (c.R < 150 && c.G < 150 && c.B < 150) dark3++; }
            b3.Save(shot, System.Drawing.Imaging.ImageFormat.Png);
            b3.Dispose();
            sb.AppendLine("   它自己的截图深色像素数=" + dark3 + "（>0 = 框里真的有字画得出来）→ " + shot);

            // ⑥ 用真正的"抓窗口"（PrintWindow，跟截屏一个路子）再看一遍：DrawToBitmap 画不出嵌套 RichTextBox 的字是已知的，
            //    所以必须用 PrintWindow 确认屏幕上那个框里到底有没有字。
            form.Refresh();
            Pump(500);
            var full = new Bitmap(form.Width, form.Height);
            using (var g = Graphics.FromImage(full))
            {
                IntPtr hdc = g.GetHdc();
                bool pw = PrintWindow(form.Handle, hdc, 2);      // PW_RENDERFULLCONTENT
                g.ReleaseHdc(hdc);
                sb.AppendLine("⑥ PrintWindow 成功=" + pw);
            }
            string fullFile = Path.Combine(Path.GetDirectoryName(outFile), "窗口_printwindow.png");
            full.Save(fullFile, System.Drawing.Imaging.ImageFormat.Png);
            Rectangle crect = rtb.RectangleToScreen(rtb.ClientRectangle);
            crect = form.RectangleToClient(crect);
            int darkF = 0, inRect = 0;
            for (int y = Math.Max(0, crect.Y); y < Math.Min(full.Height, crect.Bottom); y++)
                for (int x = Math.Max(0, crect.X); x < Math.Min(full.Width, crect.Right); x++)
                { inRect++; Color c = full.GetPixel(x, y); if (c.R < 150 && c.G < 150 && c.B < 150) darkF++; }
            sb.AppendLine("   提示词框那块区域（" + crect + "）里的深色像素 = " + darkF + " / " + inRect + " → " + fullFile);
            full.Dispose();
        }
        Write(outFile, sb.ToString());
        form.Hide();
        Environment.Exit(0);
    }
}
`, 'utf8');
const exe = path.join(SBX, 'diag.exe');
execFileSync(CSC, ['/nologo', '/target:exe', '/platform:x64', '/codepage:65001', '/r:System.Windows.Forms.dll', '/r:System.Drawing.dll', '/out:' + exe, cs], { stdio: 'inherit' });
const out = path.join(SBX, 'diag.txt');
fs.rmSync(out, { force: true });
try { execFileSync(exe, [out], { stdio: 'inherit', timeout: 60000 }); } catch (e) { console.log('探针退出码 ' + e.status); }
console.log(fs.existsSync(out) ? fs.readFileSync(out, 'utf8') : '(没有输出)');
