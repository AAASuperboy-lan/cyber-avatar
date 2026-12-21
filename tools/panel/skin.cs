// 控制台主题皮肤：不改任何功能，只负责"换肤"
// 主题来源：config.json 的 panel.theme（可用 QQ 高级指令改：@分身 高级指令：panel.theme=暗色科技）
// 兼容 C# 5（.NET Framework 4.0 的 csc）：不用表达式体成员、不用字符串插值
using System;
using System.Collections.Generic;
using System.Drawing;
using System.IO;
using System.Text;
using System.Web.Script.Serialization;
using System.Windows.Forms;

static class Skin
{
    class Th
    {
        public string Name;
        public Color Bg, Card, Text, Sub, Accent, Line;
        public float Plus;              // 字号增量
        public string UiFont, MonoFont;
    }

    static readonly List<Th> Themes = new List<Th>
    {
        new Th{ Name="暗色科技", Bg=Color.FromArgb(24,26,32),  Card=Color.FromArgb(34,37,46),  Text=Color.FromArgb(232,236,244), Sub=Color.FromArgb(152,160,174), Accent=Color.FromArgb(0,190,166), Line=Color.FromArgb(52,57,70),  Plus=1.0f, UiFont="Microsoft YaHei UI", MonoFont="Consolas" },
        new Th{ Name="清爽浅色", Bg=Color.FromArgb(246,248,251), Card=Color.White,              Text=Color.FromArgb(28,32,40),    Sub=Color.FromArgb(112,120,132), Accent=Color.FromArgb(0,120,215), Line=Color.FromArgb(222,226,233), Plus=0.5f, UiFont="Microsoft YaHei UI", MonoFont="Consolas" },
        new Th{ Name="赛博霓虹", Bg=Color.FromArgb(18,10,28),   Card=Color.FromArgb(33,19,49),  Text=Color.FromArgb(240,232,255), Sub=Color.FromArgb(172,152,202), Accent=Color.FromArgb(255,64,176), Line=Color.FromArgb(72,36,106), Plus=1.0f, UiFont="Microsoft YaHei UI", MonoFont="Consolas" },
        new Th{ Name="极简黑白", Bg=Color.FromArgb(250,250,250), Card=Color.White,              Text=Color.Black,                 Sub=Color.FromArgb(120,120,120), Accent=Color.Black, Line=Color.FromArgb(224,224,224), Plus=0.5f, UiFont="Microsoft YaHei UI", MonoFont="Consolas" },
        // ---- 2026-10-02 新增三套（爸爸："能改一下控制台的外观吗？"）----
        // ① 剑气青白：白底 + 冷青点缀，清清爽爽，跟"霄"这个身份最搭，白天看着最不累
        new Th{ Name="剑气青白", Bg=Color.FromArgb(243,248,250), Card=Color.FromArgb(255,255,255), Text=Color.FromArgb(22,38,46),   Sub=Color.FromArgb(106,126,138), Accent=Color.FromArgb(0,142,160), Line=Color.FromArgb(212,228,234), Plus=0.5f, UiFont="Microsoft YaHei UI", MonoFont="Consolas" },
        // ② 墨玉：墨绿黑底 + 玉青点缀，比"暗色科技"更沉、更安静，晚上用不刺眼
        new Th{ Name="墨玉",     Bg=Color.FromArgb(18,26,24),   Card=Color.FromArgb(28,40,36),   Text=Color.FromArgb(228,240,234), Sub=Color.FromArgb(138,160,150), Accent=Color.FromArgb(92,214,164), Line=Color.FromArgb(46,64,58),  Plus=1.0f, UiFont="Microsoft YaHei UI", MonoFont="Consolas" },
        // ③ 暖纸：米黄纸感 + 琥珀点缀，像一本摊开的册子（喜欢暖色/纸感的人用）
        new Th{ Name="暖纸",     Bg=Color.FromArgb(247,241,227), Card=Color.FromArgb(255,252,244), Text=Color.FromArgb(58,46,34),   Sub=Color.FromArgb(140,124,102), Accent=Color.FromArgb(196,124,46), Line=Color.FromArgb(230,218,196), Plus=0.5f, UiFont="Microsoft YaHei UI", MonoFont="Consolas" },
    };

    static string current = "暗色科技";

    // ---- 2026-10-05 修：「换肤会累积字号」----
    // 老写法：c.Font = new Font(t.UiFont, c.Font.Size + t.Plus) —— 拿**当前**字号当基准，
    // 于是每换一次主题，全窗体每个控件的字号就永久 +Plus 一次：
    //   起点 9.5pt →(+1.0) 10.5 →(+0.5) 11.0 →(+0.5) 11.5 →(+1.0) 12.5 →(+0.5) 13.0 →(+1.0) 14.0pt
    // 爸爸 17:12~18:21 连换了 6 次主题，控制台字就一路涨到 14pt（"字变这么大"就是这么来的）。
    // 现在：首次见到某个控件时记下它的**原始字号**，之后一律 = 原始 + Plus → 换多少次都一样。
    // （只在 Skin.Apply 首次碰到该控件时记一次；控件随窗体存活，这个表也就这么大。）
    static readonly Dictionary<Control, float> BaseSizes = new Dictionary<Control, float>();
    static float BaseSize(Control c)
    {
        float b;
        if (BaseSizes.TryGetValue(c, out b)) return b;
        b = (c.Font != null) ? c.Font.Size : 9.5f;
        BaseSizes[c] = b;
        return b;
    }

    // ---- 圆角勾选框（2026-10-14：跟按钮一套语言；系统默认那个 3D 小方块太"旧"了）----
    //   未勾：圆角细描边；悬停：描边变强调色；勾上：强调色实底 + 对勾；文字跟随主题。
    public class RoundCheck : CheckBox
    {
        bool hover = false;
        public RoundCheck()
        {
            SetStyle(ControlStyles.AllPaintingInWmPaint | ControlStyles.UserPaint
                | ControlStyles.OptimizedDoubleBuffer | ControlStyles.ResizeRedraw, true);
            Cursor = Cursors.Hand;
            AutoSize = true;
        }
        protected override void OnMouseEnter(EventArgs e) { hover = true; Invalidate(); base.OnMouseEnter(e); }
        protected override void OnMouseLeave(EventArgs e) { hover = false; Invalidate(); base.OnMouseLeave(e); }
        protected override void OnCheckedChanged(EventArgs e) { Invalidate(); base.OnCheckedChanged(e); }

        static System.Drawing.Drawing2D.GraphicsPath RoundRect(Rectangle r, int rad)
        {
            var p = new System.Drawing.Drawing2D.GraphicsPath();
            int d = Math.Max(2, Math.Min(rad, Math.Min(r.Width, r.Height) / 2));
            p.AddArc(r.X, r.Y, d, d, 180, 90);
            p.AddArc(r.Right - d, r.Y, d, d, 270, 90);
            p.AddArc(r.Right - d, r.Bottom - d, d, d, 0, 90);
            p.AddArc(r.X, r.Bottom - d, d, d, 90, 90);
            p.CloseFigure();
            return p;
        }

        protected override void OnPaint(PaintEventArgs pevent)
        {
            var g = pevent.Graphics;
            Color accent, fg, line, bg;
            try { accent = Skin.AccentColor; fg = Skin.TextColor; line = Skin.LineColor; bg = Skin.BgColor; }
            catch { accent = Color.FromArgb(0, 190, 166); fg = Color.White; line = Color.FromArgb(60, 66, 80); bg = Color.FromArgb(24, 26, 32); }
            Color parent = bg;
            try { if (Parent != null && Parent.BackColor != Color.Transparent) parent = Parent.BackColor; } catch { }
            using (var b = new SolidBrush(parent)) g.FillRectangle(b, ClientRectangle);
            g.SmoothingMode = System.Drawing.Drawing2D.SmoothingMode.AntiAlias;

            int box = 15;
            int by = (Height - box) / 2;
            var rect = new Rectangle(1, by, box, box);
            using (var path = RoundRect(rect, 5))
            {
                if (Checked) using (var b = new SolidBrush(accent)) g.FillPath(b, path);
                else if (hover) using (var b = new SolidBrush(Color.FromArgb(40, accent))) g.FillPath(b, path);
                using (var p = new Pen(Checked || hover ? accent : line, 1.4f)) g.DrawPath(p, path);
            }
            if (Checked)
            {
                using (var p = new Pen(Color.FromArgb(235, 245, 250), 1.8f))
                {
                    p.StartCap = System.Drawing.Drawing2D.LineCap.Round;
                    p.EndCap = System.Drawing.Drawing2D.LineCap.Round;
                    g.DrawLines(p, new Point[] {
                        new Point(rect.X + 4, by + 7),
                        new Point(rect.X + 7, by + 10),
                        new Point(rect.X + 12, by + 4),
                    });
                }
            }
            var textRect = new Rectangle(box + 7, 0, Math.Max(0, Width - box - 7), Height);
            TextRenderer.DrawText(g, Text, Font, textRect, hover ? accent : fg,
                TextFormatFlags.Left | TextFormatFlags.VerticalCenter | TextFormatFlags.NoPrefix);
        }
    }

    public static void Init(string root)
    {
        Root = root;
    }
    static string Root = ".";

    // ---- 圆角「幽灵按钮」（2026-10-14 爸爸："像 dsh 的按键，鼠标悬停才显示，而且有圆角"）----
    //   平时几乎不显形：透明底 + 无描边 + SubColor 文字 → 界面干净、不抢注意力；
    //   鼠标悬停：圆角底（主题强调色半透明）+ 描边 + 文字变亮 → "悬停才显示"；
    //   按下：底色再加深。Primary=true 的那种（启动/停止/接管/回归）平时就带一层浅底，一眼看得见。
    //   全自绘：跟随 Skin 主题，换肤立刻生效。
    public class RoundButton : Button
    {
        public bool Primary = false;
        public int Radius = 9;
        bool hover = false, down = false;

        public RoundButton()
        {
            SetStyle(ControlStyles.AllPaintingInWmPaint | ControlStyles.UserPaint
                | ControlStyles.OptimizedDoubleBuffer | ControlStyles.ResizeRedraw, true);
            FlatStyle = FlatStyle.Flat;
            FlatAppearance.BorderSize = 0;
            UseVisualStyleBackColor = false;
            Cursor = Cursors.Hand;
            TabStop = false;
        }

        protected override void OnMouseEnter(EventArgs e) { hover = true; Invalidate(); base.OnMouseEnter(e); }
        protected override void OnMouseLeave(EventArgs e) { hover = false; down = false; Invalidate(); base.OnMouseLeave(e); }
        protected override void OnMouseDown(MouseEventArgs mevent) { down = true; Invalidate(); base.OnMouseDown(mevent); }
        protected override void OnMouseUp(MouseEventArgs mevent) { down = false; Invalidate(); base.OnMouseUp(mevent); }
        protected override void OnEnabledChanged(EventArgs e) { Invalidate(); base.OnEnabledChanged(e); }
        protected override void OnGotFocus(EventArgs e) { Invalidate(); base.OnGotFocus(e); }
        protected override void OnLostFocus(EventArgs e) { Invalidate(); base.OnLostFocus(e); }

        static System.Drawing.Drawing2D.GraphicsPath RoundRect(Rectangle r, int rad)
        {
            var p = new System.Drawing.Drawing2D.GraphicsPath();
            int d = Math.Max(2, Math.Min(rad, Math.Min(r.Width, r.Height) / 2));
            p.AddArc(r.X, r.Y, d, d, 180, 90);
            p.AddArc(r.Right - d, r.Y, d, d, 270, 90);
            p.AddArc(r.Right - d, r.Bottom - d, d, d, 0, 90);
            p.AddArc(r.X, r.Bottom - d, d, d, 90, 90);
            p.CloseFigure();
            return p;
        }

        static int Lum(Color c) { return (c.R * 299 + c.G * 587 + c.B * 114) / 1000; }

        protected override void OnPaint(PaintEventArgs pevent)
        {
            var g = pevent.Graphics;
            Color accent, fg, line, back;
            try { accent = Skin.AccentColor; fg = Skin.TextColor; line = Skin.LineColor; back = Skin.CardColor; }
            catch { accent = Color.FromArgb(0, 190, 166); fg = Color.White; line = Color.FromArgb(60, 66, 80); back = Color.FromArgb(34, 37, 46); }

            // 背景：用父容器的底色铺一遍（不留残影），父容器底色取不到就用 Card 色
            Color bg = back;
            try { if (Parent != null && Parent.BackColor != Color.Transparent) bg = Parent.BackColor; } catch { }
            using (var bb = new SolidBrush(bg)) g.FillRectangle(bb, ClientRectangle);

            g.SmoothingMode = System.Drawing.Drawing2D.SmoothingMode.AntiAlias;
            var rect = new Rectangle(0, 0, Width - 1, Height - 1);
            int fill = 0;
            if (!Enabled) fill = 0;
            else if (Primary) fill = down ? 245 : (hover ? 220 : 165);
            else if (down) fill = 140;
            else if (hover) fill = 72;      // 悬停：看得清的浅底，但不刺眼
            int border = 0;
            if (!Enabled) border = 40;
            else if (fill >= 160) border = 0;
            else if (hover) border = 150;
            else if (Focused) border = 110;
            else border = Primary ? 70 : 0;      // 平时不画框 → "悬停才显示"

            using (var path = RoundRect(rect, Radius))
            {
                if (fill > 0)
                    using (var b = new SolidBrush(Color.FromArgb(fill, accent))) g.FillPath(b, path);
                if (border > 0)
                    using (var p = new Pen(Color.FromArgb(border, hover ? accent : line), 1f)) g.DrawPath(p, path);
            }

            Color textColor;
            if (!Enabled) textColor = Color.FromArgb(120, fg);
            else if (fill >= 160) textColor = Lum(accent) > 150 ? Color.FromArgb(20, 22, 28) : Color.White;
            else if (hover || Focused) textColor = accent;
            else textColor = Primary ? fg : Color.FromArgb(210, fg);
            TextRenderer.DrawText(g, Text, Font, rect, textColor,
                TextFormatFlags.HorizontalCenter | TextFormatFlags.VerticalCenter | TextFormatFlags.EndEllipsis
                | TextFormatFlags.NoPrefix);
        }
    }

    // ---- 只读主题色访问器：给自绘控件（左侧侧边栏）在自己 DrawItem 时取当前主题色用 ----
    // 纯新增，不改动上面任何既有换肤逻辑。
    public static Color BgColor { get { return Find(current).Bg; } }
    public static Color CardColor { get { return Find(current).Card; } }
    public static Color TextColor { get { return Find(current).Text; } }
    public static Color SubColor { get { return Find(current).Sub; } }
    public static Color AccentColor { get { return Find(current).Accent; } }
    public static Color LineColor { get { return Find(current).Line; } }
    public static string ThemeName { get { return current; } }

    static string ReadThemeName()
    {
        try
        {
            string p = Path.Combine(Root, "config.json");
            if (!File.Exists(p)) return current;
            string txt = File.ReadAllText(p, Encoding.UTF8).TrimStart('\uFEFF');
            var d = new JavaScriptSerializer().Deserialize<Dictionary<string, object>>(txt);
            object panel;
            if (d.TryGetValue("panel", out panel) && panel is Dictionary<string, object>)
            {
                object t;
                if (((Dictionary<string, object>)panel).TryGetValue("theme", out t) && t != null)
                {
                    string s = Convert.ToString(t).Trim();
                    if (s.Length > 0) return s;
                }
            }
        }
        catch { }
        return current;
    }

    static Th Find(string name)
    {
        foreach (var t in Themes) if (t.Name == name) return t;
        // 允许英文别名
        string n = (name ?? "").ToLowerInvariant();
        if (n.Contains("light") || n.Contains("浅") || n.Contains("清爽")) return Themes[1];
        if (n.Contains("neon") || n.Contains("霓虹") || n.Contains("赛博")) return Themes[2];
        if (n.Contains("mono") || n.Contains("极简") || n.Contains("黑白")) return Themes[3];
        if (n.Contains("青白") || n.Contains("剑气") || n.Contains("sword") || n.Contains("ice")) return Themes[4];
        if (n.Contains("墨玉") || n.Contains("玉") || n.Contains("jade")) return Themes[5];
        if (n.Contains("暖纸") || n.Contains("纸") || n.Contains("暖") || n.Contains("paper")) return Themes[6];
        return Themes[0];
    }

    /** 主题名清单（给控制台的「界面主题」下拉用；顺序就是皮肤表顺序） */
    public static string[] ThemeNames()
    {
        var a = new string[Themes.Count];
        for (int i = 0; i < Themes.Count; i++) a[i] = Themes[i].Name;
        return a;
    }

    /** 由主窗体定时调用：主题名变了就重新刷一遍颜色与字体（功能不受影响） */
    public static void Tick(Form f)
    {
        string want = ReadThemeName();
        if (want == current && f.Tag != null) return;
        current = want;
        var t = Find(want);
        try { f.Tag = t.Name; } catch { }
        Apply(f, t, true);
        try { f.Text = "控制台"; } catch { }
    }

    static void Apply(Control c, Th t, bool isRoot)
    {
        if (c == null) return;
        string kind = c.GetType().Name;
        bool mono = (c is TextBox && ((TextBox)c).Multiline) || (c is RichTextBox);
        bool listLike = (c is DataGridView) || (c is ListView) || (c is ListBox) || (c is TreeView);

        try
        {
            if (!(c is Form) || isRoot) c.BackColor = (c is Form) ? t.Bg : c.BackColor;
            if (isRoot) { c.BackColor = t.Bg; c.ForeColor = t.Text; }
            else if (c is Form) c.BackColor = t.Bg;
        }
        catch { }

        try
        {
            if (c is Panel || c is GroupBox || c is TabControl || c is TabPage || kind == "SplitContainer")
            {
                c.BackColor = (c is TabControl) ? t.Card : t.Bg;
                c.ForeColor = t.Text;
            }
            // 🩸 2026-10-08 爸爸："任务查看一片空白"的**真正原因**就是这里漏了一个类型：
            //   RichTextBox **不是 TextBox 的子类**（它直接继承 TextBoxBase），所以下面那句
            //   `c is TextBox` 对它根本不成立 → 它一路掉进最后的 else，只被刷了 ForeColor（主题的浅色字），
            //   BackColor 还是 ReadOnly 的默认浅灰 → **浅色字写在浅灰底上**，看着就是"空白"。
            //   实测证据：整块正文区最暗 237 / 最亮 240（全是浅色，一个深色像素都没有），
            //   而正文其实一直都在（RichEdit 的 WM_GETTEXTLENGTH = 15911）。
            else if (c is RichTextBox)
            {
                var rb = (RichTextBox)c;
                rb.BackColor = t.Card; rb.ForeColor = t.Text; rb.BorderStyle = BorderStyle.None;
                rb.Font = new Font(t.MonoFont, Math.Max(8f, BaseSize(c) + 0.5f));
            }
            else if (c is Button || c is CheckBox || c is RadioButton)
            {
                c.BackColor = t.Card; c.ForeColor = t.Text;
                var b = c as Button;
                if (b != null) { b.FlatStyle = FlatStyle.Flat; b.FlatAppearance.BorderColor = t.Line; b.FlatAppearance.MouseOverBackColor = t.Accent; }
                c.Font = new Font(t.UiFont, Math.Max(8f, BaseSize(c) + t.Plus));
            }
            else if (c is Label)
            {
                c.ForeColor = (c.Font.Bold || c.Font.Size >= 12f) ? t.Text : t.Sub;
                c.Font = new Font(t.UiFont, Math.Max(8f, BaseSize(c) + t.Plus), c.Font.Style);
            }
            else if (c is TextBox || c is ComboBox || c is NumericUpDown)
            {
                c.BackColor = t.Card; c.ForeColor = t.Text;
                c.Font = new Font(mono ? t.MonoFont : t.UiFont, Math.Max(8f, BaseSize(c) + (mono ? 0.5f : t.Plus)));
                // 🎨 2026-10-14：把输入控件的"系统 3D 边框"也收掉，跟幽灵按钮一套语言
                //   （NumericUpDown 的 BorderStyle=None 会去掉下凹边框；ComboBox 用 Flat 去掉立体感）
                var num = c as NumericUpDown;
                if (num != null) { num.BorderStyle = BorderStyle.None; num.BackColor = t.Card; }
                var cb = c as ComboBox;
                if (cb != null) { cb.FlatStyle = FlatStyle.Flat; cb.BackColor = t.Card; cb.ForeColor = t.Text; }
                var tb = c as TextBox;
                if (tb != null) { tb.BorderStyle = BorderStyle.FixedSingle; }
            }
            else if (listLike)
            {
                if (c is DataGridView)
                {
                    var g = (DataGridView)c;
                    g.BackgroundColor = t.Card; g.GridColor = t.Line; g.EnableHeadersVisualStyles = false;
                    g.DefaultCellStyle.BackColor = t.Card; g.DefaultCellStyle.ForeColor = t.Text;
                    g.DefaultCellStyle.SelectionBackColor = t.Accent; g.DefaultCellStyle.SelectionForeColor = t.Bg;
                    g.DefaultCellStyle.Font = new Font(t.MonoFont, 10f + (t.Plus - 0.5f));
                    g.ColumnHeadersDefaultCellStyle.BackColor = t.Card;
                    g.ColumnHeadersDefaultCellStyle.ForeColor = t.Sub;
                    g.ColumnHeadersDefaultCellStyle.Font = new Font(t.UiFont, 10f + (t.Plus - 0.5f));
                }
                else if (c is ListView)
                {
                    var lv = (ListView)c;
                    lv.BackColor = t.Card; lv.ForeColor = t.Text; lv.BorderStyle = BorderStyle.None;
                    lv.Font = new Font(t.MonoFont, 10f);
                }
                else
                {
                    c.BackColor = t.Card; c.ForeColor = t.Text;
                    c.Font = new Font(t.UiFont, 10f + t.Plus);
                }
            }
            else if (c is TabPage)
            {
                c.BackColor = t.Card; c.ForeColor = t.Text;
            }
            else
            {
                c.ForeColor = t.Text;
            }
        }
        catch { }

        // 菜单/状态栏
        try
        {
            var ms = c as MenuStrip;
            if (ms != null) { ms.BackColor = t.Card; ms.ForeColor = t.Text; ms.Renderer = new ToolStripProfessionalRenderer(); }
            var sb = c as StatusStrip;
            if (sb != null) { sb.BackColor = t.Card; sb.ForeColor = t.Sub; }
        }
        catch { }

        foreach (Control child in c.Controls) Apply(child, t, false);
    }
}
