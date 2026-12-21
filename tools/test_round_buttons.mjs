// 🎨 控制台按钮外观自测：圆角 + "鼠标悬停才显示"（爸爸 2026-10-14）
//   「能不能把控制台的按键设计的更舒服一点，就像 dsh 的按键，鼠标停留才显示，而且有圆角」
//
// 做法：反射进真 exe → 造几个 Skin.RoundButton → 直接把它的内部 hover 状态设成 true/false →
//      DrawToBitmap 出 PNG → 数像素做断言（圆角=四角是背景色；平时=几乎没有强调色；悬停=出现强调色；主按钮=平时就有）。
// 同时把三张 PNG 留在 data/tmp 里，肉眼也能看。
// 用法：node tools/test_round_buttons.mjs
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const CSC = 'C:\\Windows\\Microsoft.NET\\Framework64\\v4.0.30319\\csc.exe';
const TMP = path.join(ROOT, 'data', 'tmp', 'roundbtn');
fs.rmSync(TMP, { recursive: true, force: true });
fs.mkdirSync(TMP, { recursive: true });

let pass = 0, fail = 0;
const ok = (c, l, extra = '') => { if (c) { pass++; console.log('  ✅ ' + l); } else { fail++; console.log('  ❌ ' + l + (extra ? '  → ' + extra : '')); } };

const probeCs = path.join(TMP, 'BtnProbe.cs');
fs.writeFileSync(probeCs, String.raw`
using System;
using System.Drawing;
using System.Drawing.Imaging;
using System.IO;
using System.Reflection;
using System.Text;
using System.Windows.Forms;

class BtnProbe
{
    static FieldInfo HF;
    static Button Make(object skinType, string text, bool primary, bool hover, bool down, int w, int h)
    {
        var t = ((Type)skinType).GetNestedType("RoundButton");
        var b = (Button)Activator.CreateInstance(t);
        b.Text = text;
        b.Font = new Font("Microsoft YaHei UI", 9.5f);
        b.Size = new Size(w, h);
        if (primary) t.GetField("Primary").SetValue(b, true);
        if (HF == null) HF = t.GetField("hover", BindingFlags.NonPublic | BindingFlags.Instance);
        HF.SetValue(b, hover);
        if (down) t.GetField("down", BindingFlags.NonPublic | BindingFlags.Instance).SetValue(b, true);
        return b;
    }
    [STAThread]
    static int Main(string[] a)
    {
        string root = AppDomain.CurrentDomain.BaseDirectory.TrimEnd('\\');
        string outDir = a[0];
        Application.EnableVisualStyles();
        Application.SetCompatibleTextRenderingDefault(false);
        var asm = Assembly.Load(File.ReadAllBytes(Path.Combine(root, "控制台.exe")));
        var skin = asm.GetType("Skin");
        // 主题：直接调 Skin.Init（读 config.json 里的 panel.theme），拿不到就用默认"暗色科技"
        try { skin.GetMethod("Init").Invoke(null, new object[] { root }); } catch { }
        MethodInfo apply = skin.GetMethod("Apply", BindingFlags.Public | BindingFlags.Static);

        var host = new Form();
        host.BackColor = (Color)skin.GetProperty("BgColor").GetValue(null);
        // 参数是 Control，不是 Form —— 用一个 Panel 承载，背景色跟页面一致
        var panel = new Panel();
        panel.Size = new Size(340, 200);
        panel.BackColor = host.BackColor;
        host.Controls.Add(panel);

        var normal = Make(skin, "打开数据文件夹", false, false, false, 150, 34);
        var hovered = Make(skin, "打开数据文件夹", false, true, false, 150, 34);
        var pressed = Make(skin, "打开数据文件夹", false, true, true, 150, 34);
        var primary = Make(skin, "🟢 接管（开始说话）", true, false, false, 150, 34);
        var btns = new Button[] { normal, hovered, pressed, primary };
        int y = 10;
        foreach (var b in btns) { b.Location = new Point(10, y); panel.Controls.Add(b); y += 44; }
        panel.PerformLayout();

        var names = new string[] { "normal", "hover", "pressed", "primary" };
        for (int i = 0; i < btns.Length; i++)
        {
            var bmp = new Bitmap(btns[i].Width, btns[i].Height);
            btns[i].DrawToBitmap(bmp, new Rectangle(0, 0, bmp.Width, bmp.Height));
            bmp.Save(Path.Combine(outDir, names[i] + ".png"), ImageFormat.Png);
        }

        // ---- 勾选框（RoundCheck）：圆角 + 勾上时是强调色实底 ----
        var ct = skin.GetNestedType("RoundCheck");
        var chkOff = (CheckBox)Activator.CreateInstance(ct);
        chkOff.Text = "窗口置顶"; chkOff.Font = new Font("Microsoft YaHei UI", 9.5f); chkOff.Size = new Size(150, 26);
        var chkOn = (CheckBox)Activator.CreateInstance(ct);
        chkOn.Text = "窗口置顶"; chkOn.Font = new Font("Microsoft YaHei UI", 9.5f); chkOn.Size = new Size(150, 26);
        chkOn.Checked = true;
        panel.Controls.Add(chkOff); panel.Controls.Add(chkOn);
        chkOff.Location = new Point(10, 190); chkOn.Location = new Point(10, 220);
        chkOff.DrawToBitmap(new Bitmap(1, 1), new Rectangle(0, 0, 1, 1));   // 触发一次绘制/句柄
        var bOff = new Bitmap(chkOff.Width, chkOff.Height);
        var bOn = new Bitmap(chkOn.Width, chkOn.Height);
        chkOff.DrawToBitmap(bOff, new Rectangle(0, 0, bOff.Width, bOff.Height));
        chkOn.DrawToBitmap(bOn, new Rectangle(0, 0, bOn.Width, bOn.Height));
        bOff.Save(Path.Combine(outDir, "check_off.png"), ImageFormat.Png);
        bOn.Save(Path.Combine(outDir, "check_on.png"), ImageFormat.Png);

        // ---- 数像素 ----
        var sb = new StringBuilder();
        Color bg = panel.BackColor;
        Color accent = (Color)skin.GetProperty("AccentColor").GetValue(null);
        Func<Bitmap, int, int, bool> nearBg = (bm, x, yy) => {
            Color c = bm.GetPixel(x, yy);
            return Math.Abs(c.R - bg.R) < 12 && Math.Abs(c.G - bg.G) < 12 && Math.Abs(c.B - bg.B) < 12;
        };
        Func<Bitmap, int> accentPixels = (bm) => {
            int n = 0;
            for (int x = 0; x < bm.Width; x++) for (int yy = 0; yy < bm.Height; yy++) {
                Color c = bm.GetPixel(x, yy);
                if (Math.Abs(c.R - accent.R) < 60 && Math.Abs(c.G - accent.G) < 60 && Math.Abs(c.B - accent.B) < 60) n++;
            }
            return n;
        };
        Func<Bitmap, int> inkPixels = (bm) => {   // 既不是背景也不是强调色 = 文字/描边
            int n = 0;
            for (int x = 0; x < bm.Width; x++) for (int yy = 0; yy < bm.Height; yy++)
                if (!nearBg(bm, x, yy)) n++;
            return n;
        };
        // "内部铺满了没有"：抠掉最外 3px 圈，数里面有多少不是背景色的像素
        //   （平时只该有文字那点像素；悬停应该整片都是浅底 → 数量级差别）
        Func<Bitmap, int> interiorInk = (bm) => {
            int n = 0;
            for (int x = 3; x < bm.Width - 3; x++) for (int yy = 3; yy < bm.Height - 3; yy++)
                if (!nearBg(bm, x, yy)) n++;
            return n;
        };
        // "底色有多浓"：内部每个像素跟背景的色差之和（同样铺满时，透明底深浅不同 → 这个数不一样）
        Func<Bitmap, long> interiorStrength = (bm) => {
            long s = 0;
            for (int x = 3; x < bm.Width - 3; x++) for (int yy = 3; yy < bm.Height - 3; yy++) {
                Color c = bm.GetPixel(x, yy);
                s += Math.Abs(c.R - bg.R) + Math.Abs(c.G - bg.G) + Math.Abs(c.B - bg.B);
            }
            return s;
        };

        using (var bn = new Bitmap(Path.Combine(outDir, "normal.png")))
        using (var bh = new Bitmap(Path.Combine(outDir, "hover.png")))
        using (var bp = new Bitmap(Path.Combine(outDir, "pressed.png")))
        using (var bm = new Bitmap(Path.Combine(outDir, "primary.png")))
        {
            int w = bn.Width, h = bn.Height;
            sb.AppendLine("尺寸=" + w + "x" + h + "  背景=" + bg.R + "," + bg.G + "," + bg.B + "  强调色=" + accent.R + "," + accent.G + "," + accent.B);
            // 圆角：四角应当是背景色（切掉的角）
            bool corners = nearBg(bn, 0, 0) && nearBg(bn, w - 1, 0) && nearBg(bn, 0, h - 1) && nearBg(bn, w - 1, h - 1);
            sb.AppendLine("四角是背景色(圆角)=" + corners);
            // 边中点应当是按钮（圆角矩形是完整的直边）
            bool edges = !nearBg(bn, w / 2, 0) || !nearBg(bn, 0, h / 2);
            sb.AppendLine("边中点不是背景(说明画了东西)=" + edges);
            int aN = accentPixels(bn), aH = accentPixels(bh), aP = accentPixels(bp), aM = accentPixels(bm);
            sb.AppendLine("强调色像素：平时=" + aN + "  悬停=" + aH + "  按下=" + aP + "  主按钮=" + aM);
            sb.AppendLine("非背景像素：平时=" + inkPixels(bn) + "  悬停=" + inkPixels(bh));
            sb.AppendLine("内部铺色像素(抠掉外圈3px)：平时=" + interiorInk(bn) + "  悬停=" + interiorInk(bh) + "  按下=" + interiorInk(bp) + "  主按钮=" + interiorInk(bm));
            sb.AppendLine("内部底色浓度：平时=" + interiorStrength(bn) + "  悬停=" + interiorStrength(bh) + "  按下=" + interiorStrength(bp) + "  主按钮=" + interiorStrength(bm));
            // 勾选框：未勾=细描边(强调色很少)；勾上=实底(强调色多)；四角是背景色(圆角)
            int cOff = accentPixels(bOff), cOn = accentPixels(bOn);
            bool chkRound = nearBg(bOff, 1, 1) && nearBg(bOff, 1, bOff.Height - 2);
            sb.AppendLine("勾选框：未勾强调色=" + cOff + "  勾上强调色=" + cOn + "  角是背景(圆角)=" + chkRound);
            sb.AppendLine("判据：平时强调色应该≈0（悬停才显示）；悬停/按下/主按钮应该有明显的强调色");
            File.WriteAllText(Path.Combine(outDir, "report.txt"), sb.ToString(), new UTF8Encoding(false));
        }
        return 0;
    }
}
`, 'utf8');

const probeExe = path.join(ROOT, 'btnprobe.exe');
execFileSync(CSC, ['/nologo', '/target:exe', '/platform:x64', '/r:System.Windows.Forms.dll', '/r:System.Drawing.dll',
  '/out:' + probeExe, probeCs], { stdio: 'inherit' });
let code = 0;
try { execFileSync(probeExe, [TMP], { stdio: 'inherit' }); } catch (e) { code = e.status || 1; console.log('（探针退出码 ' + code + '）'); }

const rep = fs.existsSync(path.join(TMP, 'report.txt')) ? fs.readFileSync(path.join(TMP, 'report.txt'), 'utf8') : '';
console.log('\n===== 探针报告 =====');
console.log(rep.trim());

const num = (re) => { const m = rep.match(re); return m ? Number(m[1]) : -1; };
const sPressedOrder = (a, b, c) => a >= 0 && b > a && c > b;
const w = num(/尺寸=(\d+)x/);
ok(w > 0, '① 探针画出了按钮');
ok(/四角是背景色\(圆角\)=True/.test(rep), '② ★ 四角是背景色 → 真的切了圆角（不是方角）');
const aN = num(/强调色像素：平时=(\d+)/);
const aH = num(/悬停=(\d+)\s+按下/);
const aP = num(/按下=(\d+)\s+主按钮/);
const aM = num(/主按钮=(\d+)/);
const iN = num(/内部铺色像素\(抠掉外圈3px\)：平时=(\d+)/);
const iHover = num(/内部铺色像素\(抠掉外圈3px\)：平时=\d+\s+悬停=(\d+)/);
// ⚠ 必须一条正则把四个数一起抓：报告里"强调色像素"那行也含"悬停=N 按下=N"，分开抓会抓错行
const mMix = rep.match(/内部底色浓度：平时=(\d+)\s+悬停=(\d+)\s+按下=(\d+)\s+主按钮=(\d+)/);
const [sNorm, sHover, sPress, sPrim] = mMix ? mMix.slice(1).map(Number) : [-1, -1, -1, -1];
// 阈值按"面积 3%"算：ClearType 抗锯齿会在汉字/emoji 边缘带出几十个偏色的像素（实测 58/5100 ≈ 1%），
// 那仍然算"平时几乎不显形"。硬写 40 会因为字体/主题微调就假红。
ok(aN >= 0 && aN <= Math.round(w * 34 * 0.03) + 20, `③ ★ 平时几乎没有强调色（${aN} 像素 / 共 ${w * 34}）→ "悬停才显示"`, '平时强调色 ' + aN);
ok(iHover > iN * 3 && iHover > 1500, `④ ★ 悬停时整块浮出圆角浅底（内部有色像素 ${iN} → ${iHover}）`);
ok(sPressedOrder(sNorm, sHover, sPress), `⑤ 越往下越实：平时 ${sNorm} < 悬停 ${sHover} < 按下 ${sPress}`, `${sNorm}/${sHover}/${sPress}`);
ok(sPrim > sHover, `⑥ 主按钮平时就比悬停更实（${sPrim} > ${sHover}）`);
const inkN = num(/非背景像素：平时=(\d+)/);
ok(inkN > 40, `⑦ 平时文字仍然看得见（非背景像素 ${inkN}）`);
const cOff = num(/勾选框：未勾强调色=(\d+)/);
const cOn = num(/勾上强调色=(\d+)/);
ok(/角是背景\(圆角\)=True/.test(rep), '⑧ ★ 勾选框也是圆角（角上是背景色）');
ok(cOn > cOff * 2 && cOn > 60, `⑨ ★ 勾上时是强调色实底（未勾 ${cOff} → 勾上 ${cOn} 像素）`);

fs.rmSync(probeExe, { force: true });
console.log(`\n结果：通过 ${pass} / 失败 ${fail}　（按钮样图留在 data\\tmp\\roundbtn\\）`);
process.exit(fail ? 1 : 0);
