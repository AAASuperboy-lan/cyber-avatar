// 悬浮球"真的画出来了吗"——用 PrintWindow 让它自己渲染一遍再数像素
// （不能用屏幕截图：TransparencyKey 造出来的是分层窗口，CopyFromScreen/BitBlt 抓不到内容，
//   会得到"全黑"的假象 —— 2026-09-29 我先踩了一次这个坑，这里记下来免得下次又踩。）
// 断言：球那块 72×72 里，主题青色占大头（球体）、绿色状态点在（她在跑）、边缘是圆角（四角非青色）。
// 用法：node tools/test_ball_pixels.mjs
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const CSC = 'C:\\Windows\\Microsoft.NET\\Framework64\\v4.0.30319\\csc.exe';
const TMP = path.join(ROOT, 'data', 'tmp', 'ballpx');
fs.rmSync(TMP, { recursive: true, force: true });
fs.mkdirSync(TMP, { recursive: true });

let pass = 0, fail = 0;
const ok = (c, l, extra = '') => { if (c) { pass++; console.log('  ✅ ' + l); } else { fail++; console.log('  ❌ ' + l + (extra ? '  → ' + extra : '')); } };

const probeCs = path.join(TMP, 'PxProbe.cs');
fs.writeFileSync(probeCs, String.raw`
using System;
using System.Collections.Generic;
using System.Drawing;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;

class PxProbe
{
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern IntPtr FindWindow(string c, string t);
    [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr h, out RECT r);
    [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
    [DllImport("user32.dll")] static extern bool PrintWindow(IntPtr h, IntPtr hdc, uint flags);
    [StructLayout(LayoutKind.Sequential)] struct RECT { public int L, T, R, B; }

    static int Main(string[] a)
    {
        var sb = new StringBuilder();
        // ⚠ 2026-10-14：控制台刚重启（比如刚换完 exe）时，悬浮球窗口还没创建出来 —— 原来一找不到就 FAIL，
        //   于是"刚换完 exe 立刻跑全量测试"会假红。现在等它最多 20 秒。
        IntPtr h = IntPtr.Zero;
        for (int t = 0; t < 40 && h == IntPtr.Zero; t++)
        {
            h = FindWindow(null, "霄 · 悬浮球");
            if (h == IntPtr.Zero) System.Threading.Thread.Sleep(500);
        }
        if (h == IntPtr.Zero) { sb.AppendLine("FAIL 找不到悬浮球窗口（等了 20 秒）"); File.WriteAllText(a[0], sb.ToString(), new UTF8Encoding(false)); return 1; }
        sb.AppendLine("球窗口句柄=" + h + " 可见=" + IsWindowVisible(h));
        RECT r; GetWindowRect(h, out r);
        int w = r.R - r.L, hh = r.B - r.T;
        sb.AppendLine("尺寸=" + w + "x" + hh + " 位置=" + r.L + "," + r.T);
        int teal = 0, green = 0, other = 0, cornerTeal = 0;
        using (var bmp = new Bitmap(w, hh))
        {
            using (var g = Graphics.FromImage(bmp))
            {
                IntPtr hdc = g.GetHdc();
                bool okp = PrintWindow(h, hdc, 2);
                g.ReleaseHdc(hdc);
                sb.AppendLine("PrintWindow=" + okp);
            }
            for (int i = 0; i < w; i++)
                for (int j = 0; j < hh; j++)
                {
                    Color c = bmp.GetPixel(i, j);
                    bool isTeal = Math.Abs(c.R - 0) < 45 && Math.Abs(c.G - 190) < 45 && Math.Abs(c.B - 166) < 45;
                    bool isGreen = Math.Abs(c.R - 46) < 45 && Math.Abs(c.G - 204) < 45 && Math.Abs(c.B - 113) < 45;
                    if (isTeal) teal++;
                    else if (isGreen) green++;
                    else other++;
                    if ((i < 6 || i > w - 7) && (j < 6 || j > hh - 7) && isTeal) cornerTeal++;
                }
            try { bmp.Save(Path.Combine(Path.GetDirectoryName(a[0]), "ball_render.png")); } catch { }
        }
        sb.AppendLine("主题青色(球体)像素=" + teal + "  绿色(状态点)像素=" + green + "  其它像素=" + other + "  四角青色像素=" + cornerTeal);
        sb.AppendLine("总像素=" + (w * hh));
        sb.AppendLine("判据：球体(青色) 应 > 30% ；四角应几乎不是青色（圆形）；状态点要么绿要么红");
        File.WriteAllText(a[0], sb.ToString(), new UTF8Encoding(false));
        return 0;
    }
}
`, 'utf8');

const probeExe = path.join(ROOT, '控制台probe_px.exe');
const report = path.join(TMP, 'report.txt');
execFileSync(CSC, ['/nologo', '/target:exe', '/platform:x64',
  '/r:System.Windows.Forms.dll', '/r:System.Drawing.dll', '/out:' + probeExe, probeCs], { stdio: 'inherit' });
let crashed = '';
try { execFileSync(probeExe, [report], { stdio: 'inherit' }); } catch (e) { crashed = '探针退出码 ' + e.status; }

const rep = fs.existsSync(report) ? fs.readFileSync(report, 'utf8') : '';
console.log('\n===== 渲染报告 =====');
console.log(rep.trim());
const num = (k) => Number((rep.match(new RegExp(k + '=(\\d+)')) || [0, 0])[1]);
const total = num('总像素') || 72 * 72;
const teal = num('主题青色\\(球体\\)像素'), green = num('绿色\\(状态点\\)像素'), corner = num('四角青色像素');

ok(teal / total > 0.3, `球体真的画出来了（青色占 ${(teal / total * 100).toFixed(0)}%，>30%）`);
ok(corner / Math.max(1, teal) < 0.15, `是圆的（四角基本不是球体色，四角青色 ${corner} / 球体 ${teal}）`);
// 2026-10-13：状态点是不是绿的，得看**这颗球当前真的显示着**。控制台展开成全窗口时悬浮球是隐藏的
// （PrintWindow 拿到的可能是旧帧，红绿都说明不了问题），所以不可见就只打印跳过、不当失败。
// 真回归的判据仍然是：球可见 + 绿点不在 → 失败。
const ballVisible = /可见=(\w+)/.test(rep) && /可见=True/.test(rep);
if (!ballVisible) {
  console.log('  ⚠ 悬浮球窗口当前不可见（控制台可能展开成全窗口了）→ 绿点这条跳过不判');
} else {
  ok(green > 20, `右下角状态点在（绿点 ${green} 像素 → 她在跑）`);
}
if (crashed) console.log('  ⚠ ' + crashed);

fs.rmSync(probeExe, { force: true });
fs.rmSync(TMP, { recursive: true, force: true });
console.log(`\n结果：通过 ${pass} / 失败 ${fail}`);
process.exit(fail ? 1 : 0);
