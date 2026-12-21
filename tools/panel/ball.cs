// 悬浮球（爸爸 2026-09-29："能把控制台做成能开机自启的悬浮球（收起的状态）吗？"）
// ─────────────────────────────────────────────────────────────────────────────
// 一个 72×72 的圆球，常驻桌面右上角（可拖），只显示她的名字 + 一个状态点：
//   · 绿点 = 她正在跑（读 data\status.json 的新鲜度 + PID 真活着），红点 = 没在跑/进程没了
//   · **单击展开控制台**（球自己藏起来）；控制台点「◍ 收起成小球」或点关闭 → 又回到球
//   · 右键菜单：展开控制台 / 接管 / 下班 / 状态 / 退出控制台
//   · 球的位置与"开机用球启动"都记在 data\panel_ui.json（ball / ball_x / ball_y）
//
// 为什么单独一个类：悬浮球跟控制台主窗口是**同一个进程里的两个窗口**（共用消息循环），
// 这样点球能直接把主窗口叫出来，不需要任何 IPC；关掉主窗口也不会把球带走。
// 状态判定故意自己读一遍 status.json（不去碰控制台那边的私有方法），互不依赖。
using System;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.IO;
using System.Text;
using System.Windows.Forms;

public class CyberBallForm : Form
{
    readonly CyberConsole host;
    readonly Timer tick = new Timer();
    readonly ToolTip tip = new ToolTip();
    int ballX = -1, ballY = -1;
    bool dragging = false;
    Point dragStart;
    Point winStart;
    bool movedFar = false;
    bool running = false;
    string statusText = "状态未知";

    public CyberBallForm(CyberConsole hostForm, int x, int y)
    {
        host = hostForm;
        ballX = x; ballY = y;

        FormBorderStyle = FormBorderStyle.None;
        ShowInTaskbar = false;
        TopMost = true;
        StartPosition = FormStartPosition.Manual;
        // Windows 会给顶层窗口一个"系统最小宽度"（约 136px），光设 Size 会被它悄悄改大
        // （实测：Size=72 结果变成 136×72）。所以把 Minimum/Maximum 都钉死在这个尺寸上。
        MinimumSize = new Size(72, 72);
        MaximumSize = new Size(72, 72);
        Size = new Size(72, 72);
        BackColor = Color.Magenta;
        TransparencyKey = Color.Magenta;      // 四角透明 → 看起来就是个圆球
        DoubleBuffered = true;
        Text = "霄 · 悬浮球";
        try { SetStyle(ControlStyles.AllPaintingInWmPaint | ControlStyles.UserPaint | ControlStyles.OptimizedDoubleBuffer, true); } catch { }

        // 圆角/圆形区域：72×72 的椭圆
        using (var gp = new GraphicsPath())
        {
            gp.AddEllipse(0, 0, Width - 1, Height - 1);
            Region = new Region(gp);
        }

        var menu = new ContextMenuStrip();
        menu.Items.Add("展开控制台", null, delegate { ExpandConsole(); });
        menu.Items.Add(new ToolStripSeparator());
        menu.Items.Add("接管（开始值守）", null, delegate { SendHost("接管"); });
        menu.Items.Add("下班（停止发言）", null, delegate { SendHost("回归"); });
        menu.Items.Add("状态", null, delegate { SendHost("状态"); });
        menu.Items.Add("私聊白名单", null, delegate { SendHost("私聊白名单"); });
        menu.Items.Add(new ToolStripSeparator());
        menu.Items.Add("退出控制台", null, delegate { QuitConsole(); });
        ContextMenuStrip = menu;

        MouseDown += delegate (object s, MouseEventArgs e)
        {
            if (e.Button != MouseButtons.Left) return;
            dragging = true; movedFar = false;
            dragStart = Cursor.Position;
            winStart = new Point(Left, Top);
        };
        MouseMove += delegate (object s, MouseEventArgs e)
        {
            if (!dragging) return;
            Point now = Cursor.Position;
            int dx = now.X - dragStart.X, dy = now.Y - dragStart.Y;
            if (Math.Abs(dx) + Math.Abs(dy) > 4) movedFar = true;
            int nx = winStart.X + dx, ny = winStart.Y + dy;
            var scr = Screen.FromPoint(now).WorkingArea;
            nx = Math.Max(scr.Left, Math.Min(nx, scr.Right - Width));
            ny = Math.Max(scr.Top, Math.Min(ny, scr.Bottom - Height));
            Left = nx; Top = ny;
        };
        MouseUp += delegate (object s, MouseEventArgs e)
        {
            if (!dragging) return;
            dragging = false;
            if (movedFar) { SavePos(); }         // 拖过 = 记位置
            else { ExpandConsole(); }            // 没怎么动 = 当单击 → 展开控制台
        };
        MouseDoubleClick += delegate { ExpandConsole(); };

        tick.Interval = 2000;
        tick.Tick += delegate { RefreshStatus(); };
        tick.Start();
        RefreshStatus();
        ApplyPos();
        tip.SetToolTip(this, "霄：加载中…");
    }

    /// 球的位置：优先用存的；没存过就贴屏幕右上角（不挡桌面中间）
    void ApplyPos()
    {
        try
        {
            var scr = Screen.PrimaryScreen.WorkingArea;
            int x = ballX >= 0 ? ballX : scr.Right - Width - 24;
            int y = ballY >= 0 ? ballY : scr.Top + 90;
            x = Math.Max(scr.Left, Math.Min(x, scr.Right - Width));
            y = Math.Max(scr.Top, Math.Min(y, scr.Bottom - Height));
            Location = new Point(x, y);
        }
        catch { }
    }

    void SavePos()
    {
        ballX = Left; ballY = Top;
        try { if (host != null) host.SaveBallPos(Left, Top); } catch { }
    }

    void ExpandConsole()
    {
        try { if (host != null) host.ExpandFromBall(); } catch { }
    }

    void QuitConsole()
    {
        try { if (host != null) { host.BallQuitRequested = true; host.Close(); } else { Application.Exit(); } }
        catch { Application.Exit(); }
    }

    void SendHost(string cmd)
    {
        try { if (host != null) host.SendFromBall(cmd); } catch { }
    }

    /// 她还在跑吗：status.json 新鲜（≤150 秒）+ 里面的 PID 真活着 + 同一次开机
    void RefreshStatus()
    {
        string detail = "读不到状态";
        running = false;
        try
        {
            string root = AppDomain.CurrentDomain.BaseDirectory.TrimEnd('\\');
            string st = Path.Combine(root, "data", "status.json");
            if (!File.Exists(st)) detail = "没有 status.json（没启动过）";
            else
            {
                double age = (DateTime.Now - File.GetLastWriteTime(st)).TotalSeconds;
                string js = File.ReadAllText(st, Encoding.UTF8);
                int pid = (int)JsonNum(js, "pid");
                long boot = JsonNum(js, "boot");
                // 🩸 2026-10-13：以前这里只认 Process.GetProcessById，而**这台机器上"看不见"≠"没在跑"**
                //   （见 console.cs 2026-10-08 那段实测）：控制台要是被带沙箱的工具链拉起来的，
                //   GetProcessById 会直接抛「ID 为 N 的进程当前未运行」、WMI 也查不到 —— 但她活得好好的。
                //   结果就是球状态点一直是红的（她明明在跑）。现在：查得到才下结论，查不到就退到
                //   "status.json 还新鲜 = 她在写 = 在跑"，并在提示里老实说明是权限/隔离看不见。
                bool pidSeen = false, alive = false;
                try { using (var p = Process.GetProcessById(pid)) { alive = !p.HasExited; pidSeen = true; } }
                catch (ArgumentException) { pidSeen = false; }
                catch { pidSeen = false; }
                long myBoot = (long)Math.Round((DateTime.UtcNow - new DateTime(1970, 1, 1)).TotalSeconds - Environment.TickCount / 1000.0);
                bool sameBoot = boot <= 0 || Math.Abs(boot - myBoot) <= 60;
                if (age > 150) detail = "status.json " + (int)age + " 秒没更新（可能没在跑）";
                else if (pidSeen && !alive) detail = "PID " + pid + " 已经不在了";
                else if (!sameBoot) detail = "上次开机留下的残留";
                else if (!pidSeen) { running = true; detail = "运行中（PID " + pid + "；我这个进程里看不见它 —— 权限/隔离，但状态文件刚写过）"; }
                else { running = true; detail = "运行中（PID " + pid + "）"; }
            }
        }
        catch { }
        statusText = detail;
        tip.SetToolTip(this, "霄 · " + (running ? "🟢 " : "🔴 ") + detail + "\r\n单击展开控制台，右键有菜单，可以拖动");
        Invalidate();
    }

    /// 极简 JSON 数值读取（只认 "key":数字）
    static long JsonNum(string json, string key)
    {
        try
        {
            var m = System.Text.RegularExpressions.Regex.Match(json ?? "", "\"" + System.Text.RegularExpressions.Regex.Escape(key) + "\"\\s*:\\s*(-?[0-9]+)");
            long v;
            return m.Success && long.TryParse(m.Groups[1].Value, out v) ? v : 0;
        }
        catch { return 0; }
    }

    // 🎨 2026-10-02（爸爸："其实我是想改图标"）：
    //   悬浮球**优先显示 data\panel\ball.png**（tools\make_icon.ps1 生成，或者你自己丢一张 128×128 的 PNG 进去）。
    //   文件换了会自动重载（比 LastWriteTime）→ **不用重编译、不用重启控制台**；文件不在就退回原来的"青绿圆 + 霄字"。
    static Bitmap ballImage = null;
    static DateTime ballImageAt = DateTime.MinValue;
    static string ballImagePath = null;

    static string BallImagePath()
    {
        if (ballImagePath != null) return ballImagePath;
        try { ballImagePath = Path.Combine(Path.GetDirectoryName(Application.ExecutablePath), "data", "panel", "ball.png"); }
        catch { ballImagePath = ""; }
        return ballImagePath;
    }

    static Bitmap BallImage()
    {
        try
        {
            string p = BallImagePath();
            if (string.IsNullOrEmpty(p) || !File.Exists(p)) return null;
            DateTime at = File.GetLastWriteTimeUtc(p);
            if (ballImage != null && at == ballImageAt) return ballImage;
            using (var fs = new FileStream(p, FileMode.Open, FileAccess.Read, FileShare.ReadWrite))
            using (var tmp = Image.FromStream(fs))
            {
                var b = new Bitmap(tmp);
                if (ballImage != null) { try { ballImage.Dispose(); } catch { } }
                ballImage = b;
                ballImageAt = at;
            }
            return ballImage;
        }
        catch { return null; }
    }

    protected override void OnPaint(PaintEventArgs e)
    {
        try
        {
            var g = e.Graphics;
            g.SmoothingMode = SmoothingMode.AntiAlias;
            Color accent = Skin.AccentColor;
            Color bg = Skin.BgColor;
            Color fg = Skin.TextColor;

            // ① 有 ball.png 就用它（圆图，外边透明）；没有就退回代码画的球
            var img = BallImage();
            if (img != null)
            {
                g.InterpolationMode = InterpolationMode.HighQualityBicubic;
                g.DrawImage(img, 0, 0, Width, Height);
            }
            else
            {
                using (var b = new SolidBrush(accent)) g.FillEllipse(b, 0, 0, Width - 1, Height - 1);
                using (var p = new Pen(Color.FromArgb(210, bg), 3f)) g.DrawEllipse(p, 2, 2, Width - 5, Height - 5);

                string name = "霄";
                try { name = host != null && !string.IsNullOrEmpty(host.SpiritNameForBall()) ? host.SpiritNameForBall() : "霄"; } catch { }
                using (var f = new Font("Microsoft YaHei UI", name.Length > 1 ? 20f : 26f, FontStyle.Bold))
                using (var b = new SolidBrush(bg))
                {
                    var sz = g.MeasureString(name, f);
                    g.DrawString(name, f, b, (Width - sz.Width) / 2f, (Height - sz.Height) / 2f - 2);
                }
            }
            // ② 状态点：绿=在跑，红=没在跑（两种外观都画，一眼看得出她活没活）
            using (var b = new SolidBrush(running ? Color.FromArgb(0x2E, 0xCC, 0x71) : Color.FromArgb(0xE5, 0x48, 0x4D)))
                g.FillEllipse(b, Width - 22, Height - 22, 14, 14);
            using (var p = new Pen(bg, 2f)) g.DrawEllipse(p, Width - 22, Height - 22, 14, 14);
        }
        catch { }
    }
}
