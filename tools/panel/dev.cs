using System;
using System.Collections.Generic;
using System.Drawing;
using System.IO;
using System.Text;
using System.Text.RegularExpressions;
using System.Windows.Forms;

// 🔧 开发者模式（2026-10-01 爸爸要的）
//   爸爸的原话：「新增开发者模式，在对话中输入"开发者模式"后打开隐藏签页，显示完整提示词和 agent 调用工具记录。」
//
// 怎么开：在「对话」页的输入框里打 **开发者模式**（回车）→ 冒出一个平时不存在的「开发者」页签，
//         并且**这句话不会再转发给她**（它是本机开关，不是给她的指令）。
// 怎么关：在同一个输入框打 **关闭开发者模式**（或点页签里的「关闭开发者模式」按钮）。
// 关掉后页签整个消失（隐藏页签），并且她不再记录任何提示词/工具调用（data\dev\state.json）。
//
// 页签里两块（同一页里切换）：
//   ① 完整提示词：她**真的**发给模型的东西（data\dev\prompts.jsonl，由 src/ai.js / agent 的工具轮写入，
//      不是照着代码猜的）。左边选通道（群聊/agent/私聊/控制台/夜间整理…），右边看整段 system + user。
//      🗂 2026-10-15 爸爸：「群聊方面的提示词分一类，人格分一类。注意，只是分类，不要改动。」
//         → 这一页最上面多了一排分类筛选按钮：全部 / 群聊 / 人格·档案 / 其它（各带条数）。
//         **只是显示上的分组**：label、prompts.jsonl、她生成提示词的逻辑（src/）一个字都没动，
//         认不出来的陌生 label 一律进「其它」，不丢也不报错。规则见下面的 DevCatChatKeys / DevCatPersonaKeys。
//      「🔍 抓一次这个群的提示词」会写一个请求，她 2 秒内把「群聊提示词 + agent 人设 + 工具清单」dump 进来。
//   ② 工具调用：她**真的**调过的每一次工具（时间 / 通道 / 谁让调的 / 工具 / 参数 / 返回 / 耗时 / 成败）。
public partial class CyberConsole
{
    static string DevDir { get { return Path.Combine(Data, "dev"); } }
    static string DevStateFile { get { return Path.Combine(DevDir, "state.json"); } }
    static string DevPromptsFile { get { return Path.Combine(DevDir, "prompts.jsonl"); } }
    static string DevToolsFile { get { return Path.Combine(DevDir, "toolcalls.jsonl"); } }
    static string DevRequestFile { get { return Path.Combine(DevDir, "request.json"); } }

    TabPage tabDev = null;
    TabControl devSub = null;                    // 开发者页里的两个子页签：① 提示词（可改）② 任务·工具调用记录
    Panel pnlDevPrompt = null, pnlDevTools = null;
    ComboBox cmbDevChan = null;
    RichTextBox rtDevPrompt = null, rtDevTools = null;
    Label lblDevStat = null;
    string devView = "prompt";              // prompt | tools
    string devPromptSig = "", devToolsSig = "", devChanSig = "";
    List<string> devChanKeys = new List<string>();      // 通道索引 → label（"" = 全部）
    string devChanSel = "";
    Panel devCatBar = null;                 // 🗂 分类筛选行（全部 / 群聊 / 人格·档案 / 其它）
    List<Button> devCatBtns = new List<Button>();
    string devCatSel = "";                  // "" = 全部；否则是 DevCategoryOf 认出来的那三类之一
    bool devChanBusy = false;               // 正在程序化改下拉选中项（挡掉自己触发的 SelectedIndexChanged）
    string devPromptRendered = null;        // 上次我们写进提示词框的内容（用来判断爸爸有没有手动改过）
    bool devPromptDirty = false;            // 爸爸改过 → 自动刷新不再覆盖他的改动

    /// 打开着吗（读 data\dev\state.json；她那边也读同一个文件）
    static bool DevModeOn()
    {
        try
        {
            if (!File.Exists(DevStateFile)) return false;
            string t = File.ReadAllText(DevStateFile, Encoding.UTF8).Replace("\uFEFF", "");
            return Regex.IsMatch(t, "\"enabled\"\\s*:\\s*true");
        }
        catch { return false; }
    }

    static void WriteDevState(bool on)
    {
        try
        {
            Directory.CreateDirectory(DevDir);
            File.WriteAllText(DevStateFile,
                "{\r\n \"enabled\": " + (on ? "true" : "false") + ",\r\n \"at\": " + NowMs() + ",\r\n \"by\": \"console\"\r\n}\r\n",
                new UTF8Encoding(false));
        }
        catch (Exception e) { }
    }

    /// 在对话输入框里打的那句话是不是开发者模式开关？（是 → 本机处理，不转发给她）
    /// @returns true = 我已经处理了，别再往 inbox 写
    bool TryHandleDevCommand(string text)
    {
        string t = (text ?? "").Trim();
        string flat = Regex.Replace(t, @"[\s　]+", "");
        bool on = flat == "开发者模式" || flat == "开启开发者模式" || flat == "打开开发者模式" || flat == "开发者模式开";
        bool off = flat == "关闭开发者模式" || flat == "退出开发者模式" || flat == "开发者模式关";
        if (!on && !off) return false;
        if (on)
        {
            WriteDevState(true);
            ShowDevTab(true);
            AppendLocalChatLine("🔧 开发者模式已开启：多出一个「开发者」页签（完整提示词 + agent 调用工具记录）。"
                + "\r\n　　这文件在 data\\dev\\ 下，只在本机留一份；打「关闭开发者模式」就收起来。");
            LogLine("[控制台] 开发者模式：开");
        }
        else
        {
            WriteDevState(false);
            ShowDevTab(false);
            AppendLocalChatLine("🔒 开发者模式已关闭：页签收起来了，她也不再记录提示词/工具调用。");
            LogLine("[控制台] 开发者模式：关");
        }
        return true;
    }

    /// 往对话窗口里塞一条**本机**系统提示（不经过她、不进 QQ）
    void AppendLocalChatLine(string text)
    {
        try
        {
            string dir = Path.Combine(Data, "console_chat");
            Directory.CreateDirectory(dir);
            string line = "{\"t\":" + NowMs() + ",\"who\":\"console\",\"kind\":\"system\",\"text\":\"" + JsonEscape(text) + "\"}\n";
            File.AppendAllText(Path.Combine(dir, "outbox.jsonl"), line, new UTF8Encoding(false));
            chatRenderSig = "";
            RefreshUI();
        }
        catch { }
    }

    /// 开/关那个隐藏页签
    void ShowDevTab(bool on)
    {
        try
        {
            if (on)
            {
                if (tabDev == null)
                {
                    tabDev = new TabPage("开发者");
                    BuildDevTab(tabDev);
                    tabs.TabPages.Add(tabDev);
                }
                tabs.SelectedTab = tabDev;
                RefreshDev(true);
            }
            else
            {
                if (tabDev != null) { tabs.TabPages.Remove(tabDev); tabDev.Dispose(); tabDev = null; }
                pnlDevPrompt = null; pnlDevTools = null; cmbDevChan = null; rtDevPrompt = null; rtDevTools = null; lblDevStat = null;
                devCatBar = null; devCatBtns = new List<Button>();
            }
        }
        catch { }
    }

    /// 启动时按 state.json 恢复（开着就带着页签起来）
    void RestoreDevTabOnStart()
    {
        if (DevModeOn()) ShowDevTab(false);     // 建页签但不抢焦点
    }

    void BuildDevTab(TabPage t)
    {
        // ---------- 顶部：状态行 + 右边的「关闭开发者模式」（2026-10-01 爸爸：要有个关掉的按钮）----------
        var top = new Panel(); top.Dock = DockStyle.Top; top.Height = 54;
        var btnCloseDev = new Skin.RoundButton();
        btnCloseDev.Text = "✕ 关闭开发者模式";
        btnCloseDev.Dock = DockStyle.Right;                 // 靠右停靠：窗口多窄都在
        btnCloseDev.Width = 170;
        btnCloseDev.FlatStyle = FlatStyle.Flat;
        btnCloseDev.Click += delegate
        {
            WriteDevState(false);
            ShowDevTab(false);
            AppendLocalChatLine("🔒 开发者模式已关闭：页签收起来了，她也不再记录提示词/工具调用。");
        };
        top.Controls.Add(btnCloseDev);

        lblDevStat = new Label();
        lblDevStat.AutoSize = false;
        lblDevStat.Dock = DockStyle.Fill;
        lblDevStat.Font = new Font("Microsoft YaHei UI", 8.5f);
        lblDevStat.Text = "正在读取 data\\dev\\ …";
        lblDevStat.Padding = new Padding(8, 4, 4, 4);
        top.Controls.Add(lblDevStat);
        lblDevStat.BringToFront();

        // ---------- 主体：两个子页签（爸爸：提示词那块只放提示词、而且可以改；工具调用记录是另一块）----------
        var sub = new TabControl();
        sub.Dock = DockStyle.Fill;
        devSub = sub;

        // ① 完整提示词（可编辑）
        var pPrompt = new TabPage("📝 完整提示词（可改）");

        // 🗂 分类筛选行（2026-10-15 爸爸：「群聊方面的提示词分一类，人格分一类。注意，只是分类，不要改动。」）——
        //   最上面一排：全部 / 群聊 / 人格·档案 / 其它，**后面带条数**（例：群聊 (33)）。
        //   点一下只看那一类；⚠ 只筛"这一页显示哪几条"，提示词内容、抓取记录、她的生成逻辑一个字没动。
        var barCat = new Panel(); barCat.Dock = DockStyle.Top; barCat.Height = 40;
        devCatBar = barCat;
        devCatBtns = new List<Button>();          // 页签每次重建都要重新收集（旧按钮会跟着页签一起 Dispose）
        AddDevCatBtn(barCat, "", 8, 96);
        AddDevCatBtn(barCat, "群聊", 110, 104);
        AddDevCatBtn(barCat, "人格·档案", 220, 132);
        AddDevCatBtn(barCat, "其它", 358, 96);
        var lblCatHint = new Label();
        lblCatHint.AutoSize = false;
        lblCatHint.SetBounds(466, 9, 460, 24);
        lblCatHint.Font = new Font("Microsoft YaHei UI", 8.5f);
        try { lblCatHint.ForeColor = Skin.SubColor; } catch { }
        lblCatHint.Text = "分类只按 label 自动归堆（认不出来的进「其它」），只是分组显示，不改内容。";
        barCat.Controls.Add(lblCatHint);

        var bar1 = new Panel(); bar1.Dock = DockStyle.Top; bar1.Height = 40;
        cmbDevChan = new ComboBox();
        cmbDevChan.DropDownStyle = ComboBoxStyle.DropDownList;
        cmbDevChan.SetBounds(8, 7, 280, 26);
        cmbDevChan.SelectedIndexChanged += delegate { DevChanChanged(); };
        bar1.Controls.Add(cmbDevChan);
        AddBtn(bar1, "🔍 抓这个群的提示词", 296, 5, 170, 30, (s, e) => RequestDevDump());
        AddBtn(bar1, "🔄 刷新", 472, 5, 80, 30, (s, e) => { devPromptSig = ""; RefreshDev(true); });
        AddBtn(bar1, "📋 复制全部", 558, 5, 110, 30, (s, e) =>
        {
            try { if (rtDevPrompt != null && rtDevPrompt.Text != "") { Clipboard.SetText(rtDevPrompt.Text); if (lblDevStat != null) lblDevStat.Text = "已复制到剪贴板（" + rtDevPrompt.Text.Length + " 字）。"; } }
            catch (Exception ex) { if (lblDevStat != null) lblDevStat.Text = "复制失败：" + ex.Message; }
        });
        AddBtn(bar1, "💾 存成文件", 674, 5, 110, 30, (s, e) => SaveDevPromptAsFile());
        AddBtn(bar1, "↩ 还原成她原来的", 790, 5, 150, 30, (s, e) => { devPromptRendered = null; devPromptDirty = false; devPromptSig = ""; RefreshDev(true); if (lblDevStat != null) lblDevStat.Text = "已还原成她当时真的发给模型的那一份（你刚才的改动丢掉了）。"; });
        pPrompt.Controls.Add(barCat);           // ⚠ 加在 bar1 之前：Dock 布局按 z 序倒着来 → 分类行在最上面
        pPrompt.Controls.Add(bar1);

        rtDevPrompt = DevBox(false);            // ✏️ 可编辑
        rtDevPrompt.Dock = DockStyle.Fill;
        pPrompt.Controls.Add(rtDevPrompt);
        rtDevPrompt.BringToFront();
        sub.TabPages.Add(pPrompt);

        // ② 任务/工具调用记录（只读，另一块）
        var pTools = new TabPage("🔧 任务·工具调用记录");
        var bar2 = new Panel(); bar2.Dock = DockStyle.Top; bar2.Height = 40;
        var btnToolsRefresh = new Skin.RoundButton();
        AddBtn(bar2, "🔄 刷新", 8, 5, 80, 30, (s, e) => { devToolsSig = ""; RefreshDevTools(true); });
        AddBtn(bar2, "🗑 清空记录", 94, 5, 110, 30, (s, e) =>
        {
            if (MessageBox.Show("清空开发者模式的记录？（只删 data\\dev 里的提示词/工具调用流水，不影响她的记忆和任务履历）", "开发者模式", MessageBoxButtons.YesNo) != DialogResult.Yes) return;
            try { File.WriteAllText(DevPromptsFile, "", new UTF8Encoding(false)); } catch { }
            try { File.WriteAllText(DevToolsFile, "", new UTF8Encoding(false)); } catch { }
            devPromptSig = ""; devToolsSig = ""; devChanSig = "";
            RefreshDev(true); RefreshDevTools(true);
        });
        AddBtn(bar2, "📂 打开 data\\dev", 210, 5, 150, 30, (s, e) => { try { System.Diagnostics.Process.Start("explorer.exe", DevDir); } catch { } });
        pTools.Controls.Add(bar2);
        rtDevTools = DevBox(true);              // 只读
        rtDevTools.Dock = DockStyle.Fill;
        pTools.Controls.Add(rtDevTools);
        rtDevTools.BringToFront();
        sub.TabPages.Add(pTools);

        t.Controls.Add(sub);
        t.Controls.Add(top);
        SwitchDevView("prompt");
    }

    /// 分类筛选行里的一个按钮（cat = "" 表示「全部」）
    void AddDevCatBtn(Panel bar, string cat, int x, int w)
    {
        var b = new Skin.RoundButton();
        b.Text = cat == "" ? "全部" : cat;
        b.SetBounds(x, 5, w, 30);
        b.Font = Font;
        b.Click += delegate { DevCatChanged(cat); };
        bar.Controls.Add(b);
        devCatBtns.Add(b);
    }

    /// 按钮上的数字 / 选中的那一个实底显示（只动按钮自己的外观，不碰任何数据）
    void UpdateDevCatButtons(int nAll, int nChat, int nPersona, int nOther)
    {
        try
        {
            if (devCatBtns == null) return;
            int[] nums = new int[] { nAll, nChat, nPersona, nOther };
            string cur = devCatSel == "" ? "全部" : devCatSel;
            for (int i = 0; i < devCatBtns.Count && i < DevCatNames.Length; i++)
            {
                devCatBtns[i].Text = DevCatNames[i] + " (" + nums[i] + ")";
                var rb = devCatBtns[i] as Skin.RoundButton;
                if (rb != null) rb.Primary = DevCatNames[i] == cur;      // Primary 的平时就有底色 → 一眼看出选的是哪类
                devCatBtns[i].Invalidate();
            }
        }
        catch { }
    }

    /// 点了分类按钮：只换"看哪一类"，别的一概不动（记录、文件、抓取行为全不碰）
    void DevCatChanged(string cat)
    {
        devCatSel = cat == null ? "" : cat;
        devChanSig = "";            // 分类变了 → 通道下拉要按新分类重建
        devPromptSig = "";          // 显示的那一条也要重新挑
        RefreshDev(true);
    }

    /// 提示词那块的「存成文件」：把（可能被你改过的）内容存到 data\dev\edited\
    void SaveDevPromptAsFile()
    {
        try
        {
            if (rtDevPrompt == null || rtDevPrompt.Text.Trim() == "") { if (lblDevStat != null) lblDevStat.Text = "现在是空的，没什么可存。"; return; }
            string dir = Path.Combine(DevDir, "edited");
            Directory.CreateDirectory(dir);
            string f = Path.Combine(dir, "prompt_" + DateTime.Now.ToString("yyyyMMdd-HHmmss") + ".txt");
            File.WriteAllText(f, rtDevPrompt.Text, new UTF8Encoding(false));
            if (lblDevStat != null) lblDevStat.Text = "已存成 " + f + "（" + rtDevPrompt.Text.Length + " 字；改动只存在这个文件里，不会自动套用到她身上）";
            LogLine("[控制台] 开发者模式：提示词已存成 " + f);
        }
        catch (Exception e) { if (lblDevStat != null) lblDevStat.Text = "存文件失败：" + e.Message; }
    }

    static RichTextBox DevBox(bool readOnly)
    {
        var b = new RichTextBox();
        b.Dock = DockStyle.Fill;
        b.ReadOnly = readOnly;                  // 提示词那块**可改**（爸爸 2026-10-01 的要求）
        b.Font = new Font("Consolas", 9f);
        b.WordWrap = true;
        b.ScrollBars = RichTextBoxScrollBars.Vertical;
        b.BackColor = Skin.CardColor;
        b.ForeColor = Skin.TextColor;
        b.HideSelection = false;
        b.DetectUrls = false;
        return b;
    }

    void SwitchDevView(string v)
    {
        devView = v == "tools" ? "tools" : "prompt";
        try
        {
            if (devSub != null && devSub.TabPages.Count >= 2) devSub.SelectedIndex = devView == "tools" ? 1 : 0;
            devPromptSig = ""; devToolsSig = "";
            RefreshDev(false);
            RefreshDevTools(false);
        }
        catch { }
    }

    void DevChanChanged()
    {
        // ⚠ 这里**不能**再反过来改下拉的选中项：RefreshDev 重建列表时会设 SelectedIndex，
        //   那又会触发本方法 → 递归下去直接 StackOverflow（2026-10-01 真踩到，探针当场崩）。
        if (devChanBusy) return;
        try
        {
            int i = cmbDevChan == null ? 0 : cmbDevChan.SelectedIndex;
            devChanSel = (i > 0 && i - 1 < devChanKeys.Count) ? devChanKeys[i - 1] : "";
            devPromptSig = ""; devToolsSig = "";
            RefreshDev(false);
        }
        catch { }
    }

    /// 「抓一次」：写请求文件，她 2 秒内把完整提示词 dump 进 prompts.jsonl
    /// 🩸 2026-10-12（爸爸："提示词调取很困难，有可能没调取出来"）：
    ///   老版本只写请求 + 提示"2 秒后点刷新" —— 三个坑：① 她要是正在重启/没在跑，
    ///   `handleDevRequest` **超过 2 分钟的旧请求直接作废**（devtools.js 里那句），你点什么都没有反应；
    ///   ② 不点刷新就一直看不到；③ 抓没抓到完全没有反馈。
    ///   现在：记下请求时刻 + 通道，起一个 1 秒一次、最多 15 次的轮询 ——
    ///   抓到就自动选中那条并显示（状态写上"system N 字"），没抓到就明说原因。
    System.Windows.Forms.Timer devDumpTimer = null;
    long devDumpAskedAt = 0;
    string devDumpGid = "";
    int devDumpTicks = 0;

    void RequestDevDump()
    {
        try
        {
            string gid = DevSelectedGid();
            if (string.IsNullOrEmpty(gid)) gid = "console";
            Directory.CreateDirectory(DevDir);
            File.WriteAllText(DevRequestFile,
                "{\"want\":\"prompt\",\"gid\":\"" + JsonEscape(gid) + "\",\"at\":" + NowMs() + "}",
                new UTF8Encoding(false));
            devDumpAskedAt = NowMs();
            devDumpGid = gid;
            devDumpTicks = 0;
            string who = gid == "console" ? "控制台对话" : "群 " + gid;
            if (lblDevStat != null) lblDevStat.Text = "已请求抓取「" + who + "」的完整提示词…（我在自动等结果，最多 15 秒）";
            LogLine("[控制台] 开发者模式：请求抓取 " + gid + " 的完整提示词");

            // 自动轮询：抓到就停，并把通道下拉切到那条记录
            if (devDumpTimer == null)
            {
                devDumpTimer = new System.Windows.Forms.Timer();
                devDumpTimer.Interval = 1000;
                devDumpTimer.Tick += (s, e) =>
                {
                    devDumpTicks++;
                    try
                    {
                        var rec = FindDumpAfter(devDumpAskedAt);
                        if (rec != null) { StopDumpTimer(); JumpToChannel(rec.Label); RefreshDev(true); return; }
                        if (devDumpTicks >= 15)
                        {
                            StopDumpTimer();
                            if (lblDevStat != null)
                                lblDevStat.Text = "❌ 15 秒没抓到「" + (devDumpGid == "console" ? "控制台对话" : "群 " + devDumpGid) + "」：她的进程可能没在跑或正在重启（请求超过 2 分钟会作废）。"
                                    + "查一下她是否在运行；也可以再点一次「🔍 抓这个群的提示词」。";
                            LogLine("[控制台] 开发者模式：抓取超时（她可能没在跑/正在重启）");
                        }
                    }
                    catch { }
                };
            }
            devDumpTimer.Start();
        }
        catch (Exception e) { if (lblDevStat != null) lblDevStat.Text = "请求失败：" + e.Message; }
    }

    void StopDumpTimer() { try { if (devDumpTimer != null) devDumpTimer.Stop(); } catch { } }

    /// 找"这次请求之后新写入的那条按需 dump 记录"（label 里带「按需 dump」，且时间晚于请求时刻）
    DevRec FindDumpAfter(long askedAt)
    {
        var list = ReadDevLines(DevPromptsFile, 60);
        for (int i = list.Count - 1; i >= 0; i--)
        {
            var r = list[i];
            if (r == null || r.Label == null) continue;
            if (!r.Label.Contains("按需 dump")) continue;
            if (r.T >= askedAt - 2000) return r;
        }
        return null;
    }

    /// 把通道下拉切到某条记录的通道（按 label 去掉括号后的键匹配）
    void JumpToChannel(string label)
    {
        try
        {
            if (cmbDevChan == null || string.IsNullOrEmpty(label)) return;
            string key = Regex.Replace(label, @"\s*[（(].*$", "").Trim();
            if (devChanKeys == null || devChanKeys.IndexOf(key) < 0)
            {
                // 这条通道被当前的分类筛选挡在外面了 → 自动切回「全部」再选它，
                // 别让爸爸以为"点了抓取却什么都没出来"（只是换个看法，记录本身没动）
                devCatSel = "";
                devChanSig = "";
                RefreshDev(true);
            }
            int idx = devChanKeys == null ? -1 : devChanKeys.IndexOf(key);
            if (idx < 0) return;
            devChanBusy = true;
            try { cmbDevChan.SelectedIndex = idx + 1; } finally { devChanBusy = false; }
            devChanSel = key;
            var rec = FindDumpAfter(devDumpAskedAt);
            if (lblDevStat != null)
                lblDevStat.Text = "✅ 抓到了：「" + key + "」完整提示词（system " + (rec != null ? rec.Chars : 0) + " 字，"
                    + (rec != null ? FromMs(rec.T) : "") + "）—— 下面就是她真发给模型的东西。";
        }
        catch { }
    }

    static string FromMs(long ms)
    {
        try { return new DateTime(1970, 1, 1).AddMilliseconds(ms).ToLocalTime().ToString("HH:mm:ss"); } catch { return ""; }
    }

    /// 当前选中的群（没选就返回空；注意别跟已有字段 curGid 重名）
    string DevSelectedGid()
    {
        try { return cmbGroups != null && cmbGroups.SelectedItem != null ? Convert.ToString(cmbGroups.SelectedItem) : ""; }
        catch { return ""; }
    }

    // ---------- 读 data\dev\*.jsonl ----------
    class DevRec
    {
        public long T; public string Label = "", Model = "", System = "", User = "", Tool = "", Where = "", Who = "";
        public string Args = "", Result = ""; public int Ms; public bool Ok = true; public int Chars;
        public string[] Tools = new string[0];        // 这一条记录带的工具清单（agent 那条通道才有）
    }

    // ---------- 🗂 提示词分类（2026-10-15 爸爸：「群聊方面的提示词分一类，人格分一类。注意，只是分类，不要改动。」）----------
    //   ⚠ 这里**只做显示上的分类/筛选**：不改 label、不改 data\dev\prompts.jsonl、不改她生成提示词的任何逻辑（src\ 一个字没动）。
    //     底下那份流水原来什么样，现在还是什么样；分类只决定"这一页上把哪几条摆在一起看"。
    //   规则（**可扩展**：要加词就往下面两个数组里加一条，别处都不用动）：
    //     ① label 里含「群聊类」词  → 群聊       （她真在群里/私聊/控制台对话时用的那些提示词）
    //     ② 否则含「人格·档案类」词 → 人格·档案  （后台维护调用，system 只有两三百字、跟聊天无关的那些）
    //     ③ 否则 label 长得像真实通道（「群 数字…」/「私聊…」/「控制台…」）→ 群聊
    //     ④ 谁都不像的陌生 label → 其它（**不丢、不报错**，原样列出来，等爸爸来认领）
    static readonly string[] DevCatChatKeys = new string[] {
        "完整提示词", "主动插话", "工具轮", "主人指令", "私聊", "群聊", "控制台", "按需 dump", "插话", "唤醒"
    };
    static readonly string[] DevCatPersonaKeys = new string[] {
        "档案压缩", "印象", "风格", "记忆总结", "每日", "画像", "人设", "档案", "总结", "整理", "学习"
    };
    static readonly string[] DevCatNames = new string[] { "全部", "群聊", "人格·档案", "其它" };

    /// 一条 label 归哪一类（三类之外不存在；认不出来一律"其它"，绝不丢、绝不抛）
    static string DevCategoryOf(string label)
    {
        string s = label == null ? "" : label;
        if (s.Trim() == "") return "其它";
        for (int i = 0; i < DevCatChatKeys.Length; i++) if (s.Contains(DevCatChatKeys[i])) return "群聊";
        for (int i = 0; i < DevCatPersonaKeys.Length; i++) if (s.Contains(DevCatPersonaKeys[i])) return "人格·档案";
        if (Regex.IsMatch(s, @"^\s*群\s*\d")) return "群聊";
        if (Regex.IsMatch(s, @"^\s*(私聊|控制台)")) return "群聊";
        return "其它";
    }

    static string JStr(string line, string key)
    {
        var m = Regex.Match(line, "\"" + Regex.Escape(key) + "\"\\s*:\\s*\"((?:\\\\.|[^\"\\\\])*)\"");
        return m.Success ? Unescape(m.Groups[1].Value) : "";
    }
    static long JNum(string line, string key)
    {
        var m = Regex.Match(line, "\"" + Regex.Escape(key) + "\"\\s*:\\s*(-?\\d+)");
        return m.Success ? long.Parse(m.Groups[1].Value) : 0;
    }
    static bool JBool(string line, string key, bool dflt)
    {
        var m = Regex.Match(line, "\"" + Regex.Escape(key) + "\"\\s*:\\s*(true|false)");
        return m.Success ? m.Groups[1].Value == "true" : dflt;
    }
    static string Unescape(string s)
    {
        var sb = new StringBuilder();
        for (int i = 0; i < s.Length; i++)
        {
            if (s[i] != '\\' || i + 1 >= s.Length) { sb.Append(s[i]); continue; }
            char c = s[++i];
            switch (c)
            {
                case 'n': sb.Append('\n'); break;
                case 'r': sb.Append('\r'); break;
                case 't': sb.Append('\t'); break;
                case '"': sb.Append('"'); break;
                case '\\': sb.Append('\\'); break;
                case 'u':
                    if (i + 4 < s.Length)
                    {
                        string hex = s.Substring(i + 1, 4);
                        int code;
                        if (int.TryParse(hex, System.Globalization.NumberStyles.HexNumber, null, out code)) { sb.Append((char)code); i += 4; }
                        else sb.Append(c);
                    }
                    else sb.Append(c);
                    break;
                default: sb.Append(c); break;
            }
        }
        return sb.ToString();
    }

    static List<DevRec> ReadDevLines(string file, int max)
    {
        var outv = new List<DevRec>();
        try
        {
            if (!File.Exists(file)) return outv;
            string[] lines;
            try { lines = File.ReadAllLines(file, Encoding.UTF8); } catch { return outv; }
            int start = Math.Max(0, lines.Length - max);
            for (int i = start; i < lines.Length; i++)
            {
                string l0 = lines[i];
                if (l0.Trim() == "") continue;
                string l = (l0.Length > 0 && l0[0] == '\uFEFF') ? l0.Substring(1) : l0;
                var r = new DevRec();
                r.T = JNum(l, "t");
                r.Label = JStr(l, "label");
                r.Model = JStr(l, "model");
                r.System = JStr(l, "system");
                r.User = JStr(l, "user");
                r.Tool = JStr(l, "tool");
                r.Where = JStr(l, "where");
                r.Who = JStr(l, "who");
                r.Args = JStr(l, "args");
                r.Result = JStr(l, "result");
                r.Ms = (int)JNum(l, "ms");
                r.Ok = JBool(l, "ok", true);
                var mc = Regex.Match(l, "\"system\"\\s*:\\s*(\\d+)");
                r.Chars = mc.Success ? int.Parse(mc.Groups[1].Value) : 0;
                outv.Add(r);
            }
        }
        catch { }
        return outv;
    }

    void RefreshDev(bool force)
    {
        try
        {
            if (tabDev == null) return;
            if (devView == "tools") { RefreshDevTools(force); RefreshDevStat(); return; }

            var prompts = ReadDevLines(DevPromptsFile, 200);
            prompts.Reverse();                                    // 新的在前

            // 🗂 先按 label 把这一批数一遍（"全部"= 一条不落，条数给按钮上的数字用）
            int nChat = 0, nPersona = 0, nOther = 0;
            foreach (var p in prompts)
            {
                string c = DevCategoryOf(p.Label);
                if (c == "群聊") nChat++;
                else if (c == "人格·档案") nPersona++;
                else nOther++;
            }
            UpdateDevCatButtons(prompts.Count, nChat, nPersona, nOther);

            // 当前分类下要看的那些（分类只筛"显示哪几条"；文件里一条都没动、没删、没改）
            var vis = new List<DevRec>();
            foreach (var p in prompts)
            {
                if (devCatSel != "" && DevCategoryOf(p.Label) != devCatSel) continue;
                vis.Add(p);
            }

            // 通道下拉：按出现过的 label 归并（去掉后面的括号说明，同类合成一个）
            // 【类别】前缀只在「全部」那一档加 —— 一眼看出这条通道属于哪一类（显示文字而己，键还是原样）
            var chans = new List<string>();
            var tips = new List<string>();
            foreach (var p in vis)
            {
                string k = Regex.Replace(p.Label ?? "", @"\s*[（(].*$", "").Trim();
                if (k == "") k = "未标注通道";
                if (chans.Contains(k)) continue;
                chans.Add(k);
                tips.Add(devCatSel == "" ? "【" + DevCategoryOf(p.Label) + "】" + k : k);
            }
            string csig = devCatSel + ">>" + string.Join("|", chans.ToArray());
            if (force || csig != devChanSig)
            {
                devChanSig = csig;
                devChanKeys = chans;
                // 之前选中的通道在新分类里还在不在？不在就回到"全部通道"（不报错、不丢记录）
                int keep = 0;
                if (devChanSel != "")
                {
                    int ki = chans.IndexOf(devChanSel);
                    if (ki >= 0) keep = ki + 1; else devChanSel = "";
                }
                var items = new List<string>();
                items.Add(devCatSel == "" ? "全部通道（" + vis.Count + " 条）" : devCatSel + " · 全部通道（" + vis.Count + " 条）");
                foreach (string it in tips) items.Add(it);
                if (cmbDevChan != null)
                {
                    devChanBusy = true;                        // 程序化重建：别让 SelectedIndexChanged 反过来再触发一轮
                    try
                    {
                        cmbDevChan.BeginUpdate();
                        cmbDevChan.Items.Clear();
                        foreach (string it in items) cmbDevChan.Items.Add(it);
                        cmbDevChan.EndUpdate();
                        cmbDevChan.SelectedIndex = keep < items.Count ? keep : 0;
                    }
                    finally { devChanBusy = false; }
                }
            }

            DevRec pick = null;
            foreach (var p in vis)
            {
                if (devChanSel != "")
                {
                    string k = Regex.Replace(p.Label ?? "", @"\s*[（(].*$", "").Trim();
                    if (k != devChanSel) continue;
                }
                pick = p; break;                                   // vis 已经是"新的在前"
            }

            var sb = new StringBuilder();
            if (pick == null)
            {
                if (devCatSel != "" && vis.Count == 0)
                {
                    sb.Append("（「").Append(devCatSel).Append("」这一类现在没有提示词记录）\r\n\r\n");
                    sb.Append("提示词一条都没丢 —— 点上面的「全部」看别的类；她该记什么还照记，这里只是筛「看哪一类」。\r\n\r\n");
                    sb.Append("文件：").Append(DevPromptsFile).Append("\r\n");
                }
                else
                {
                    sb.Append("（还没有提示词记录）\r\n\r\n");
                    sb.Append("她**真的**发给模型的东西会自动出现在这里（每次调用一条）。现在没有，可能是：\r\n");
                    sb.Append("  · 她还没说话/还没干活 —— 让她在群里说句话，或在下面输入框派个活，回来看这里；\r\n");
                    sb.Append("  · 或者点上面的「🔍 抓一次这个群的提示词」，她会立刻把「群聊提示词 + agent 人设 + 工具清单」dump 一条进来。\r\n\r\n");
                    sb.Append("文件：").Append(DevPromptsFile).Append("\r\n");
                }
            }
            else sb.Append(RenderPromptRecord(pick));
            string body = sb.ToString();
            string sig = body.Length + ":" + body.GetHashCode();
            // ✏️ 这块是**可编辑**的：只要爸爸动过（当前内容 ≠ 上次我们写进去的），自动刷新就不再覆盖他，
            //    他自己改的那份留着；要恢复点「↩ 还原成她原来的」。
            // 🩸 2026-10-15 修：原来是直接 `rtDevPrompt.Text != devPromptRendered` 比 ——
            //    RichTextBox 把"段落之间"的 \r\n\r\n 读回来会变成 \n\n（实测），于是**第一次写进去之后永远算"你改过"**，
            //    自动刷新／换通道／换分类就再也不更新那块框了（分类筛选会因此"点了没反应"）。
            //    现在只把行尾统一了再比：真改过还是认得出（照样不覆盖），没改过就正常跟着刷新。
            bool dirty = rtDevPrompt != null && devPromptRendered != null && !SameDevText(rtDevPrompt.Text, devPromptRendered);
            devPromptDirty = dirty;
            if (!dirty && (force || sig != devPromptSig))
            {
                devPromptSig = sig;
                devPromptRendered = body;
                rtDevPrompt.Text = body;
                rtDevPrompt.SelectionStart = 0;
                rtDevPrompt.ScrollToCaret();
            }
            DevPromptStatLine(pick, dirty);
        }
        catch (Exception e) { try { if (rtDevPrompt != null) rtDevPrompt.Text = "读提示词记录失败：" + e.Message; } catch { } }
    }

    /// 一条提示词记录怎么显示 —— **只放提示词本身**（爸爸 2026-10-01：提示词那块只显示提示词，而且可以改）。
    /// 通道/时间/字数这些说明都挪到上面那行状态里，不跟正文混在一起（免得复制出去还带着我加的标题）。
    string RenderPromptRecord(DevRec pick)
    {
        var sb = new StringBuilder();
        sb.Append(pick.System);
        if (!string.IsNullOrEmpty(pick.User)) sb.Append("\r\n\r\n").Append(pick.User);
        return sb.ToString();
    }

    /// 提示词那块的说明行（类别 / 通道 / 时间 / 字数 / 有没有被你改过）
    void DevPromptStatLine(DevRec pick, bool dirty)
    {
        try
        {
            if (lblDevStat == null) return;
            if (pick == null)
            {
                lblDevStat.Text = devCatSel != ""
                    ? "「" + devCatSel + "」这一类现在没有记录（提示词一条都没丢，点「全部」看别的类）。"
                    : "还没有提示词记录 —— 点「🔍 抓这个群的提示词」，或让她说句话/干个活就会自动出现。";
                return;
            }
            lblDevStat.Text = "类别：" + DevCategoryOf(pick.Label) + "　｜　通道：" + pick.Label + "　｜　" + FmtDevTime(pick.T)
                + "　｜　模型 " + (pick.Model == "" ? "(未记)" : pick.Model)
                + "　｜　system " + pick.System.Length + " 字 / 其余 " + pick.User.Length + " 字"
                + (pick.Tools == null || pick.Tools.Length == 0 ? "" : "　｜　工具 " + pick.Tools.Length + " 个")
                + (dirty ? "　｜　✏️ 你改过这段：自动刷新不会再覆盖它（要恢复点「↩ 还原成她原来的」）" : "");
        }
        catch { }
    }

    void RefreshDevTools(bool force)
    {
        try
        {
            var calls = ReadDevLines(DevToolsFile, 400);
            calls.Reverse();                                       // 新的在前
            var sb = new StringBuilder();
            int total = calls.Count, shown = 0;
            foreach (var c in calls)
            {
                if (devChanSel != "" && !(c.Where ?? "").Contains(devChanSel) && !(c.Tool ?? "").Contains(devChanSel)) continue;
                shown++;
                sb.Append(FmtDevTime(c.T)).Append("  ").Append(c.Ok ? "✅" : "❌").Append(' ')
                  .Append(c.Tool).Append("　[").Append(c.Where).Append(" · ").Append(c.Who).Append("]　").Append(c.Ms).Append("ms\r\n");
                sb.Append("    参数：").Append(c.Args).Append("\r\n");
                sb.Append("    返回：").Append(OneLine(c.Result)).Append("\r\n\r\n");
            }
            if (shown == 0) sb.Append("（还没有工具调用记录 —— 让她干个活（比如「状态」「截图发过来」）就会出现在这里）\r\n");
            string body = sb.ToString();
            string sig = body.Length + ":" + body.GetHashCode();
            if (force || sig != devToolsSig) { devToolsSig = sig; rtDevTools.Text = body; rtDevTools.SelectionStart = 0; rtDevTools.ScrollToCaret(); }
            if (lblDevStat != null && devView == "tools")
                lblDevStat.Text = "任务·工具调用记录：" + shown + " 条（共 " + total + " 条）｜每次她真调用工具都会记一条（含被拒的越权调用）｜文件 " + DevToolsFile;
        }
        catch (Exception e) { try { if (rtDevTools != null) rtDevTools.Text = "读工具调用记录失败：" + e.Message; } catch { } }
    }

    /// 兜底状态行（没选中具体记录时用）
    /// 🗂 2026-10-15：顺手把三类各多少条 + 现在筛的是哪一类也写在这一行上 ——
    ///   这行每 2 秒会被重写一次（RefreshUI 那条定时器），所以"类别"放这儿才不会一闪就没了。
    void RefreshDevStat()
    {
        try
        {
            if (lblDevStat == null) return;
            var ps = ReadDevLines(DevPromptsFile, 1000);
            int nChat = 0, nPersona = 0, nOther = 0;
            foreach (var p in ps)
            {
                string c = DevCategoryOf(p.Label);
                if (c == "群聊") nChat++;
                else if (c == "人格·档案") nPersona++;
                else nOther++;
            }
            int np = ps.Count;
            int nt = ReadDevLines(DevToolsFile, 5000).Count;
            lblDevStat.Text = "开发者模式：开（右上角「✕ 关闭开发者模式」可以关）｜提示词记录 " + np + " 条"
                + "（群聊 " + nChat + " / 人格·档案 " + nPersona + " / 其它 " + nOther + "）"
                + "｜分类筛选：" + (devCatSel == "" ? "全部" : devCatSel)
                + "｜工具调用 " + nt + " 条｜data\\dev\\ 只在本机";
        }
        catch { }
    }

    static string OneLine(string s) { return Regex.Replace(s ?? "", @"\s+", " "); }

    /// 框里的内容跟"上次我们写进去的那份"是不是同一份？
    /// ⚠ 不能直接 ==：RichTextBox 会把段落间隔的 \r\n\r\n 读回来变成 \n\n（2026-10-15 实测），
    ///   直接比的话第一次写完之后永远算"爸爸改过"，自动刷新/换通道/换分类就全冻结了。
    ///   统一行尾之后再比：真手改（多字少字）照样认得出 → 照样不覆盖。
    static bool SameDevText(string a, string b)
    {
        if (a == b) return true;
        if (a == null || b == null) return false;
        return NormalizeDevText(a) == NormalizeDevText(b);
    }
    static string NormalizeDevText(string s) { return (s ?? "").Replace("\r\n", "\n"); }    static string FmtDevTime(long ms)
    {
        try { return new DateTime(1970, 1, 1).AddMilliseconds(ms).ToLocalTime().ToString("MM-dd HH:mm:ss"); }
        catch { return "?"; }
    }

    // 自测钩子
    public bool DevTabExists() { return tabDev != null && tabs.TabPages.Contains(tabDev); }
    public string DevTabTitle() { return tabDev == null ? "" : tabDev.Text; }
    public string DevPromptText() { return rtDevPrompt == null ? "" : rtDevPrompt.Text; }
    public string DevToolsText() { return rtDevTools == null ? "" : rtDevTools.Text; }
    public void DevSwitchForTest(string v) { SwitchDevView(v); }
    public void DevRefreshForTest() { RefreshDev(true); RefreshDevTools(true); }
    /// 自测用：按内容挑一条记录显示（线上她可能同时在写新记录，测试不能只认"最新那条"）
    public bool DevShowRecordForTest(string needle)
    {
        try
        {
            var prompts = ReadDevLines(DevPromptsFile, 400);
            prompts.Reverse();
            foreach (var p in prompts)
            {
                if ((p.System ?? "").Contains(needle) || (p.User ?? "").Contains(needle) || (p.Label ?? "").Contains(needle))
                {
                    string body = RenderPromptRecord(p);
                    if (rtDevPrompt != null) { devPromptRendered = body; devPromptDirty = false; rtDevPrompt.Text = body; }
                    DevPromptStatLine(p, false);
                    return true;
                }
            }
        }
        catch { }
        return false;
    }
    public bool DevCommandForTest(string t) { return TryHandleDevCommand(t); }
    public string DevStateTextForTest() { return DevModeOn() ? "on" : "off"; }
    /// 提示词那块可不可以改（自测用：爸爸要求"可改动"）
    public bool DevPromptEditable() { return rtDevPrompt != null && rtDevPrompt.ReadOnly == false; }
    /// 工具记录那块是只读的
    public bool DevToolsReadOnly() { return rtDevTools != null && rtDevTools.ReadOnly == true; }
    /// 两个子页签的名字（提示词 / 任务·工具调用记录）
    public string DevSubtabs()
    {
        try
        {
            if (devSub == null) return "";
            var names = new List<string>();
            foreach (TabPage p in devSub.TabPages) names.Add(p.Text);
            return string.Join(" | ", names.ToArray());
        }
        catch { return ""; }
    }
    /// 有没有那个"关闭开发者模式"的按钮（自测用）
    public bool DevHasCloseButton()
    {
        try { return FindCloseButton(tabDev) != null; } catch { return false; }
    }
    Button FindCloseButton(Control c)
    {
        if (c == null) return null;
        foreach (Control x in c.Controls)
        {
            var b = x as Button;
            if (b != null && b.Text.Contains("关闭开发者模式")) return b;
            var deep = FindCloseButton(x);
            if (deep != null) return deep;
        }
        return null;
    }
    /// 自测用：模拟"爸爸在提示词框里改了一行"，然后刷新，看看会不会被覆盖
    public bool DevEditPromptForTest(string append)
    {
        try
        {
            if (rtDevPrompt == null) return false;
            rtDevPrompt.Text = rtDevPrompt.Text + "\r\n" + append;
            RefreshDev(true);
            return rtDevPrompt.Text.Contains(append);
        }
        catch { return false; }
    }

    // ---- 🔧 自测钩子：提示词分类（2026-10-15 爸爸：「群聊分一类，人格分一类」）----
    /// 一条 label 归哪一类（群聊 / 人格·档案 / 其它）
    public string DevCategoryForTest(string label) { return DevCategoryOf(label); }
    /// 现在筛的是哪一类（全部 = 没筛）
    public string DevCatSelForTest() { return devCatSel == "" ? "全部" : devCatSel; }
    /// 模拟点分类按钮
    public bool DevPickCategoryForTest(string cat)
    {
        string want = (cat == null || cat == "全部") ? "" : cat;
        DevCatChanged(want);
        return devCatSel == want;
    }
    /// 分类按钮现在的文字（例：全部 (35) | 群聊 (33) | 人格·档案 (2) | 其它 (0)）
    public string DevCatButtonsForTest()
    {
        var names = new List<string>();
        if (devCatBtns != null) foreach (Button b in devCatBtns) names.Add(b.Text);
        return string.Join(" | ", names.ToArray());
    }
    /// 通道下拉现在列出来的那些（含"全部通道（N 条）"那一档）
    public string DevChanItemsForTest()
    {
        var names = new List<string>();
        if (cmbDevChan != null) foreach (object o in cmbDevChan.Items) names.Add(Convert.ToString(o));
        return string.Join(" | ", names.ToArray());
    }
    /// 整个文件里某一类有几条（要多少条读多少条，不受"最近 200 条"那个显示上限影响）
    public int DevCatCountForTest(string cat)
    {
        int n = 0;
        try
        {
            var all = ReadDevLines(DevPromptsFile, 1000000);
            string want = (cat == null || cat == "全部") ? "" : cat;
            foreach (var r in all) if (want == "" || DevCategoryOf(r.Label) == want) n++;
        }
        catch { }
        return n;
    }
}
