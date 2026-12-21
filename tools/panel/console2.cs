// 赛博分身控制台 v5 —— 四套可切换主题 + 每群数据卡片 + 一键整改
// 编译：csc /target:winexe /platform:x64 /r:System.Windows.Forms.dll /r:System.Drawing.dll /r:System.Web.Extensions.dll /out:赛博分身控制台.exe tools\panel\console2.cs
using System;
using System.Collections.Generic;
using System.Drawing;
using System.IO;
using System.Text;
using System.Web.Script.Serialization;
using System.Windows.Forms;

static class Cfg
{
    public static readonly string Root = AppDomain.CurrentDomain.BaseDirectory.TrimEnd('\\');
    public static string Status { get { return Path.Combine(Root, "data", "status.json"); } }
    public static string Cmds { get { return Path.Combine(Root, "data", "panel_cmd.jsonl"); } }
    public static string Log { get { return Path.Combine(Root, "data", "panel_log.txt"); } }
    public static string Ui { get { return Path.Combine(Root, "data", "panel_ui.json"); } }
}

class Theme
{
    public string Name; public Color Bg, Card, Text, Sub, Accent, Danger, Ok, Line;
    public Font Body = new Font("Microsoft YaHei UI", 10f), Mono = new Font("Consolas", 10f), Title = new Font("Microsoft YaHei UI", 14f, FontStyle.Bold);
    public static readonly List<Theme> All = new List<Theme>
    {
        new Theme{ Name="暗色科技", Bg=Color.FromArgb(24,26,32), Card=Color.FromArgb(34,37,46), Text=Color.FromArgb(232,236,244), Sub=Color.FromArgb(150,158,172), Accent=Color.FromArgb(0,200,170), Danger=Color.FromArgb(240,90,100), Ok=Color.FromArgb(90,210,130), Line=Color.FromArgb(52,57,70) },
        new Theme{ Name="清爽浅色", Bg=Color.FromArgb(246,248,251), Card=Color.White, Text=Color.FromArgb(28,32,40), Sub=Color.FromArgb(110,118,130), Accent=Color.FromArgb(0,120,215), Danger=Color.FromArgb(200,50,60), Ok=Color.FromArgb(30,160,90), Line=Color.FromArgb(220,225,232) },
        new Theme{ Name="赛博霓虹", Bg=Color.FromArgb(18,10,28), Card=Color.FromArgb(32,18,48), Text=Color.FromArgb(240,230,255), Sub=Color.FromArgb(170,150,200), Accent=Color.FromArgb(255,60,180), Danger=Color.FromArgb(255,90,90), Ok=Color.FromArgb(90,255,200), Line=Color.FromArgb(70,35,105) },
        new Theme{ Name="极简黑白", Bg=Color.FromArgb(250,250,250), Card=Color.White, Text=Color.Black, Sub=Color.FromArgb(120,120,120), Accent=Color.Black, Danger=Color.FromArgb(170,0,0), Ok=Color.FromArgb(0,120,60), Line=Color.FromArgb(220,220,220) },
    };
}

class MainForm : Form
{
    Theme T = Theme.All[0];
    readonly ComboBox themeBox = new ComboBox();
    readonly Label head = new Label(), sub = new Label();
    readonly ListBox groups = new ListBox();
    readonly Label gTitle = new Label(), gInfo = new Label(), gWarn = new Label();
    readonly DataGridView grid = new DataGridView();
    readonly TextBox logBox = new TextBox();
    readonly Panel card = new Panel(), side = new Panel(), top = new Panel();
    readonly List<Button> buttons = new List<Button>();
    Dictionary<string, object> status;
    string curGid = "";
    readonly Timer timer = new Timer { Interval = 2500 };

    public MainForm()
    {
        Text = "赛博分身 · 控制台";
        Width = 1180; Height = 760; MinimumSize = new Size(980, 620);
        StartPosition = FormStartPosition.CenterScreen;
        LoadUi();
        BuildUi();
        ApplyTheme();
        timer.Tick += (s, e) => Refresh2();
        timer.Start();
        Refresh2();
    }

    void LoadUi()
    {
        try
        {
            if (File.Exists(Cfg.Ui))
            {
                var d = new JavaScriptSerializer().Deserialize<Dictionary<string, object>>(File.ReadAllText(Cfg.Ui, Encoding.UTF8));
                if (d.ContainsKey("theme")) { string n = Convert.ToString(d["theme"]); foreach (var t in Theme.All) if (t.Name == n) T = t; }
                if (d.ContainsKey("w")) Width = Convert.ToInt32(d["w"]);
                if (d.ContainsKey("h")) Height = Convert.ToInt32(d["h"]);
            }
        }
        catch { }
    }
    void SaveUi()
    {
        try { File.WriteAllText(Cfg.Ui, "{\"theme\":\"" + T.Name + "\",\"w\":" + Width + ",\"h\":" + Height + "}", Encoding.UTF8); } catch { }
    }

    void BuildUi()
    {
        // 顶栏
        top.Dock = DockStyle.Top; top.Height = 84; Controls.Add(top);
        head.Location = new Point(20, 12); head.AutoSize = true; top.Controls.Add(head);
        sub.Location = new Point(20, 50); sub.AutoSize = true; top.Controls.Add(sub);
        var themeLbl = new Label { Text = "主题", AutoSize = true, Location = new Point(880, 20) }; top.Controls.Add(themeLbl);
        themeBox.DropDownStyle = ComboBoxStyle.DropDownList; themeBox.Width = 150; themeBox.Location = new Point(930, 16);
        foreach (var t in Theme.All) themeBox.Items.Add(t.Name);
        themeBox.SelectedItem = T.Name;
        themeBox.SelectedIndexChanged += (s, e) => { foreach (var t in Theme.All) if (t.Name == Convert.ToString(themeBox.SelectedItem)) T = t; ApplyTheme(); SaveUi(); };
        top.Controls.Add(themeBox); themeLbl.Tag = "sub";

        // 左侧群列表
        side.Dock = DockStyle.Left; side.Width = 240; Controls.Add(side);
        var gl = new Label { Text = "群列表", Dock = DockStyle.Top, Height = 32, TextAlign = ContentAlignment.MiddleLeft, Padding = new Padding(14, 0, 0, 0) };
        side.Controls.Add(gl); gl.Tag = "sub";
        groups.Dock = DockStyle.Fill; groups.BorderStyle = BorderStyle.None; groups.ItemHeight = 34; groups.Font = new Font("Microsoft YaHei UI", 10.5f);
        groups.SelectedIndexChanged += (s, e) => { if (groups.SelectedItem != null) { curGid = Convert.ToString(groups.SelectedItem).Split('|')[0].Trim(); Render(); } };
        side.Controls.Add(groups); groups.BringToFront();

        // 右侧主体
        card.Dock = DockStyle.Fill; card.Padding = new Padding(16); Controls.Add(card); card.BringToFront();
        gTitle.Dock = DockStyle.Top; gTitle.Height = 34; card.Controls.Add(gTitle);
        gInfo.Dock = DockStyle.Top; gInfo.Height = 30; card.Controls.Add(gInfo);
        gWarn.Dock = DockStyle.Top; gWarn.Height = 28; card.Controls.Add(gWarn);
        var flow = new FlowLayoutPanel { Dock = DockStyle.Top, Height = 48, Padding = new Padding(0, 8, 0, 0) };
        foreach (var spec in new[] { "清过期上下文|清理本群过期上下文", "时间窗20|设置 本群时间窗 20", "时间窗45|设置 本群时间窗 45", "时间窗120|设置 本群时间窗 120", "暂停发言|本群暂停发言", "恢复发言|本群恢复发言", "保存|重载配置" })
        {
            var b = new Button { Text = spec.Split('|')[0], Width = 108, Height = 32, FlatStyle = FlatStyle.Flat, Tag = spec.Split('|')[1] };
            b.Click += (s, e) => { Send(Convert.ToString(((Button)s).Tag)); };
            flow.Controls.Add(b); buttons.Add(b);
        }
        card.Controls.Add(flow);
        logBox.Multiline = true; logBox.ReadOnly = true; logBox.ScrollBars = ScrollBars.Vertical; logBox.Dock = DockStyle.Bottom; logBox.Height = 190; logBox.BorderStyle = BorderStyle.None;
        card.Controls.Add(logBox);
        grid.Dock = DockStyle.Fill; grid.ReadOnly = true; grid.AllowUserToAddRows = false; grid.RowHeadersVisible = false;
        grid.AutoSizeColumnsMode = DataGridViewAutoSizeColumnsMode.Fill; grid.SelectionMode = DataGridViewSelectionMode.FullRowSelect;
        grid.Columns.Add("time", "时间"); grid.Columns.Add("age", "多久前"); grid.Columns.Add("who", "谁"); grid.Columns.Add("text", "内容");
        grid.Columns["time"].FillWeight = 22; grid.Columns["age"].FillWeight = 12; grid.Columns["who"].FillWeight = 16; grid.Columns["text"].FillWeight = 50;
        card.Controls.Add(grid); grid.BringToFront();
        flow.BringToFront(); gWarn.BringToFront(); gInfo.BringToFront(); gTitle.BringToFront();
        FormClosing += (s, e) => SaveUi();
    }

    void ApplyTheme()
    {
        BackColor = T.Bg; top.BackColor = T.Bg; side.BackColor = T.Bg; card.BackColor = T.Bg;
        head.ForeColor = T.Text; head.Font = T.Title; sub.ForeColor = T.Sub; sub.Font = T.Body;
        gTitle.ForeColor = T.Text; gTitle.Font = T.Title; gInfo.ForeColor = T.Sub; gInfo.Font = T.Body;
        gWarn.Font = T.Body;
        groups.BackColor = T.Card; groups.ForeColor = T.Text;
        grid.BackgroundColor = T.Card; grid.GridColor = T.Line; grid.DefaultCellStyle.BackColor = T.Card;
        grid.DefaultCellStyle.ForeColor = T.Text; grid.DefaultCellStyle.SelectionBackColor = T.Accent; grid.DefaultCellStyle.Font = T.Mono;
        grid.ColumnHeadersDefaultCellStyle.BackColor = T.Card; grid.ColumnHeadersDefaultCellStyle.ForeColor = T.Sub;
        grid.ColumnHeadersDefaultCellStyle.Font = T.Body; grid.EnableHeadersVisualStyles = false;
        logBox.BackColor = T.Card; logBox.ForeColor = T.Sub; logBox.Font = T.Mono;
        foreach (var b in buttons)
        {
            b.BackColor = T.Card; b.ForeColor = T.Text; b.Font = T.Body; b.FlatAppearance.BorderColor = T.Line;
            b.FlatAppearance.MouseOverBackColor = T.Accent;
        }
        foreach (Control c in top.Controls) { if ("sub".Equals(c.Tag)) { c.ForeColor = T.Sub; c.Font = T.Body; } }
        themeBox.BackColor = T.Card; themeBox.ForeColor = T.Text; themeBox.Font = T.Body;
    }

    void Send(string cmd)
    {
        if (string.IsNullOrEmpty(curGid)) { MessageBox.Show("先选一个群"); return; }
        try
        {
            File.AppendAllText(Cfg.Cmds, cmd + " " + curGid + Environment.NewLine, new UTF8Encoding(false));
            MessageBox.Show("已下发：" + cmd + "\n群里/私聊应有回执，2 秒后刷新。", "控制台", MessageBoxButtons.OK, MessageBoxIcon.Information);
            timer.Start();
        }
        catch (Exception e) { MessageBox.Show("下发失败：" + e.Message); }
    }

    void Refresh2()
    {
        try
        {
            if (!File.Exists(Cfg.Status)) { sub.Text = "读不到 data/status.json"; return; }
            var json = new JavaScriptSerializer { MaxJsonLength = int.MaxValue }.Deserialize<Dictionary<string, object>>(File.ReadAllText(Cfg.Status, Encoding.UTF8));
            status = json;
            string pid = Convert.ToString(json["pid"]), up = Convert.ToString(json["uptimeSec"]);
            bool nap = Convert.ToBoolean(json["napcatConnected"]), act = Convert.ToBoolean(json["avatarActive"]);
            head.Text = "赛博分身 · 控制台";
            sub.Text = string.Format("PID {0} | 运行 {1} 分钟 | NapCat {2} | 值守 {3} | 引擎 {4} | 主题：{5}",
                pid, Math.Round(Convert.ToDouble(up) / 60, 1), nap ? "✔" : "✘", act ? "🟢 接管中" : "⚪ 待命", Convert.ToString(json["engine"]), T.Name);
            var list = (object[])json["groups"];
            string keep = curGid;
            var items = new List<string>();
            foreach (var o in list)
            {
                var g = (Dictionary<string, object>)o;
                items.Add(string.Format("{0}|{1} {2}{3}", g["group_id"], Convert.ToString(g["name"]),
                    Convert.ToBoolean(g["allowed"]) ? "✅" : "🚫", Convert.ToBoolean(g["cross_time_risk"]) ? " ⚠" : ""));
            }
            if (groups.Items.Count != items.Count) { groups.Items.Clear(); foreach (var it in items) groups.Items.Add(it); }
            else for (int i = 0; i < items.Count; i++) groups.Items[i] = items[i];
            if (keep != "" && groups.SelectedIndex < 0) { for (int i = 0; i < groups.Items.Count; i++) if (Convert.ToString(groups.Items[i]).StartsWith(keep + "|")) groups.SelectedIndex = i; }
            Render();
            // 日志
            if (File.Exists(Cfg.Log))
            {
                var lines = File.ReadAllLines(Cfg.Log, Encoding.UTF8);
                int n = Math.Min(60, lines.Length);
                var sb = new StringBuilder();
                for (int i = lines.Length - n; i < lines.Length; i++) sb.AppendLine(lines[i]);
                logBox.Text = sb.ToString();
                logBox.SelectionStart = logBox.TextLength; logBox.ScrollToCaret();
            }
        }
        catch (Exception e) { sub.Text = "刷新失败：" + e.Message; }
    }

    void Render()
    {
        if (status == null || curGid == "") { gTitle.Text = "选一个群"; gInfo.Text = ""; gWarn.Text = ""; grid.Rows.Clear(); return; }
        foreach (var o in (object[])status["groups"])
        {
            var g = (Dictionary<string, object>)o;
            if (Convert.ToString(g["group_id"]) != curGid) continue;
            gTitle.Text = string.Format("{0}  ({1})", Convert.ToString(g["name"]), curGid);
            gInfo.Text = string.Format("允许发言：{0}   命令模式：{1}   群内昵称：{2}   时间窗：{3} 分钟   陈旧阈值：{4} 秒   自动回复规则：{5} 条",
                Convert.ToBoolean(g["allowed"]) ? "是" : "否", Convert.ToBoolean(g["command_mode"]) ? "开" : "关",
                Convert.ToString(g["nickname"]), Convert.ToString(g["context_window_minutes"]), Convert.ToString(g["stale_message_seconds"]), Convert.ToString(g["auto_rules"]));
            var age = g["last_msg_age_min"];
            string last = age == null ? "无记录" : (Convert.ToString(age) + " 分钟前");
            bool risk = Convert.ToBoolean(g["cross_time_risk"]);
            gWarn.Text = risk
                ? string.Format("⚠ 跨时空风险：本群最后一条消息是 {0}，超出时间窗 {1} 分钟 —— 建议清理过期上下文或调小时间窗", last, Convert.ToString(g["context_window_minutes"]))
                : string.Format("✔ 上下文新鲜：最后一条消息 {0}", last);
            gWarn.ForeColor = risk ? T.Danger : T.Ok;
            grid.Rows.Clear();
            foreach (var mo in (object[])g["recent"])
            {
                var m = (Dictionary<string, object>)mo;
                grid.Rows.Add(Convert.ToString(m["time"]), Convert.ToString(m["ageMin"]) + " 分前", Convert.ToString(m["who"]), Convert.ToString(m["text"]));
            }
            return;
        }
    }

    [STAThread]
    static void Main() { Application.EnableVisualStyles(); Application.Run(new MainForm()); }
}
