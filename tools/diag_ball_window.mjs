// 一次性排查：悬浮球窗口现在到底在不在、在哪个坐标、那块屏幕画的是什么
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const CSC = 'C:\\Windows\\Microsoft.NET\\Framework64\\v4.0.30319\\csc.exe';
const TMP = path.join(ROOT, 'data', 'tmp', 'ballprobe1');
fs.rmSync(TMP, { recursive: true, force: true });
fs.mkdirSync(TMP, { recursive: true });
const cs = path.join(TMP, 'P.cs');
fs.writeFileSync(cs, String.raw`
using System;
using System.Drawing;
using System.Drawing.Imaging;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;

class P
{
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern IntPtr FindWindow(string cls, string title);
    [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
    [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr h, out RECT r);
    [DllImport("user32.dll")] static extern int GetWindowTextW(IntPtr h, StringBuilder s, int n);
    [StructLayout(LayoutKind.Sequential)] struct RECT { public int L, T, R, B; }

    static int Main(string[] a)
    {
        var sb = new StringBuilder();
        string[] titles = { "霄 · 悬浮球", "控制台" };
        foreach (string t in titles)
        {
            IntPtr h = FindWindow(null, t);
            sb.AppendLine("窗口「" + t + "」句柄=" + h);
            if (h == IntPtr.Zero) continue;
            sb.AppendLine("  可见=" + IsWindowVisible(h));
            RECT r; GetWindowRect(h, out r);
            sb.AppendLine("  位置=" + r.L + "," + r.T + " 尺寸=" + (r.R - r.L) + "x" + (r.B - r.T));
            int w = r.R - r.L, hh = r.B - r.T;
            if (w > 200 || hh > 200 || w <= 0) continue;
            using (var bmp = new Bitmap(w, hh))
            {
                using (var g = Graphics.FromImage(bmp)) g.CopyFromScreen(r.L, r.T, 0, 0, new Size(w, hh));
                var set = new System.Collections.Generic.HashSet<int>();
                for (int i = 0; i < w; i++) for (int j = 0; j < hh; j++) set.Add(bmp.GetPixel(i, j).ToArgb());
                Color c = bmp.GetPixel(w / 2, hh / 2), k = bmp.GetPixel(2, 2);
                sb.AppendLine("  中心像素=" + c.R + "," + c.G + "," + c.B + "  左上=" + k.R + "," + k.G + "," + k.B + "  不同颜色=" + set.Count);
                try { bmp.Save(Path.Combine(Path.GetDirectoryName(a[0]), "crop.png"), ImageFormat.Png); sb.AppendLine("  裁剪图已存"); } catch { }
            }
        }
        File.WriteAllText(a[0], sb.ToString(), new UTF8Encoding(false));
        return 0;
    }
}
`, 'utf8');
const exe = path.join(ROOT, 'probe_ball1.exe');
const rep = path.join(TMP, 'r.txt');
execFileSync(CSC, ['/nologo', '/target:exe', '/platform:x64', '/r:System.Windows.Forms.dll', '/r:System.Drawing.dll', '/out:' + exe, cs], { stdio: 'inherit' });
execFileSync(exe, [rep], { stdio: 'inherit' });
console.log(fs.readFileSync(rep, 'utf8'));
fs.rmSync(exe, { force: true });
