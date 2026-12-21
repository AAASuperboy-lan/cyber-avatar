using System;
using System.Collections.Generic;
using System.Drawing;
using System.IO;
using System.Text;
using System.Text.RegularExpressions;
using System.Windows.Forms;

// 控制台「对话」页的排版部分（2026-09-29 爸爸：「任务记录是合进对话里的，对话太不舒适了，
// 对话能不能做成类似 dsh 的单次对话」）。
// 拆成 partial 是为了这块能单独读：一页里两件事——
//   ① 对话视图：像聊天软件那样**一条一条的消息卡片**（爸爸的在右边、霄的在左边，
//      不同底色、带时间和"做事回报"标记），不是一坨等宽日志；输入框在**底部**像聊天那样。
//   ② 任务记录视图：**同一页里**切换（顶部两个按钮），不单独占一个页签。
public partial class CyberConsole
{
    // ---- 对话页的控件与状态 ----
    Panel pnlChat = new Panel();          // 消息区（AutoScroll，自己排版）
    Panel pnlChatTasks = new Panel();     // 任务记录视图（同一页里切换）
    Panel pnlChatRaw = new Panel();       // 原始日志视图（同一页里切换）
    RichTextBox rtTasksBox = null;        // 任务记录的正文
    RichTextBox rtRawBox = null;          // 原始面板日志
    Button btnChatViewChat = null, btnChatViewTasks = null;
    TextBox tbChatInput = null;
    ComboBox cmbTaskGroup = null;
    CheckBox chkTaskFail = null;
    string chatView = "chat";             // chat | tasks | raw
    string chatRenderSig = "";
    string chatTaskSig = "";
    string chatRawSig = "";
    int chatRenderCount = 0;              // 真的重排了几次（自测用：不跳的时候它不该涨）
    bool chatStickBottom = true;          // 是否"跟着最新一条走"（用户往上翻看时自动关掉）
    int chatLastCount = 0;                // 上次渲染时的消息条数
    bool chatRendering = false;           // 正在重排（这期间的 Scroll 事件不算"用户自己滚"）
    string chatLastSig = "";              // 上次的签名（排查用：到底哪个分量在变）
    // 🩸 2026-10-08 爸爸："对话每次都要拉到底，能不能像主流 AI 那样一点一点往上滚？"
    //   查出来两个真 bug：
    //   ① **滚不到底**：AutoScrollPosition 是在"加完控件"的同一次布局还没跑完时就设的 →
    //      此刻 VerticalScroll.Maximum 还是旧值（没有新滚距），set 被夹回 → 视口停在**上一条**附近，
    //      看上去就是"永远差一截，得自己再拉到底"。→ 现在用 BeginInvoke **等布局跑完再滚**，
    //      并且用 ScrollControlIntoView(最后一条) 而不是自己算 bottom。
    //   ② **整块清空重排**：每 2 秒把 pnlChat.Controls 全 Clear + Dispose（连按钮一起清掉！），
    //      所以既闪、又会把用户的滚动位置重算一遍。→ 现在**增量追加**：只有新增的消息才建控件，
    //      老消息原样留着（滚动位置天然稳定，也就"像主流 AI 那样自己往上滚"）。
    Button btnChatJumpLatest = null;      // 往上翻的时候飘出来的「↓ 最新」（pnlChat 的子控件，见 BuildChat）
    bool chatJumpVisible = false;
    int chatMsgControls = 0;              // 消息区里已经建好的卡片数量（增量追加用）
    int chatLayoutY = 10;                 // 下一条消息该从哪个 y 开始
    int chatLastW = 0;                    // 上次排版用的宽度（变了就得整排一次）
    string chatFirstKey = "";             // 上次整排时"最早那条"的 key（用来判断 400 条窗口有没有滚动）
    Control chatLastBubble = null;        // 最后一条气泡（滚到底就滚到它）
    Panel chatContent = null;             // 内容画布（所有消息卡片都加在这里；整体上下移动 = 滚动）
    int chatScrollY = 0;                  // 当前滚动位置（内容画布上移多少像素）
    // 🩸 2026-10-08：区分"用户真往上翻过"和"我们自己在滚" —— 见 RenderChatMessages 尾部那段注释。
    //   只有它为 true 时，整排之后才"原位不动"；否则一律跟到最新一条。
    bool chatUserScrolledUp = false;
    int chatLastViewH = -1;               // 上次排版时的视口高度（变了就必须重新夹一次滚动位置，见 RenderChatMessages）
    long chatLastMsgMs = 0;               // 上一条消息的时间（用来决定"要不要插一条时间分隔"）
    // 📋 「复制」半隐藏：平时不显形，鼠标停在哪条消息上才露出来（移开 0.4 秒自己收回去）
    Timer chatCopyHideTimer = null;
    Button chatCopyHover = null;
    // 🖱 2026-10-14 第三版（真机实测结论）：这台机器上滚轮**不是**发给光标底下的窗口，
    //   而是 SendMessage 直接送给**有焦点的控件** —— 连 Application.AddMessageFilter 都看不到它
    //   （过滤器只过滤从消息队列里取出来的消息）。焦点通常停在输入框上，输入框用不上滚轮就把它吞了，
    //   所以"对话页怎么都滚不动"。→ 给对话页里所有可能拿到焦点的控件都挂上滚轮转发。
    readonly List<Control> chatWheelHooked = new List<Control>();

    /// 对话页的排版（重写于 2026-10-01，爸爸："对话的页面很难用，一直跳"）
    /// 以前每个 2 秒的刷新都会「清空重排 + 强行滚到底」：你正往上翻，它就给你拽回底部；
    /// 而且 sig 里带了 ClientSize.Width —— 自动滚动条一出现宽度就变 → 又触发一次重排 →
    /// 滚动条再变 → 来回抖（就是"一直跳"）。
    /// 现在：① sig 只看内容 + 一个**稳定**的宽度；② 重排前记住滚动位置，翻着看就不动它；
    ///      ③ 只在"你本来就在底部"或"新来了消息且你在底部"时才滚到底；④ 重排只在内容真变时发生。

    void BuildChat()
    {
        var t = new TabPage("对话"); tabs.TabPages.Add(t);

        // ---------- 顶部工具条 ----------
        var top = new Panel(); top.Dock = DockStyle.Top; top.Height = 80;
        btnChatViewChat = new Skin.RoundButton(); btnChatViewChat.Text = "💬 对话"; btnChatViewChat.SetBounds(10, 8, 90, 30);
        btnChatViewChat.Click += delegate { SwitchChatView("chat"); };
        top.Controls.Add(btnChatViewChat);
        btnChatViewTasks = new Skin.RoundButton(); btnChatViewTasks.Text = "📋 任务记录"; btnChatViewTasks.SetBounds(104, 8, 110, 30);
        btnChatViewTasks.Click += delegate { SwitchChatView("tasks"); };
        top.Controls.Add(btnChatViewTasks);
        AddBtn(top, "接管", 224, 8, 80, 30, (s, e) => SendChat("接管"));
        AddBtn(top, "下班", 308, 8, 80, 30, (s, e) => SendChat("回归"));
        AddBtn(top, "状态", 392, 8, 80, 30, (s, e) => SendChat("状态"));
        // 🧹 2026-10-14：这个「群列表」跟「总览」「群管理」那两处重复，删掉（要看群列表去那两页点）
        AddBtn(top, "帮助", 570, 8, 80, 30, (s, e) => SendChat("帮助"));
        btnCmdRaw = new Skin.RoundButton(); btnCmdRaw.Text = "原始日志"; btnCmdRaw.SetBounds(654, 8, 100, 30);
        btnCmdRaw.Click += delegate { SwitchChatView(chatView == "raw" ? "chat" : "raw"); };
        top.Controls.Add(btnCmdRaw);
        AddBtn(top, "清屏", 758, 8, 70, 30, (s, e) =>
        {
            if (MessageBox.Show("清空对话窗口的记录？（只清这个窗口，她的记忆和任务履历不受影响）", "清屏", MessageBoxButtons.YesNo) != DialogResult.Yes) return;
            try { ClearConsoleChat(); } catch { }
            chatRenderSig = ""; RefreshUI();
        });

        lblCmdHint.AutoSize = false;
        lblCmdHint.SetBounds(10, 44, 820, 32);
        lblCmdHint.Font = new Font("Microsoft YaHei UI", 8.5f);
        lblCmdHint.Text = "在下面输入框里直接跟「霄」说话（**回车发送**，不用开 QQ）：闲聊、派活、下指令都行。她做的事、产物、任务履历跟她本体完全同步；"
            + "回执显示在这一页里，不往 QQ 发。\r\n"
            + "「📋 任务记录」也在这一页里（点左上角切换）：她真做过的活、产物、成功还是失败，全在那儿。";
        top.Controls.Add(lblCmdHint);

        // ---------- 底部输入区（像聊天软件那样在下面） ----------
        var bottom = new Panel(); bottom.Dock = DockStyle.Bottom; bottom.Height = 48;
        tbChatInput = new TextBox();
        tbChatInput.SetBounds(10, 10, 700, 26);
        tbChatInput.Font = new Font("Microsoft YaHei UI", 10f);
        tbChatInput.KeyDown += delegate (object s, KeyEventArgs e)
        {
            // ⌨ 2026-10-14：加翻页键 —— 这页历史几万像素，光靠滚轮翻太慢。
            //   PageUp/PageDown 翻一屏；Ctrl+Home / Ctrl+End 直接到最早的 / 最新的。
            if (e.KeyCode == Keys.PageUp || e.KeyCode == Keys.PageDown)
            {
                e.SuppressKeyPress = true; e.Handled = true;
                int pageView = Math.Max(200, pnlChat.ClientSize.Height);
                ScrollChatBy(e.KeyCode == Keys.PageUp ? -pageView : pageView);
                return;
            }
            if (e.Control && e.KeyCode == Keys.Home)
            {
                e.SuppressKeyPress = true; e.Handled = true;
                SetChatScroll(0, "滚轮"); AfterUserScroll();
                return;
            }
            if (e.Control && e.KeyCode == Keys.End)
            {
                e.SuppressKeyPress = true; e.Handled = true;
                chatStickBottom = true; chatUserScrolledUp = false;
                ScrollToLatest(true, "按钮↓最新");
                return;
            }
            if (e.KeyCode != Keys.Enter) return;
            e.SuppressKeyPress = true;
            string c = tbChatInput.Text; tbChatInput.Text = "";
            SendChat(c);
            tbChatInput.Focus();                     // 发完接着能打字（别让焦点跑到别处）
        };
        bottom.Controls.Add(tbChatInput);
        var btnSend = new Skin.RoundButton(); btnSend.Text = "发送 (回车)"; btnSend.SetBounds(720, 9, 110, 28);
        btnSend.Click += delegate { string c = tbChatInput.Text; tbChatInput.Text = ""; SendChat(c); tbChatInput.Focus(); };
        bottom.Controls.Add(btnSend);

        // ---------- 中间：对话视图 / 任务记录视图 ----------
        // 🩸 2026-10-08 爸爸："对话每次都要拉到底，能不能像主流 AI 那样一点一点往上滚？"
        //   查证过程（都有实测数据）：AutoScroll 这条路**有坑**——
        //     · 加完控件的同一次布局里读滚动条范围是**过期值**（VerticalScroll.Maximum 停在 100）；
        //     · 把"↓ 最新"按钮放进可滚面板后，它跟着视口走 → 被算进内容边界 → 画布越滚越大
        //       （实测：内容实高 2438，AutoScroll 的画布 12538，pos 12120）。
        //   所以现在**不用 AutoScroll**：外面是固定视口，里面是"内容画布"，
        //   滚 = 移动内容画布的 Top（chatScrollY），全部自己算 —— 简单、可测、不会再互相打架。
        //   ⚠ 2026-10-08 现场事故（爸爸："对话框只显示了左上角"）：
        //     上面这段重写时**把 `pnlChat.Dock = DockStyle.Fill` 那一行弄丢了**，
        //     于是对话区不再填满页签，退回设计尺寸 200×100 —— 界面上就是左上角一小块。
        //     修法：Dock 必须显式设置（下面这行）。**不要再加什么兄弟浮层**——
        //     「↓ 最新」那个透明浮层就是"对话页整片空白"的元凶，详见下面那段注释。
        pnlChat.Dock = DockStyle.Fill;
        pnlChat.AutoScroll = false;
        pnlChat.BackColor = Skin.BgColor;
        try
        {
            typeof(Control).GetProperty("DoubleBuffered", System.Reflection.BindingFlags.Instance | System.Reflection.BindingFlags.NonPublic)
                .SetValue(pnlChat, true, null);
        }
        catch { }
        chatContent = new Panel();
        chatContent.SetBounds(0, 0, 800, 10);
        chatContent.AutoScroll = false;      // 内部不滚，整体靠 chatScrollY 移动
        pnlChat.Controls.Add(chatContent);
        // 用户自己滚（滚轮 / 键盘）→ 重新判断"还要不要跟着最新一条走"
        // ⚠ 2026-10-14：这两句其实**不会触发**（WinForms 的 MouseWheel 只发给有焦点的控件，
        //   而对话区里全是拿不到焦点的只读控件）—— 真正的滚轮入口是下面注册的消息过滤器。
        //   留着它们是为了兜住"某个气泡恰好拿到了焦点"这种少数情况，不会重复滚（过滤器会先吃掉）。
        pnlChat.MouseWheel += delegate (object s2, MouseEventArgs e2) { ChatWheelFromControl(-e2.Delta); MarkWheelHandled(e2); };
        chatContent.MouseWheel += delegate (object s2, MouseEventArgs e2) { ChatWheelFromControl(-e2.Delta); MarkWheelHandled(e2); };


        // 「↓ 最新」：往上翻看历史时飘在右下角，点一下回到最新（跟主流 AI 聊天一样）
        // 🩸 2026-10-08 关键（这一版是**踩了两次坑才定下来的**）：
        //   第一版：直接加进 pnlChat（那时 pnlChat 还在用 AutoScroll）→ AutoScroll 把它的位置
        //           算进内容边界，而它又跟着视口走 → 每滚一次边界就撑大一次，画布越滚越大
        //           （实测 pos=12120，真实内容只有 2438）→ "怎么都到底不了"。
        //   第二版：为躲开 AutoScroll，把它放进一个 `Dock=Fill` + `BackColor=Transparent` 的**兄弟浮层**
        //           （pnlChatOverlay）→ 结果更糟：WinForms 的"透明"是**拿父控件的底色去刷**，
        //           而浮层的父控件是 **TabPage**（不是 pnlChat！）→ 它整块盖住对话内容，
        //           刷的是页签底色 = 一片深色空板。**更阴的是它盖不盖住取决于 z 序**
        //           （哪个控件先建句柄），所以是"时好时坏"：实测同一个 exe，真实控制台里排在后面
        //           （能看见），自检实例里排到了前面（整页空白）；而 DrawToBitmap 截图根本
        //           不画这个兄弟浮层 → 自检截图永远是好的，一直被它骗。
        //   现在：pnlChat 已经**不用 AutoScroll** 了（滚 = 移 chatContent.Top），所以那个浮层
        //         完全没必要 —— 按钮直接加进 pnlChat，它自己只是一个小控件，谁也盖不住。
        btnChatJumpLatest = new Skin.RoundButton();
        btnChatJumpLatest.Text = "↓ 最新";
        btnChatJumpLatest.Font = new Font("Microsoft YaHei UI", 9f);
        btnChatJumpLatest.Size = new Size(84, 30);
        btnChatJumpLatest.Visible = false;
        btnChatJumpLatest.TabStop = false;
        btnChatJumpLatest.Click += delegate
        {
            chatStickBottom = true;
            chatUserScrolledUp = false;      // 点了「↓ 最新」= 回到跟最新一条
            ScrollToLatest(true, "按钮↓最新");
        };
        pnlChat.Controls.Add(btnChatJumpLatest);
        btnChatJumpLatest.BringToFront();
        // 🖱 它在 pnlChat 里面，会被 HookChatPageWheel 跳过 → 自己挂一个：
        //    点过它之后焦点落在它身上，滚轮也得照样能滚（否则又变成"刚才好了现在不行"）。
        btnChatJumpLatest.MouseWheel += delegate (object s2, MouseEventArgs e2) { ChatWheelFromControl(-e2.Delta); MarkWheelHandled(e2); };

        pnlChatTasks.Dock = DockStyle.Fill;
        pnlChatTasks.Visible = false;
        var tbar = new Panel(); tbar.Dock = DockStyle.Top; tbar.Height = 36;
        cmbTaskGroup = new ComboBox();
        cmbTaskGroup.DropDownStyle = ComboBoxStyle.DropDownList;
        cmbTaskGroup.SetBounds(10, 5, 300, 26);
        cmbTaskGroup.SelectedIndexChanged += delegate { chatTaskSig = ""; RefreshTasks(false); };
        tbar.Controls.Add(cmbTaskGroup);
        chkTaskFail = new Skin.RoundCheck(); chkTaskFail.Text = "只看失败/部分完成"; chkTaskFail.SetBounds(320, 8, 170, 24);
        chkTaskFail.CheckedChanged += delegate { chatTaskSig = ""; RefreshTasks(false); };
        tbar.Controls.Add(chkTaskFail);
        AddBtn(tbar, "🔄 刷新", 500, 5, 90, 26, (s, e) => { chatTaskSig = ""; RefreshTasks(true); });
        AddBtn(tbar, "打开履历文件夹", 600, 5, 150, 26, (s, e) => OpenFolder(PersonaDir()));
        rtTasksBox = new RichTextBox();
        rtTasksBox.Dock = DockStyle.Fill; rtTasksBox.ReadOnly = true;
        rtTasksBox.Font = new Font("Consolas", 9f); rtTasksBox.ScrollBars = RichTextBoxScrollBars.Both;
        rtTasksBox.WordWrap = false;
        pnlChatTasks.Controls.Add(rtTasksBox);
        pnlChatTasks.Controls.Add(tbar);
        rtTasksBox.BringToFront();

        // 原始日志（排查用，同一页里切换）
        rtRawBox = new RichTextBox();
        rtRawBox.Dock = DockStyle.Fill; rtRawBox.ReadOnly = true;
        rtRawBox.Font = new Font("Consolas", 9f); rtRawBox.ScrollBars = RichTextBoxScrollBars.Both;
        rtRawBox.WordWrap = false;
        pnlChatRaw.Dock = DockStyle.Fill;
        pnlChatRaw.Visible = false;
        pnlChatRaw.Controls.Add(rtRawBox);

        t.Controls.Add(pnlChatRaw);
        t.Controls.Add(pnlChatTasks);
        t.Controls.Add(pnlChat);
        t.Controls.Add(bottom);
        t.Controls.Add(top);

        // 🖱 滚轮兜底（见 chatWheelHooked 那段注释）：把这页里所有控件的滚轮都转给对话区。
        //   哪怕滚轮被"有焦点的那个控件"吞掉（这台机器上就是如此），也能滚起来。
        try
        {
            HookChatPageWheel(tabs, 0);          // 整个页签树（消息区会被 IsInsideChatArea 跳过）
            this.MouseWheel += delegate (object s2, MouseEventArgs e2) { ChatWheelFromControl(-e2.Delta); MarkWheelHandled(e2); };
        }
        catch { }
        // 📜 真的滚动条（挂进对话面板的右边缘；画布只在 W 以内排版，不会压到它）
        BuildChatScrollBar(pnlChat);
        // 🩺 临时输入探针（只记录不改行为；定位"还是不行"到底发的是什么消息，查完删）
        try
        {
            InputProbeFilter.Target = this;
            if (!inputProbeAdded) { inputProbeAdded = true; System.Windows.Forms.Application.AddMessageFilter(new InputProbeFilter()); }
        }
        catch { }
        // 🩸 2026-10-14：诊断发现——同步只在"正在渲染"时才跑，而渲染**经常发生在对话页还没显示的时候**
        //   （那时 Control.Visible 的实效值是 false）→ 页面真正显示出来之后没人再同步一次，
        //   滚动条就一直藏着。所以：页签一切进来 / 面板一显示，就补一次同步（并延到布局之后再补一次）。
        try
        {
            // 🖱 切回对话页时也把控件树补挂一遍：别的页面点过的控件会把焦点带走，
            //    而滚轮只送给有焦点的控件 —— 这一步保证"从别的页切回来"之后滚轮立刻就好使。
            t.Enter += delegate { SyncChatScrollBar(); HookChatPageWheel(tabs, 0); SafeBeginInvokeSync(); };
            pnlChat.VisibleChanged += delegate { SyncChatScrollBar(); HookChatPageWheel(tabs, 0); SafeBeginInvokeSync(); };
            SwitchChatView("chat");
            SafeBeginInvokeSync();
        }
        catch { }
        SwitchChatView("chat");
    }

    void SwitchChatView(string v)
    {
        chatView = (v == "tasks" || v == "raw") ? v : "chat";
        try
        {
            pnlChat.Visible = chatView == "chat";
            pnlChatTasks.Visible = chatView == "tasks";
            pnlChatRaw.Visible = chatView == "raw";
            // 「↓ 最新」只在对话视图里露（它现在是 pnlChat 的子控件，跟着 pnlChat 显示/隐藏）
            if (chatView != "chat") ShowChatJumpHint(false);
            btnChatViewChat.Font = new Font(Font, chatView == "chat" ? FontStyle.Bold : FontStyle.Regular);
            btnChatViewTasks.Font = new Font(Font, chatView == "tasks" ? FontStyle.Bold : FontStyle.Regular);
            if (btnCmdRaw != null) btnCmdRaw.Text = chatView == "raw" ? "看对话" : "原始日志";
            if (chatView == "tasks") { chatTaskSig = ""; RefreshTasks(true); }
            else if (chatView == "raw") { chatRawSig = ""; RefreshChatRaw(); }
            else { chatRenderSig = ""; RefreshUI(); }
        }
        catch { }
    }

    /// 原始日志视图：面板日志尾巴（只在切到这一视图时才读）
    void RefreshChatRaw()
    {
        try
        {
            string lg = Tail(LogFile, 300);
            string sig = lg.Length + ":" + lg.GetHashCode().ToString();
            if (rtRawBox != null && sig != chatRawSig) { chatRawSig = sig; rtRawBox.Text = lg; }
        }
        catch { }
    }
    public string ChatViewNow() { return chatView; }
    public Panel ChatPanel() { return pnlChat; }
    public Panel ChatTasksPanel() { return pnlChatTasks; }
    public Panel ChatRawPanel() { return pnlChatRaw; }
    public TextBox ChatInputBox() { return tbChatInput; }
    public RichTextBox ChatTasksBox() { return rtTasksBox; }
    public void SwitchChatViewForTest(string v) { SwitchChatView(v); }
    public void RenderChatForTest() { chatRenderSig = ""; RenderChatMessages(); }
    /// 对话视图里现在有几条消息卡片（自测用：数消息气泡的正文框）
    public int ChatBubbleCount()
    {
        int n = 0;
        try { foreach (Control c in pnlChat.Controls) if (c is TextBox) n++; } catch { }
        return n;
    }
    /// 第 i 条消息气泡的左边距（自测用：爸爸的在右边 → Left 更大）
    public int ChatBubbleLeft(int i)
    {
        try
        {
            int n = 0;
            foreach (Control c in pnlChat.Controls)
            {
                if (!(c is TextBox)) continue;
                if (n == i) return c.Left;
                n++;
            }
        }
        catch { }
        return -1;
    }

    /// 从 data\console_chat\{inbox,outbox}.jsonl 读出消息（按时间合并）
    /// layoutWidth > 0 时**还要按高度再切一次**（见 TrimByHeight / CHAT_MAX_CONTENT_H）
    static List<string[]> ChatMessages(int max = 400, int layoutWidth = 0)
    {
        var rows = new List<string[]>();
        string dir = string.IsNullOrEmpty(chatDirOverride) ? Path.Combine(Data, "console_chat") : chatDirOverride;
        foreach (string f in new string[] { "inbox.jsonl", "outbox.jsonl" })
        {
            string p = Path.Combine(dir, f);
            if (!File.Exists(p)) continue;
            string[] lines;
            try { lines = File.ReadAllLines(p); } catch { continue; }
            foreach (string l0 in lines)
            {
                // 2026-09-29：PowerShell 追加的行可能带 BOM，不抹掉的话 JSON 解析失败、整句被吞
                string l = (l0.Length > 0 && l0[0] == '\uFEFF') ? l0.Substring(1) : l0;
                if (l.Trim() == "") continue;
                long ms = JsonNum(l, "t");
                string text = JsonStr(l, "text");
                if (text == "") continue;
                string side = f.StartsWith("inbox") ? "me" : "her";
                string kind = JsonStr(l, "kind");
                string taskWhat = "", taskEv = "", taskSt = "";
                int ti = l.IndexOf("\"task\"");
                if (ti >= 0)
                {
                    string tail = l.Substring(ti);
                    taskWhat = JsonStr(tail, "what");
                    taskEv = JsonStr(tail, "evidence");
                    taskSt = JsonStr(tail, "status");
                }
                rows.Add(new string[] { ms.ToString(), side, text, kind, taskWhat, taskEv, taskSt });
            }
        }
        rows.Sort(delegate (string[] a, string[] b) { return long.Parse(a[0]).CompareTo(long.Parse(b[0])); });
        if (rows.Count > max) rows.RemoveRange(0, rows.Count - max);
        if (layoutWidth > 0) TrimByHeight(rows, layoutWidth);
        return rows;
    }

    // ================= 🩸 2026-10-14 爸爸：「要不直接把出现问题的一小段（前面的那一段）切掉」 =================
    //   他这句话说到点子上了。真病根：**Windows 的窗口坐标/绘图是 16 位（±32767）**——
    //   实测整页 42712px、位置 42327 时，画布 Top 被钉死在 **-32768**（ChatScrollInfo 里
    //   canvasTop=-32768 而 pos=42327）→ 画布不再跟手，视口死死卡在内容第 32768..33175 那一段：
    //   往下滚怎么都不动（那几张截图老是 13:0x 的旧内容就是这个原因），
    //   往回滚到 32767 以下才"开始真正滑动" —— 就是爸爸说的"要滑半天才会动起来/滑到那个位置才开始动"。
    //   彻底解决要把渲染改成"只画可视切片"的虚拟滚动（大改）；眼下先按爸爸说的把内容压回安全线内。
    const int CHAT_MAX_CONTENT_H = 28000;   // 安全线（离 32767 留 ~4700px 余量）

    static int chatTrimKeepCache = -1;      // 上次算出来的"保留多少条"
    static long chatTrimCacheKey = long.MinValue;

    /// 从**最新往回**累计每张卡片的高度，只保留装得进安全线的那些（= 把最早的那一大段切掉）
    static void TrimByHeight(List<string[]> rows, int width)
    {
        try
        {
            if (rows.Count == 0) return;
            long key = ((long)rows.Count * 1000003L) + width;
            int keep;
            if (key == chatTrimCacheKey && chatTrimKeepCache > 0) keep = chatTrimKeepCache;
            else
            {
                var bodyFont = new Font("Microsoft YaHei UI", 10f);
                int maxBubbleW = Math.Max(220, (int)(width * 0.74));
                int total = 18;                       // 首尾留白
                long prevMs = 0;
                keep = 0;
                for (int i = rows.Count - 1; i >= 0; i--)
                {
                    string[] m = rows[i];
                    string text = NormalizeChatText(m[2]);
                    bool isTask = m[3] == "task";
                    if (isTask && m[5] != "" && !m[5].StartsWith("（")) text += "\r\n产物：" + m[5];
                    if (isTask && m[6] == "fail") text += "\r\n（这步没做成）";
                    int textW = MeasureBubbleTextWidth(text, bodyFont, maxBubbleW - 20);
                    int bubbleW = Math.Max(120, textW + 20);
                    int bh = MeasureChatBubble(text, bubbleW - 18, bodyFont);
                    bool hasCopy = plainLenForUi(text) > 24 || bh > 60;      // 跟 AddChatBubble 同一套判据
                    long ms = 0; try { ms = long.Parse(m[0]); } catch { }
                    int card = 18 + bh + (hasCopy ? 25 : 14);
                    if (prevMs > 0 && ms > 0 && prevMs - ms > 5 * 60 * 1000) card += 24;   // 时间分隔
                    if (total + card > CHAT_MAX_CONTENT_H) break;
                    total += card;
                    keep++;
                    prevMs = ms;
                }
                if (keep < 1) keep = 1;               // 至少留最后一条
                chatTrimCacheKey = key;
                chatTrimKeepCache = keep;
            }
            if (keep < rows.Count)
            {
                int cut = rows.Count - keep;
                rows.RemoveRange(0, cut);
                chatTrimAwayLast = cut;          // 由 RenderChatMessages（实例方法）负责记一行日志
            }
            else chatTrimAwayLast = 0;
        }
        catch { }
    }
    static int chatTrimLogs = 0;
    static int chatTrimAwayLast = 0;

    /// 对话视图的排版：一条一条的消息卡片（爸爸在右、霄在左）
    void RenderChatMessages()
    {
        try
        {
            // ⚠ 宽度用 pnlChat.Width（外框宽，**不受自动滚动条影响**）；ClientSize.Width 会随滚动条
            //   出现/消失变来变去 → sig 一直在变 → 每 2 秒重排一次（"一直跳"的元凶之一）。
            int layoutW = Math.Max(420, pnlChat.Width - 42);
            var msgs = ChatMessages(400, layoutW);          // 顺带按高度压回坐标安全线内（见 TrimByHeight）
            // 🩸 把"切掉了多少条"记进面板日志（一眼能看出这条安全线在起作用、切了多少）
            if (chatTrimAwayLast > 0 && chatTrimLogs < 5)
            {
                chatTrimLogs++;
                try { LogLine("[对话页] 内容会超过坐标上限(±32767) → 已切掉最早的 " + chatTrimAwayLast + " 条，保留最新 " + msgs.Count + " 条"); } catch { }
            }
            var sig = new StringBuilder();
            foreach (var m in msgs) sig.Append(m[0]).Append(':').Append(m[2].Length).Append(';');
            string s = sig.ToString() + "|" + layoutW + "|" + msgs.Count;

            // 🩸 2026-10-08 抓到的一个**真 bug**（爸爸："对话页失去作用了"／"以前的消息呢？怎么看到的是空的"）：
            //   排版有可能在"窗口还没显示/还没布局"时就先跑了一次（BuildChat 末尾那次 + 窗体显示前）。
            //   那会儿 pnlChat.ClientSize.Height 是 0 甚至负数（实测 -28），SetChatScroll 里的
            //   max = 画布高 - 视口高 + 22 就被算成"比画布还大"，chatScrollY 被设成 32770，
            //   画布 Top=-32770、底边落在 -50 —— **整块画布跑到视口上方**，看上去就是一页空白。
            //   更阴的是：窗口真正显示出来以后内容并没有变，下面那句 `s == chatRenderSig` 直接 return，
            //   **再也不会重新夹一次** → 空白就一直留着（只有来新消息或换视图才会"自己好"）。
            //   修法：**视口高度一变就重新夹**（本来贴着底就顺势跟到最新一条）。
            int viewH = 0;
            try { viewH = pnlChat.ClientSize.Height; } catch { }
            if (viewH != chatLastViewH)
            {
                chatLastViewH = viewH;
                if (viewH > 0)
                {
                    if (chatStickBottom || !chatUserScrolledUp) { chatStickBottom = true; ScrollToBottomNow(); }
                    else SetChatScroll(chatScrollY, "视口尺寸变了·原位");
                    try { pnlChat.Invalidate(); } catch { }
                }
            }

            if (s == chatRenderSig) return;
            chatRenderSig = s;
            chatLastSig = "msgs=" + msgs.Count + " layoutW=" + layoutW + " contentLen=" + sig.Length + " panelW=" + pnlChat.Width;
            chatRenderCount++;                       // 每次重排都会把视口重算一遍 —— 频繁重排就是"一直跳"
            chatRendering = true;

            // 重排前：记住当前的滚动位置，并判断"用户是不是正贴着底部看"
            // ⚠ 判据只用**几何**（滚动位置 vs 内容高度），不依赖 Scroll 事件 —— 事件在
            //   程序自己设位置时也可能触发/不触发，靠它会误判（实测：明明翻到顶了，还被当"在底部"拽回去）。
            int prevScroll = 0;
            bool wasAtBottom = true;
            try
            {
                prevScroll = chatScrollY;
                wasAtBottom = ChatAtBottomNow();
                chatStickBottom = wasAtBottom;
            }
            catch { }

            // 增量判定（2026-10-08）：只有"宽度变了 / 消息变少了 / 没建过"才整排一次；
            // 只是多了几条 → **只追加新消息**（老气泡原样留着，滚动位置天然稳定，也不闪）
            int W = layoutW;
            // 🩸 2026-10-14 爸爸：「对话页里我说的话好像显示不全」——**真病根就是这一行**。
            //   chatContent 的宽度从建出来那天起一直是 800（SetBounds(0,0,800,10) 之后没人改过），
            //   而气泡是按**面板宽度**（W = 面板宽 - 42）摆的：爸爸的消息靠右，
            //   左边界 = W-12-气泡宽、右边界 = W-12 —— 面板一宽过 800 多，右半截就超出画布，
            //   而 WinForms 子控件**超出父控件客户区的部分根本不画** → 看着就是"我说的话少了一截"。
            //   （她的消息靠左、从 x=12 开始，所以从来没露过这个馅。）
            //   修法：每次排版把画布宽度对齐到面板宽度（只加不减，避免和气泡宽度打架）。
            try
            {
                int wantW = Math.Max(pnlChat.ClientSize.Width, W + 24);
                if (chatContent.Width != wantW) chatContent.Width = wantW;
            }
            catch { }
            // 🖱 2026-10-14（爸爸：「刚才好了，现在又不行了」）：滚轮只送给**有焦点的那个控件**，
            //    而每次重排都会新建一批控件（气泡、复制按钮…）→ 点过它们之后焦点就落在新控件上，
            //    老控件身上的转发够不着 → 滚轮间歇性失灵。这里每次重排都把整棵控件树补挂一遍
            //    （已经挂过的会跳过，代价几毫秒），从此"不管焦点在谁身上"都能滚。
            HookChatPageWheel(tabs, 0);
            bool needFull = (W != chatLastW) || (msgs.Count < chatMsgControls) || (chatMsgControls == 0);
            if (!needFull)
            {
                int prevScroll2 = 0;
                bool wasAtBottom2 = true;
                try
                {
                    prevScroll2 = chatScrollY;
                    wasAtBottom2 = ChatAtBottomNow();
                }
                catch { }
                // 判定"整数是不是同一批"：消息变少，或者**最早那条换了**（400 条窗口滚出去了）
                //   → 追加会重复/丢头，必须整排一次。
                //   ⚠ 只看 msgs.Count - chatMsgControls 是不够的：`msgs` 是**最近 400 条**，
                //     到了 400 以后每来一条就走一条，Count 一直等于 400，差值是 0 → 增量分支永远进不去。
                bool sameBatch = (msgs.Count >= chatMsgControls)
                    && (chatFirstKey == "" || msgs[0][0] == chatFirstKey);
                if (sameBatch)
                {
                    pnlChat.SuspendLayout();
                    int y2 = chatLayoutY;
                    for (int i = chatMsgControls; i < msgs.Count; i++)
                    {
                        AddChatBubble(msgs[i], W, ref y2);
                    }
                    pnlChat.ResumeLayout();
                    chatLayoutY = y2;
                    // 🩸 2026-10-14：增量这条分支以前**忘了把画布撑高** —— chatContent.Height 还停在
                    //   上一次整排的老高度，而 SetChatScroll 的"合法上限"是按画布高算的
                    //   → 新来的这几条被算在画布外面：滚轮滚到底会提前停一截，位置越界时也夹不准。
                    chatContent.Height = Math.Max(y2 + 8, pnlChat.ClientSize.Height);
                    chatMsgControls = msgs.Count;
                    chatLastCount = msgs.Count;
                    chatRenderSig = s;
                    PlaceChatJumpButton();
                    // 用户本来就贴着底 → 跟着最新一条走；正在往上翻 → 原位不动并飘出「↓ 最新」
                    if (wasAtBottom2 || chatStickBottom) { chatStickBottom = true; ScrollToLatest(false, "增量·跟最新"); }
                    else { chatStickBottom = false; ShowChatJumpHint(true); }
                    chatRendering = false;
                    return;
                }
            }

            pnlChat.SuspendLayout();
            var old = new List<Control>();
            foreach (Control c in chatContent.Controls) old.Add(c);
            chatContent.Controls.Clear();
            foreach (Control c in old)
            {
                if (c == btnChatJumpLatest) continue;                 // ⚠ 「↓ 最新」是常驻按钮，别跟着消息一起销毁
                try { c.Dispose(); } catch { }
            }

            if (msgs.Count == 0)
            {
                var empty = new Label();
                empty.AutoSize = false;
                empty.Text = "（还没有对话）\r\n\r\n在下面输入框里直接跟「霄」说话就行 —— 聊天、派活、下指令都可以，不用开 QQ。\r\n"
                    + "比如：帮我把上周的群聊整理成一份 Word 周报，放到我的文档目录\r\n"
                    + "　　　在 中枢 群里说一句：今晚十点开黑\r\n"
                    + "　　　状态 / 群列表 / 允许群 123456789 / 帮助";
                empty.SetBounds(14, 14, 620, 130);
                empty.ForeColor = Skin.SubColor;
                chatContent.Controls.Add(empty);
                pnlChat.ResumeLayout();
                chatLastCount = 0;
                chatMsgControls = 0;
                chatLastW = W;
                chatFirstKey = "";
                chatLastBubble = null;
                SyncChatScrollBar();
                return;
            }

            int y = 10;
            chatLastMsgMs = 0;      // 整排：时间分隔重新算（不然会漏掉第一条上面的时间）
            foreach (var m in msgs) AddChatBubble(m, W, ref y);
            pnlChat.ResumeLayout();

            // 记住"这一批"的起点：下一轮用它判断 400 条窗口有没有滚动（滚了就得整排）
            chatLastW = W;
            chatFirstKey = msgs.Count > 0 ? msgs[0][0] : "";
            chatMsgControls = msgs.Count;
            chatLayoutY = y;
            PlaceChatJumpButton();

            // 改动后把画布高度对齐内容实高，再决定要不要跟到最新一条
            chatContent.Height = Math.Max(y + 8, pnlChat.ClientSize.Height);
            try
            {
                // 🩸 2026-10-08 现场事故（爸爸："以前的消息呢？怎么看到的是空的"）：
                //   整排之后**到底跟不跟最新一条**，以前完全押在 wasAtBottom 上 —— 而这个值
                //   在"刚启动/视口尺寸还没定下来/画布高度刚变"的时候经常算成 false，
                //   于是 chatStickBottom 被置 false，接着 ScrollToLatest 里的 early-return 把
                //   所有"跟到底部"的动作全拦掉 → **视口停在最上面**（最老那批消息或空白），
                //   测试报告里就是：`pos=0 内容高=2458 视口高=398 贴底=False`。
                //   现在改成"**整排之后默认跟到底**"，只有一种情况例外：
                //   **用户自己往上翻过**（chatUserScrolledUp，由滚轮/按钮设 true）→ 原位不动。
                if (!chatUserScrolledUp)
                {
                    chatStickBottom = true;
                    ScrollToLatest(false, "整排·跟最新");
                }
                else
                {
                    SetChatScroll(prevScroll, "整排·原位(用户翻着看)");   // 原位不动（往上翻看历史时绝不打扰）
                    chatStickBottom = false;
                    ShowChatJumpHint(true);
                }
            }
            catch { }
            chatLastCount = msgs.Count;
            chatRendering = false;                   // 重排结束：之后的 Scroll 事件才算"用户自己滚"
        }
        catch { try { pnlChat.ResumeLayout(); } catch { } }
    }

    /// <summary>
    /// 建一条消息卡片。增量追加和整排都用它 —— 只此一处，别抄第二份。
    /// y 是"下一条该从哪开始"，方法返回前会把它往后挪。
    /// 🎨 2026-10-08 改版（爸爸："对话部分改一下"，照主流 AI 聊天界面的样子）：
    ///   · **气泡按内容自适应宽度**（以前一律 74% 宽，短句被拉成一大条，看着空）；
    ///   · 正文 10pt、行距放宽，两侧留白；
    ///   · 时间戳**不再是每条都顶一行**：隔 5 分钟以上才插一条居中的时间分隔；
    ///   · 长回复右上角给个「复制」（爸爸常要把她的话复制到别处）。
    /// </summary>
    void AddChatBubble(string[] m, int W, ref int y)
    {
        bool me = m[1] == "me";
        bool isTask = m[3] == "task";
        long msVal = 0;
        try { msVal = long.Parse(m[0]); } catch { }
        string whenFull = msVal > 0 ? new DateTime(1970, 1, 1).AddMilliseconds(msVal).ToLocalTime().ToString("MM-dd HH:mm:ss") : "";

        Color card = Skin.CardColor, fg = Skin.TextColor, sub = Skin.SubColor, accent = Skin.AccentColor;
        // 🎨 2026-10-14 爸爸：「霄发出的做成无框的，我发出的带颜色」
        //   霄的 = 直接铺在**页面底色**上（跟聊天软件里对方那条一样，没有气泡框）；
        //   我的 = 强调色染过的气泡（一眼能看出哪句是自己说的）。
        Color pageBg = pnlChat != null ? pnlChat.BackColor : Skin.BgColor;
        if (pageBg == Color.Transparent) pageBg = Skin.BgColor;
        Color myBubble = MixColor(card, accent, 0.52);
        Color herBubble = pageBg;
        Color myText = LumColor(myBubble) > 150 ? Color.FromArgb(18, 20, 26) : Color.White, herText = fg;

        // ===== 时间分隔：跟上一条隔了 5 分钟以上才显示（不再是每条都顶一行时间）=====
        if (msVal > 0 && (chatLastMsgMs == 0 || msVal - chatLastMsgMs > 5 * 60 * 1000))
        {
            var sep = new Label();
            sep.AutoSize = false;
            sep.Font = new Font("Microsoft YaHei UI", 8f);
            sep.ForeColor = sub;
            sep.TextAlign = ContentAlignment.MiddleCenter;
            sep.Text = whenFull;
            sep.SetBounds(0, y, W, 20);
            chatContent.Controls.Add(sep);
            y += 24;
        }
        if (msVal > 0) chatLastMsgMs = msVal;

        // ===== 正文（先算文本，再决定气泡多宽）=====
        // 🩸 2026-10-14 爸爸：「对话页里我说的话好像显示不全」——这条是**量高度和渲染用的字体不一致**：
        //   以前量高度用 9.75pt、真渲染用 10pt，量出来的行数偏少 → 最后一行被裁掉（"显示不全"）。
        //   现在两边共用同一个 Font，并且多留半行余量；换行符也统一（以前 Replace("\n","\r\n")
        //   在文本里本来就有 \r\n 时会变成 \r\r\n，多出一个空行，高度就更不够了）。
        string bodyText = NormalizeChatText(m[2]);
        if (isTask && m[5] != "" && !m[5].StartsWith("（")) bodyText += "\r\n产物：" + m[5];
        if (isTask && m[6] == "fail") bodyText += "\r\n（这步没做成）";

        var bodyFont = new Font("Microsoft YaHei UI", 10f);
        int maxBubbleW = Math.Max(220, (int)(W * 0.74));      // 上限：别超过 74% 宽
        int textW = MeasureBubbleTextWidth(bodyText, bodyFont, maxBubbleW - 20);
        int bubbleW = Math.Max(120, textW + 20);              // 按内容收窄，短句就是小气泡

        int left = me ? (W - 12 - bubbleW) : 12;              // 她的靠左、你的靠右（跟以前一致）
        var h = new Label();
        h.AutoSize = false;
        h.Font = new Font("Microsoft YaHei UI", 8.5f);
        h.ForeColor = me ? sub : accent;
        h.Text = (me ? "爸爸" : "霄") + (isTask ? "  ✅ 做事回报" : "");
        h.TextAlign = me ? ContentAlignment.MiddleRight : ContentAlignment.MiddleLeft;
        h.SetBounds(left, y, bubbleW, 18);
        chatContent.Controls.Add(h);

        var body = new TextBox();
        body.Multiline = true;
        body.ReadOnly = true;
        body.WordWrap = true;
        body.BorderStyle = BorderStyle.None;
        body.ScrollBars = ScrollBars.None;
        body.TabStop = false;                       // 别把输入框的焦点抢走
        body.Font = bodyFont;
        body.BackColor = me ? myBubble : herBubble;
        body.ForeColor = me ? myText : herText;
        body.Text = bodyText;
        body.Tag = me ? "me" : "her";               // 自测用：这条到底是谁说的（别靠左右位置猜）
        int bh = MeasureChatBubble(bodyText, bubbleW - 18, bodyFont);
        // 太长的消息：给气泡自己加一条竖向滚动条，别把后半截直接切掉看不见
        if (bh >= CHAT_BUBBLE_MAX_H) body.ScrollBars = ScrollBars.Vertical;
        body.SetBounds(left, y + 18, bubbleW, bh);
        // 🖱 光标停在气泡上滚轮也要能滚动整页（只读 TextBox 会把滚轮吃掉，页面像"滚不动"）
        body.MouseWheel += delegate (object s2, MouseEventArgs e2) { ChatWheelFromControl(-e2.Delta); MarkWheelHandled(e2); };
        // 📋 「复制」：**半隐藏** —— 平时不显形，鼠标停在（或扫过）这条消息上才露出来，移开 0.4 秒收回去。
        //   还是只给长一点的消息（短句不需要，省得满屏都是按钮）。
        bool hasCopy = plainLenForUi(bodyText) > 24 || bh > 60;
        if (hasCopy)
        {
            var cp = new Skin.RoundButton();
            cp.Text = "复制";
            cp.Font = new Font("Microsoft YaHei UI", 8f);
            cp.FlatStyle = FlatStyle.Flat;
            // 🎨 这些按钮是**动态建**的（建在 Skin 换肤之后），所以皮肤不会自动照顾它 →
            //    默认外观是"浅灰按钮贴在深色气泡旁边"，一眼就突兀。这里用主题色手工对齐。
            cp.BackColor = card;
            cp.ForeColor = sub;
            cp.FlatAppearance.BorderColor = Skin.LineColor;
            cp.FlatAppearance.MouseOverBackColor = accent;
            cp.TabStop = false;
            cp.Size = new Size(46, 20);
            cp.Visible = false;                       // 半隐藏：悬停这条消息才露出来
            // 放在**气泡下沿**（不压正文）—— 2026-10-08 第一版放在气泡内部右上角，挡住了最后几个字
            cp.SetBounds(left + bubbleW - 46, y + 18 + bh + 1, 46, 20);
            string cap = bodyText;
            cp.Click += delegate
            {
                try { Clipboard.SetText(cap); } catch { }
                try { LogLine("[控制台] 已复制一条对话内容（" + cap.Length + " 字）"); } catch { }
            };
            // 悬停联动：鼠标在气泡或按钮上 → 露出来；离开 → 过一会儿自己收回去
            Button cpRef = cp;
            body.MouseEnter += delegate { ChatCopyHoverIn(cpRef); };
            body.MouseLeave += delegate { ChatCopyHoverOut(cpRef); };
            cp.MouseEnter += delegate { ChatCopyHoverIn(cpRef); };
            cp.MouseLeave += delegate { ChatCopyHoverOut(cpRef); };
            // 🖱 2026-10-14（爸爸：「刚才好了，现在又不行了」）：滚轮只送给**有焦点的那个控件**，
            //    而「复制」是渲染时才动态建的 → 点一下它，焦点跑到它身上，滚轮就没人接了
            //    （再点回输入框又好了 = 间歇性）。所以动态建的控件也必须挂上转发。
            cp.MouseWheel += delegate (object s2, MouseEventArgs e2) { ChatWheelFromControl(-e2.Delta); MarkWheelHandled(e2); };
            chatContent.Controls.Add(cp);
            cp.BringToFront();
        }
        chatContent.Controls.Add(body);
        body.BringToFront();

        chatLastBubble = body;
        y += 18 + bh + (hasCopy ? 25 : 14);
    }

    /// 纯长度（去掉标记），给"要不要给复制按钮"这类判断用
    static int plainLenForUi(string s) { return String.IsNullOrEmpty(s) ? 0 : s.Replace("[", "").Replace("]", "").Length; }

    /// 量"这段文字一行要多少像素，但不超过 max"（用来把气泡收窄到刚好合适）
    static int MeasureBubbleTextWidth(string text, Font f, int max)
    {
        try
        {
            string one = (text ?? "").Replace("\r\n", " ").Replace("\n", " ");
            if (one.Length > 240) one = one.Substring(0, 240);      // 长文不必逐字量，直接吃满
            var size = TextRenderer.MeasureText(one, f, new Size(int.MaxValue, int.MaxValue), TextFormatFlags.NoPadding | TextFormatFlags.SingleLine);
            return Math.Min(max, size.Width + 2);
        }
        catch { return max; }
    }

    // ================= 🖱 滚轮灵敏度（2026-10-14 爸爸："需要滚动很多次才会有上滑，灵敏度不够吧"）=================
    // 现场：这页历史有 4 万多像素（40 多条一屏），而滚轮原来**一格只滚 120 像素 = 0.3 屏**
    //   → 想往上翻一屏要滚三四次，翻完整页要几十上百次，手感就是"滚不动/不灵敏"。
    // 2026-10-14 晚定稿（爸爸的两次反馈合起来才对）：
    //   · "一次翻太多了" → 一格**不能**是半屏/一屏（那是 5 次冒泡放大出来的 245px，已修）；
    //   · "要滑半天才会动起来" → 一格**也不能**只有 1/8 屏（49px）：这一页有 43630px ≈ 110 屏，
    //     一格 49px 得滚 880 格才到头。
    //   所以：**基准 1/4 屏（≈100px，跟浏览器一格的手感一致）+ 连续快滚自动加速**（最多 6 倍）。
    //   慢滚精细、快滚能长距离——这才是"跟手"。
    const int CHAT_WHEEL_DIVISOR = 4;         // 基准：一格 = 1/4 屏（≈100px）
    const int CHAT_WHEEL_BURST_MS = 260;      // 两格间隔小于这么多毫秒 = 连续快滚
    const int CHAT_WHEEL_BURST_MAX = 6;       // 连续快滚最多放大到 6 倍（≈1.5 屏/格）
    const int CHAT_WHEEL_MAX_STEP = 1400;     // 一次最多滚这么多（防手滑一口气冲到底）

    int chatWheelLastTick = 0;                // 上一格滚轮的时刻（算"连不连续"）
    int chatWheelBurst = 1;                   // 当前加速倍数（慢滚回到 1）
    int chatWheelLastFactor = 1;              // 最近一次用的倍数（写进诊断日志用）

    /// 把设备给的滚轮增量（一格通常 ±120）换算成"该滚多少像素"。
    /// 基准 **1/4 屏**；**连续快滚**时按倍数放大（慢下来立刻回到 1 倍）。
    int StepForWheel(int delta)
    {
        try
        {
            if (delta == 0) return 0;
            int view = Math.Max(200, pnlChat == null ? 400 : pnlChat.ClientSize.Height);
            int perNotch = Math.Max(1, view / CHAT_WHEEL_DIVISOR);   // 一格 = 1/4 屏
            // 🚀 连续快滚加速：这一格跟上一格挨得够近 → 倍数 +1（最多 CHAT_WHEEL_BURST_MAX）
            int now2 = Environment.TickCount;
            bool burst = (chatWheelLastTick != 0) && (now2 - chatWheelLastTick < CHAT_WHEEL_BURST_MS)
                && (now2 - chatWheelLastTick >= 0);
            if (burst) { if (chatWheelBurst < CHAT_WHEEL_BURST_MAX) chatWheelBurst++; }
            else chatWheelBurst = 1;
            chatWheelLastTick = now2;
            int step = (int)Math.Round(delta / 120.0 * perNotch * chatWheelBurst);
            if (step == 0) step = delta > 0 ? 1 : -1;        // 极小增量也别丢
            if (step > CHAT_WHEEL_MAX_STEP) step = CHAT_WHEEL_MAX_STEP;
            if (step < -CHAT_WHEEL_MAX_STEP) step = -CHAT_WHEEL_MAX_STEP;
            chatWheelLastFactor = Math.Min(CHAT_WHEEL_BURST_MAX, (int)Math.Max(1, Math.Round((double)Math.Abs(step) / perNotch)));
            return step;
        }
        catch { return delta; }
    }
    /// <summary>内容实高（所有控件里最靠下的 Bottom）——**别信 VerticalScroll.Maximum**：
    /// 布局还没跑完时它是旧值（实测停在默认 100），拿它算"该滚到哪"就会只滚一丁点。</summary>
    int ChatContentHeight()
    {
        try { return chatContent == null ? 0 : Math.Max(chatContent.Height, chatContent.Bottom); } catch { return 0; }
    }

    /// <summary>
    /// 滚到最新一条。
    /// 🩸 2026-10-08（爸爸："对话每次都要拉到底"）真正的病根在这里：
    ///   AutoScroll 的滚动范围是布局跑完才重算的，而我们**在加完控件的那一次布局里**就读/设滚动位置 →
    ///   读到的是过期值（VerticalScroll.Maximum 还停在 100）→ 设过去被夹住 → 视口停在半截，
    ///   于是"永远差一截，得自己再拉到底"。
    ///   现在分三步：① 立刻按**内容实高**算目标位并设一次（大多数情况这一步就够了）；
    ///   ② BeginInvoke 排到布局之后**再对一次**（用 DisplayRectangle 的真实滚距）；
    ///   ③ 90ms 后再补一次（新消息把滚距顶大时的那一帧）。
    /// </summary>
    void ScrollToLatest(bool force) { ScrollToLatest(force, ""); }
    void ScrollToLatest(bool force, string why)
    {
        try
        {
            if (!force && !chatStickBottom) return;
            ScrollToBottomNow(why);
            pnlChat.BeginInvoke((MethodInvoker)delegate
            {
                try
                {
                    if (!force && !chatStickBottom) return;
                    ScrollToBottomNow(why + "·延迟1");
                    var t = new Timer(); t.Interval = 90;
                    t.Tick += delegate
                    {
                        try { t.Stop(); t.Dispose(); } catch { }
                        try { if (force || chatStickBottom) ScrollToBottomNow(why + "·延迟2"); } catch { }
                    };
                    t.Start();
                }
                catch { }
            });
        }
        catch
        {
            // 还没句柄（自测里没显示窗口）→ 退化成同步滚
            try { ScrollToBottomNow(why + "·无句柄"); } catch { }
        }
    }

    /// <summary>同步滚到底（一次）。用内容实高算，不依赖过期的滚动条范围。</summary>
    void ScrollToBottomNow() { ScrollToBottomNow(""); }
    void ScrollToBottomNow(string why)
    {
        try
        {
            if (chatContent == null) return;
            chatContent.Height = Math.Max(ChatContentHeight(), pnlChat.ClientSize.Height);
            int target = Math.Max(0, chatContent.Height - pnlChat.ClientSize.Height + 22);
            SetChatScroll(target, "滚到底" + (why == "" ? "" : "·" + why));
            chatStickBottom = true;
            ShowChatJumpHint(false);
            PlaceChatJumpButton();
        }
        catch { }
    }

    /// <summary>滚到某个位置（自己实现，不碰 AutoScroll）</summary>
    void SetChatScroll(int y) { SetChatScroll(y, "?"); }
    /// <summary>滚到某个位置；why = 诊断标签（"谁把它拽走了"）。
    /// 🩸 2026-10-14 爸爸："还是拉不动" —— 滚轮已经通了（日志里位置确实在动），但**有东西把它拽回底部**：
    ///   实测 19:24 上滚到 42953，两秒后又变成 43073（=底部）。这里把"用户已经翻上去了之后，
    ///   还有谁在动滚动位置"记进面板日志，专查这种"拉上去又被弹回"。
    /// </summary>
    void SetChatScroll(int y, string why)
    {
        try
        {
            if (chatContent == null) return;
            int view = Math.Max(0, pnlChat.ClientSize.Height);
            // 🩸 2026-10-14 爸爸：「原来是刚开始的有一段是有问题的，后面是正常的」——**这一段空白就是这里造的**。
            //   启动第一次排版时 pnlChat.ClientSize.Height 还是 **0**（窗口还没真正显示/量出来），
            //   于是"滚到底"被算成 `内容高 - 0 + 22 = 内容高 + 22` —— 比合法上限还多整整一个视口，
            //   画布 Top 一设，**整块画布落到内容外面**（开场那一屏是空的）；而上限是"视口一高就变"的，
            //   窗口真显示出来以后若没有新消息触发重排，这个非法位置**再也没人夹**，
            //   必须自己往上滚过那一屏（≈一个视口高）才"恢复正常"。
            //   修法：视口还没量出来（<=0）时**一个字都不写** —— 宁可不动，也不写脏值。
            if (view <= 0) return;
            int max = Math.Max(0, chatContent.Height - view + 22);
            int clamped = Math.Max(0, Math.Min(y, max));
            // 🛡 2026-10-14 爸爸第三次说"拉不动"：加一道**保险** ——
            //   只要用户自己往上翻过（chatUserScrolledUp），**程序自己**发起的"滚到底"一律不执行；
            //   只有"用户主动"的动作（滚轮 / 拖滚动条 / 点「↓ 最新」）才允许动位置。
            //   这样上面哪条路径想把他拽回去都拽不动；想回最新一条就点「↓ 最新」。
            bool userAction = (why == "滚轮") || (why == "滚动条") || (why != null && why.StartsWith("按钮"));
            // 🩸 但这道保险以前是**在夹取之前 return** —— 于是只要内容变矮（整排重排 / 400 条窗口
            //   滚掉最老那一条），旧位置就被"合法上限"甩在外面，而重排走的是"整排·原位"这条
            //   非用户动作的路，正好被这道保险拦住 → **位置永远回不到内容里**（又是那一段空白）。
            //   现在改为：保险只拦"要不要滚到底"，**夹取照样做**（非法位置必须收回范围内）。
            if (!userAction && chatUserScrolledUp && clamped >= max - 2)
            {
                if (y > max) ApplyChatScroll(clamped, why, y, max);   // 只夹回来，不改变"用户在翻着看"这件事
                else SyncChatScrollBar();
                return;                        // 用户翻着看 → 程序自己不许把他拽回底部
            }
            ApplyChatScroll(clamped, why, y, max);
        }
        catch { }
    }

    /// <summary>真正落位置（唯一出口）。要的位置超过上限时记一笔日志 —— 这种"夹回"以后再出现一眼就能看见。</summary>
    void ApplyChatScroll(int val, string why, int asked, int max)
    {
        try
        {
            if (asked > max && chatClampLogs < 40)
            {
                chatClampLogs++;
                LogLine("[对话页/滚动夹回 #" + chatClampLogs + "] 要=" + asked + " 合法上限=" + max
                    + " 落在=" + val + " 原因=" + why);
            }
            chatScrollY = val;
            chatContent.Top = -chatScrollY;
            SyncChatScrollBar();
        }
        catch { }
    }
    static int chatClampLogs = 0;

    // ================= 📜 真正能拖的滚动条（2026-10-14 新增） =================
    // 爸爸一直说"拉不动"：这一页以前**根本没有滚动条**（滚 = 程序自己移画布），想拖也没得拖。
    // 现在右侧给一条真的 VScrollBar：拖滑块 / 点空白 / 上下箭头都能滚，还能一眼看出自己在历史的哪个位置。
    VScrollBar chatScrollBar = null;
    bool chatScrollBarSyncing = false;      // 程序自己在改 Value 时别再触发一次滚动（防回声）

    void BuildChatScrollBar(Control host)
    {
        try
        {
            chatScrollBar = new VScrollBar();
            chatScrollBar.Dock = DockStyle.Right;
            chatScrollBar.Width = 16;
            chatScrollBar.Minimum = 0;
            chatScrollBar.SmallChange = 60;
            chatScrollBar.TabStop = false;
            chatScrollBar.ValueChanged += delegate
            {
                if (chatScrollBarSyncing) return;
                SetChatScroll(chatScrollBar.Value, "滚动条");
                AfterUserScroll();
            };
            host.Controls.Add(chatScrollBar);
            chatScrollBar.BringToFront();
        }
        catch { }
    }

    /// 排到下一次消息循环再同步一次滚动条（布局刚跑完、可见性刚变化时用）
    void SafeBeginInvokeSync()
    {
        try
        {
            if (pnlChat == null || !pnlChat.IsHandleCreated) { SyncChatScrollBar(); return; }
            pnlChat.BeginInvoke((MethodInvoker)delegate { try { SyncChatScrollBar(); } catch { } });
        }
        catch { try { SyncChatScrollBar(); } catch { } }
    }

    /// 把滚动条的范围/滑块位置跟当前状态对齐（只读同步，不会反过来再滚一次）
    void SyncChatScrollBar()
    {
        try
        {
            if (chatScrollBar == null || chatScrollBar.IsDisposed) return;
            int view = Math.Max(0, pnlChat.ClientSize.Height);
            int max = Math.Max(0, ChatContentHeight() - view + 22);
            chatScrollBarSyncing = true;
            chatScrollBar.Visible = max > 0;
            if (max > 0)
            {
                chatScrollBar.Maximum = max + view - 1;      // WinForms：可用 Value 上限 = Maximum - LargeChange + 1
                chatScrollBar.LargeChange = Math.Max(1, view);
                chatScrollBar.SmallChange = Math.Max(60, view / 3);
                int v = Math.Max(0, Math.Min(chatScrollY, chatScrollBar.Maximum - chatScrollBar.LargeChange + 1));
                if (chatScrollBar.Value != v) chatScrollBar.Value = v;
            }
            chatScrollBarSyncing = false;
        }
        catch { chatScrollBarSyncing = false; }
    }

    /// <summary>滚轮：往里滚看更新的内容（delta&gt;0 = 往下看）</summary>
    internal void ScrollChatBy(int delta)
    {
        try
        {
            SetChatScroll(chatScrollY + delta, "滚轮");
            AfterUserScroll();
        }
        catch { }
    }

    // ================= 🖱 对话区的滚轮（2026-10-14 新增） =================
    /// <summary>🩸 2026-10-14 爸爸：「一次翻太多了」——真病根在这里。
    ///   WinForms 的滚轮事件**没标记 Handled 就会继续往父控件传**，而父链
    ///   （对话面板 → TabPage → TabControl → 窗体）**每一层都挂着同一个转发** →
    ///   一格滚轮被处理 **5 次**：49×5 = 245px（实测面板日志：落在气泡上 49、落在页面空白上 245）。
    ///   标记之后一格就只滚一次（= 视口的 1/8，爸爸定的那个手感）。</summary>
    static void MarkWheelHandled(MouseEventArgs e)
    {
        try
        {
            HandledMouseEventArgs he = e as HandledMouseEventArgs;
            if (he != null) he.Handled = true;
        }
        catch { }
    }
    /// <summary>滚轮（控件级入口）：滚轮消息真的落到对话页里某个控件身上时走这里。
    /// 和 OnChatWheel 的区别：**不再做命中判断** —— 消息既然送到了对话页的控件，就是要滚这一页。
    /// delta&gt;0 = 往下（看更新的）。</summary>
    internal void ChatWheelFromControl(int delta)
    {
        try
        {
            if (chatView != "chat" || pnlChat == null || !pnlChat.Visible) return;
            if (pnlChat.ClientSize.Width <= 0 || pnlChat.ClientSize.Height <= 0) return;
            Point mp = pnlChat.PointToClient(Cursor.Position);
            TextBox tall = null;
            if (mp.X >= 0 && mp.Y >= 0 && mp.X < pnlChat.ClientSize.Width && mp.Y < pnlChat.ClientSize.Height) tall = TallBubbleAt(mp);
            // 🩸 2026-10-14 爸爸：「还有划不动的部分」——**以前这里是反的**：
            //   只要光标压在"超长到自带滚动条"的气泡上，就先把**气泡里面**滚，整页一动不动；
            //   而一个高气泡内部能滚好几屏 → 他正好把光标停在那几个气泡上时，怎么滚都不动，
            //   把光标挪开（"滑动到开始能动的部分"）才恢复正常。
            //   现在改成**整页优先**：这一页还能往这个方向滚，就滚整页；
            //   只有整页已经到头（最上/最下）时，才把滚轮让给光标底下那个气泡内部
            //   （正好用来读被封顶截长的那一条）。
            if (tall != null && !ChatPageCanScroll(delta) && ScrollBubbleInside(tall, delta))
            {
                LogWheelInnerScroll(tall);
                return;
            }
            ScrollChatBy(StepForWheel(delta));
        }
        catch { }
    }

    /// <summary>这一页还能不能往 delta 的方向滚（delta&gt;0 = 往下、看更新的）。</summary>
    bool ChatPageCanScroll(int delta)
    {
        try
        {
            int max = ChatMaxScroll();
            return delta < 0 ? chatScrollY > 0 : chatScrollY < max;
        }
        catch { return true; }
    }

    /// <summary>合法滚动上限（都从这一处取，别再各算一遍）。</summary>
    int ChatMaxScroll()
    {
        try
        {
            if (chatContent == null) return 0;
            int view = Math.Max(0, pnlChat.ClientSize.Height);
            if (view <= 0) return 0;
            return Math.Max(0, ChatContentHeight() - view + 22);
        }
        catch { return 0; }
    }

    /// <summary>"滚轮被让给气泡内部"记一笔（少见，但正是"划不动"的现场，记着好查）。</summary>
    void LogWheelInnerScroll(TextBox tb)
    {
        try
        {
            if (chatWheelInnerLogs >= 20) return;
            chatWheelInnerLogs++;
            LogLine("[对话页/滚轮] 整页已到头（位置=" + chatScrollY + "/" + ChatMaxScroll()
                + "）→ 让给气泡内部滚（气泡高=" + (tb == null ? -1 : tb.Height) + "） #[第" + chatWheelInnerLogs + "次]");
        }
        catch { }
    }
    static int chatWheelInnerLogs = 0;

    /// <summary>给对话页里**除消息区以外**的所有控件挂滚轮转发（消息区自己那份已经挂过了，别挂两遍会滚两次）。
    /// 为什么要挂这么多：滚轮只送到有焦点的控件，谁知道用户点过哪个按钮。</summary>
    void HookChatPageWheel(Control c, int depth)
    {
        try
        {
            if (c == null || depth > 8) return;
            if (!IsInsideChatArea(c) && !chatWheelHooked.Contains(c))
            {
                chatWheelHooked.Add(c);
                c.MouseWheel += delegate (object s2, MouseEventArgs e2) { ChatWheelFromControl(-e2.Delta); MarkWheelHandled(e2); };
            }
            foreach (Control ch in c.Controls) HookChatPageWheel(ch, depth + 1);
        }
        catch { }
    }

    /// 这个控件在不在消息区（pnlChat 及其子孙）里
    bool IsInsideChatArea(Control c)
    {
        try
        {
            Control x = c;
            int guard = 0;
            while (x != null && guard++ < 12) { if (x == pnlChat) return true; x = x.Parent; }
        }
        catch { }
        return false;
    }

    /// <summary>滚轮消息真的进来时：判断该不该滚对话区。
    /// 🩸 2026-10-14 第二版（爸爸："好像还是滚动不了"）—— 第一版只按**光标坐标**判断，
    ///   实测在真机上一条都没接住（坐标空间对不上，探针里量不出来）。现在改成**按消息送达的窗口句柄**
    ///   判断，这才是可靠依据（Windows 把 WM_MOUSEWHEEL 发到哪个控件，m.HWnd 就是哪个控件）：
    ///     ① 消息送到对话区里的任何控件（气泡/画布/面板）→ 滚；
    ///     ② 消息送到"用不上滚轮"的输入框 → 也滚（滚轮路由关掉时，轮子只会到有焦点的控件）；
    ///     ③ 光标确实在对话区矩形里 → 也滚（兜底，覆盖①"消息被别的控件拿走"的少数情况）。
    ///   这样不管"悬停滚动"那个系统设置开没开，都能滚。
    /// </summary>
    internal bool OnChatWheel(long wParam, long lParam, IntPtr hwnd)
    {
        try
        {
            if (chatView != "chat" || pnlChat == null || !pnlChat.Visible) return false;
            if (!pnlChat.IsHandleCreated || pnlChat.ClientSize.Width <= 0 || pnlChat.ClientSize.Height <= 0) return false;

            int delta = (int)(short)((wParam >> 16) & 0xFFFF);        // 有符号：+120 = 往上（看更早的）
            int sx = (int)(short)(lParam & 0xFFFF);
            int sy = (int)(short)((lParam >> 16) & 0xFFFF);
            Point p = pnlChat.PointToClient(new Point(sx, sy));
            bool inRect = (p.X >= 0 && p.Y >= 0 && p.X < pnlChat.ClientSize.Width && p.Y < pnlChat.ClientSize.Height);

            Control src = null;
            try { src = Control.FromHandle(hwnd); } catch { }
            bool inTree = false;
            try
            {
                Control c = src;
                while (c != null) { if (c == pnlChat) { inTree = true; break; } c = c.Parent; }
            }
            catch { }
            bool onInput = (src != null && src == tbChatInput);
            bool hit = inTree || onInput || inRect;


            if (!hit) return false;

            // 🩸 2026-10-14「还有划不动的部分」：这段以前也是**先滚气泡内部、整页不动**，
            //   改成跟控件级入口同一套规则 → **整页优先**，整页到头了才让气泡内部滚（见 ChatWheelFromControl）。
            TextBox tall = TallBubbleAt(p);
            if (tall != null && !ChatPageCanScroll(-delta) && ScrollBubbleInside(tall, -delta))
            {
                LogWheelInnerScroll(tall);
                return true;
            }

            ScrollChatBy(StepForWheel(-delta));
            return true;      // 吃掉：别让别的控件（输入框等）也跟着滚
        }
        catch { return false; }
    }

    /// 光标位置（对话面板坐标）底下那条"自带竖向滚动条"的气泡，没有就返回 null
    TextBox TallBubbleAt(Point pnlPoint)
    {
        try
        {
            if (chatContent == null) return null;
            Point q = chatContent.PointToClient(pnlChat.PointToScreen(pnlPoint));
            Control c = chatContent.GetChildAtPoint(q);
            TextBox tb = c as TextBox;
            if (tb != null && tb.ScrollBars == ScrollBars.Vertical) return tb;
        }
        catch { }
        return null;
    }

    /// 让只读气泡自己滚（它拿不到焦点，滚轮到不了它）。
    /// 直接复用 console.cs 里那套 EM_* helper（SendMessage / FirstVisibleLine / EM_LINESCROLL），
    /// **不要再声明一遍 SendMessage** —— 同一个 partial class 里重复声明会直接编译失败。
    /// 返回 false = 已经滚到那一头了，交给整页滚。
    static bool ScrollBubbleInside(TextBox tb, int delta)
    {
        try
        {
            if (tb == null || !tb.IsHandleCreated) return false;
            const int EM_GETLINECOUNT = 0x00BA;
            int first = FirstVisibleLine(tb);
            int total = (int)SendMessage(tb.Handle, EM_GETLINECOUNT, IntPtr.Zero, IntPtr.Zero);
            int visible = Math.Max(1, tb.ClientSize.Height / Math.Max(1, tb.Font.Height));
            bool down = delta > 0;
            if (down && first + visible >= total) return false;      // 已经在底 → 让整页滚
            if (!down && first <= 0) return false;                   // 已经在顶 → 让整页滚
            int steps = Math.Max(1, Math.Abs(delta) / 40) * (down ? 1 : -1);
            SendMessage(tb.Handle, EM_LINESCROLL, IntPtr.Zero, (IntPtr)steps);
            return true;
        }
        catch { return false; }
    }

    // ================= 🩺 临时输入探针（2026-10-14 爸爸："还是不行啊"）=================
    //  只**记录**、绝不改行为：把他滚的那一下到底送到哪个控件、发的是什么消息、增量多少，
    //  原样写进面板日志（最多 80 条，记完自停）。定位完就删掉。
    //  为什么需要它：滚轮、触摸板两指滑、触摸鼠标表面滑、拖拽，走的是**完全不同的消息**，
    //  光靠猜已经错两次了。
    sealed class InputProbeFilter : System.Windows.Forms.IMessageFilter
    {
        public static CyberConsole Target;
        public bool PreFilterMessage(ref Message m)
        {
            CyberConsole t = Target;
            if (t == null) return false;
            try { t.LogInputProbe((int)m.Msg, m.HWnd, (long)m.WParam, (long)m.LParam); } catch { }
            return false;                     // 只观察，绝不拦截
        }
    }
    static bool inputProbeAdded = false;
    static int inputProbeCount = 0;

    internal void LogInputProbe(int msg, IntPtr hwnd, long wParam, long lParam)
    {
        try
        {
            // 只记"跟滚动/拖拽有关"的那些，别把鼠标移动刷屏
            // （2026-10-14：鼠标移动已经问清了"滚轮送到谁身上"，从现在起只留真正跟滚动有关的事件）
            bool interesting =
                msg == 0x020A ||          // WM_MOUSEWHEEL 滚轮
                msg == 0x020E ||          // WM_MOUSEHWHEEL 横向滚轮
                msg == 0x0119 ||          // WM_GESTURE 触摸手势
                msg == 0x0240 ||          // WM_TOUCH 触摸
                msg == 0x0201 ||          // WM_LBUTTONDOWN（拖滚动条）
                msg == 0x0202 ||          // WM_LBUTTONUP
                msg == 0x0115;            // WM_VSCROLL
            if (!interesting) return;
            if (inputProbeCount >= 120) return;
            inputProbeCount++;
            string who = "?";
            try
            {
                Control c = Control.FromHandle(hwnd);
                int guard = 0;
                while (c != null && guard++ < 6) { who += c.GetType().Name + (c == pnlChat ? "(对话面板)" : "") + "<"; c = c.Parent; }
            }
            catch { }
            string extra = "";
            if (msg == 0x020A || msg == 0x020E) extra = " delta=" + (int)(short)((wParam >> 16) & 0xFFFF);
            if (msg == 0x0115) extra = " vscrollCode=" + ((long)wParam & 0xFFFF);
            LogLine("[对话页/输入诊断 #" + inputProbeCount + "] msg=0x" + msg.ToString("X4") + extra
                + " 送到=" + who + " 面板里?=" + IsInsideChatArea(Control.FromHandle(hwnd) ?? pnlChat)
                + " 位置=" + chatScrollY + "/" + Math.Max(0, ChatContentHeight() - pnlChat.ClientSize.Height + 22)
                + " 视口高=" + pnlChat.ClientSize.Height + " 翻着看?=" + chatUserScrolledUp
                + " 加速=" + chatWheelBurst + "x");
        }
        catch { }
    }

    /// <summary>用户自己滚过之后：判断还要不要跟着最新一条走，顺手开关「↓ 最新」</summary>
    void AfterUserScroll()
    {
        chatStickBottom = ChatAtBottomNow();
        chatUserScrolledUp = !chatStickBottom;      // 只有"真往上翻过"才让整排不再强行跟到底
        ShowChatJumpHint(!chatStickBottom);
        PlaceChatJumpButton();
    }

    void ShowChatJumpHint(bool show)
    {
        try
        {
            if (btnChatJumpLatest == null) return;
            if (btnChatJumpLatest.Visible != show) btnChatJumpLatest.Visible = show;
            chatJumpVisible = show;
        }
        catch { }
    }

    /// <summary>把「↓ 最新」摆到视口右下角（它是 pnlChat 的子控件，pnlChat 自己不滚，所以坐标固定）</summary>
    void PlaceChatJumpButton()
    {
        try
        {
            if (btnChatJumpLatest == null) return;
            int w = pnlChat.ClientSize.Width > 0 ? pnlChat.ClientSize.Width : 800;
            int h = pnlChat.ClientSize.Height > 0 ? pnlChat.ClientSize.Height : 400;
            int x = Math.Max(6, w - btnChatJumpLatest.Width - 26);
            int yy = Math.Max(6, h - btnChatJumpLatest.Height - 16);
            btnChatJumpLatest.SetBounds(x, yy, btnChatJumpLatest.Width, btnChatJumpLatest.Height);
            btnChatJumpLatest.BringToFront();
        }
        catch { }
    }

    /// 对话视图一共重排过几次（自测用：没人说话、也没滚动条抖动时，它不该一直涨）
    public int ChatRenderCount() { return chatRenderCount; }
    /// 上一次重排的签名明细（排查"为什么又重排了"用）
    public string ChatLastSig() { return chatLastSig; }
    /// 当前滚动位置 / 内容高度 / 视口高度 / 是否贴底（自测排查用）
    public string ChatScrollInfo()
    {
        try
        {
            int contentH = ChatContentHeight();
            int view = pnlChat.ClientSize.Height;
            int max = Math.Max(0, contentH - view + 22);
            return "pos=" + chatScrollY + " content=" + contentH + " view=" + view + " max=" + max
                + " stick=" + chatStickBottom + " atBottom=" + ChatAtBottomNow()
                + " canvasTop=" + (chatContent == null ? "(null)" : chatContent.Top.ToString())
                + " cards=" + chatMsgControls
                + " lastBubble=" + (chatLastBubble == null ? "(null)" : chatLastBubble.Bottom.ToString());
        }
        catch (Exception e) { return "err:" + e.Message; }
    }
    /// 现在是不是贴着底部看（自测用）
    public bool ChatAtBottomNow()
    {
        try
        {
            int max = Math.Max(0, ChatContentHeight() - pnlChat.ClientSize.Height + 22);
            return chatScrollY >= max - 12;
        }
        catch { return false; }
    }
    /// 把对话区滚到某个位置（自测用：模拟"往上翻"）
    public void ChatScrollToForTest(int pos) { SetChatScroll(pos); }

    /// 气泡正文的高度：按宽度量文字，上下留点内边距；超过 CHAT_BUBBLE_MAX_H 就封顶
    /// （封顶的那些气泡会自己带一条竖向滚动条 —— 见上面的 ScrollBars.Vertical）
    /// 🩸 2026-10-14：**必须跟渲染用同一个 Font**（见 AddChatBubble 里的注释），并且多留半行余量。
    static int MeasureChatBubble(string text, int width, Font f)
    {
        try
        {
            if (string.IsNullOrEmpty(text)) return 30;
            if (f == null) f = new Font("Microsoft YaHei UI", 10f);
            var size = TextRenderer.MeasureText(text, f, new Size(Math.Max(120, width), int.MaxValue), TextFormatFlags.WordBreak | TextFormatFlags.TextBoxControl);
            int h = size.Height + Math.Max(8, f.Height / 2) + 8;      // 半行余量：宁可多两像素，也不许切字
            return Math.Max(30, Math.Min(h, CHAT_BUBBLE_MAX_H));
        }
        catch { return 60; }
    }
    static int MeasureChatBubble(string text, int width) { return MeasureChatBubble(text, width, null); }

    /// 换行符统一成 \r\n（渲染和量高度必须看到同一份文本，否则会差出一行 —— 就是"显示不全"）
    static string NormalizeChatText(string s)
    {
        if (string.IsNullOrEmpty(s)) return "";
        return s.Replace("\r\n", "\n").Replace("\r", "\n").Replace("\n", "\r\n");
    }

    /// 两色按比例混（t=0 → a，t=1 → b）
    static Color MixColor(Color a, Color b, double t)
    {
        if (t < 0) t = 0; if (t > 1) t = 1;
        return Color.FromArgb(
            (int)Math.Round(a.R + (b.R - a.R) * t),
            (int)Math.Round(a.G + (b.G - a.G) * t),
            (int)Math.Round(a.B + (b.B - a.B) * t));
    }
    /// 感知亮度（决定气泡里的字用白还是用深色 —— 浅色主题下气泡是浅的，再写白字就看不清了）
    static int LumColor(Color c) { return (int)(0.299 * c.R + 0.587 * c.G + 0.114 * c.B); }

    /// 「复制」半隐藏：露出来（并且把上一条露着的收回去）
    void ChatCopyHoverIn(Button cp)
    {
        try
        {
            if (chatCopyHideTimer != null) chatCopyHideTimer.Stop();
            if (chatCopyHover != null && chatCopyHover != cp) { try { chatCopyHover.Visible = false; } catch { } }
            chatCopyHover = cp;
            if (cp != null && !cp.IsDisposed) { cp.Visible = true; cp.BringToFront(); }
        }
        catch { }
    }

    /// 「复制」半隐藏：鼠标离开后过 0.4 秒再收回去（留出"从气泡划到按钮上"的时间，不然会闪）
    void ChatCopyHoverOut(Button cp)
    {
        try
        {
            if (chatCopyHideTimer == null)
            {
                chatCopyHideTimer = new Timer();
                chatCopyHideTimer.Interval = 400;
                chatCopyHideTimer.Tick += delegate
                {
                    try
                    {
                        chatCopyHideTimer.Stop();
                        if (chatCopyHover != null) { try { chatCopyHover.Visible = false; } catch { } chatCopyHover = null; }
                    }
                    catch { }
                };
            }
            chatCopyHideTimer.Stop();
            chatCopyHideTimer.Start();
        }
        catch { }
    }
    const int CHAT_BUBBLE_MAX_H = 520;      // 单个气泡最高这么多（再高就内部滚动，别把整页撑成一条）

    // ---- 自测钩子（UITEST7 用：验证"贴着底自动跟、翻上去不动、新消息一点一点往上滚"）----
    /// 对话区里已经建好的消息卡片数量
    public int ChatMsgControlsForTest() { return chatMsgControls; }
    /// 对话区当前滚动位置（像素）
    public int ChatScrollPosForTest()
    {
        try { return chatScrollY; } catch { return -1; }
    }
    /// 是不是贴着最新一条看（自测用）
    public bool ChatStickForTest() { return chatStickBottom; }
    /// 「↓ 最新」现在露着没有
    public bool ChatJumpShownForTest() { try { return btnChatJumpLatest != null && btnChatJumpLatest.Visible; } catch { return false; } }
    /// 模拟"用户往上翻"（自测里没法真用鼠标滚）
    public void ChatUserScrollUpForTest(int pos) { try { ChatScrollToForTest(pos); AfterUserScroll(); } catch { } }
    /// 「↓ 最新」按钮（自测里点它）
    public Button ChatJumpButtonForTest() { return btnChatJumpLatest; }
    /// 自测用：走真的"发送"路径（和回车键/发送按钮同一条）
    public void ChatSendForTest() { SendChat(tbChatInput == null ? "" : tbChatInput.Text); }
    /// 自测用：强制重排任务记录视图（不走签名早退）
    public void RefreshTasksForTest() { chatTaskSig = ""; RefreshTasks(true); }
    /// 自测用：任务记录正文（空 = 真 bug）
    public string ChatTasksTextForTest() { try { return rtTasksBox == null ? "(no box)" : rtTasksBox.Text; } catch { return "(err)"; } }
    /// 自测用：任务记录那个下拉框
    public ComboBox ChatTaskGroupCombo() { return cmbTaskGroup; }

    // ================= 2026-10-14 新增自测钩子（滚轮 / 不裁字 / 无框 / 半隐藏「复制」） =================
    /// 自测用：模拟一次滚轮（delta>0 = 往里翻看更早的）。wParam/lParam 按真实 WM_MOUSEWHEEL 拼，
    /// 光标落在对话区正中，"消息送达的窗口"给成对话面板本身 —— 走的就是正式那条路（OnChatWheel）。
    public bool ChatWheelForTest(int delta) { return ChatWheelForTestAt(delta, true); }
    /// 自测用：模拟"滚轮消息被输入框拿走"（滚轮路由关掉时就是这种情况）
    public bool ChatWheelOnInputForTest(int delta) { return ChatWheelForTestAt(delta, false); }
    /// 自测用：滚动条本体 + 直接驱动它（等价于"用户拖滑块"）
    public VScrollBar ChatScrollBarForTest() { return chatScrollBar; }
    public bool ChatScrollBarVisibleForTest() { try { return chatScrollBar != null && chatScrollBar.Visible; } catch { return false; } }
    public string ChatScrollBarInfoForTest()
    {
        try
        {
            if (chatScrollBar == null) return "(null)";
            return "visible=" + chatScrollBar.Visible + " min=" + chatScrollBar.Minimum + " max=" + chatScrollBar.Maximum
                + " value=" + chatScrollBar.Value + " large=" + chatScrollBar.LargeChange + " bounds=" + chatScrollBar.Bounds;
        }
        catch (Exception e) { return "err:" + e.Message; }
    }
    /// 自测用：模拟用户**拖滚动条**到某个位置（走 ValueChanged，就是拖动的效果）
    public void ChatDragScrollBarForTest(int v)
    {
        try
        {
            if (chatScrollBar == null) return;
            int cap = Math.Max(0, chatScrollBar.Maximum - chatScrollBar.LargeChange + 1);
            chatScrollBar.Value = Math.Max(0, Math.Min(v, cap));
        }
        catch { }
    }

    /// 自测用：走**控件级**那条路（真机上滚轮就是这么来的 —— 直接送到有焦点的控件）
    public void ChatWheelFromControlForTest(int delta) { ChatWheelFromControl(delta); }

    /// 自测用：给**某个具体控件**发一条真的 WM_MOUSEWHEEL（走它的 WndProc → 它自己的滚轮处理器）。
    /// 🩸 2026-10-14 爸爸：「刚才好了，现在又不行了」——真机滚轮只送给**有焦点的那个控件**，
    ///    所以"哪些控件挂着转发"直接决定它灵不灵。这个钩子就是用来逐一点名验证的：
    ///    body（气泡）/ copy（复制按钮）/ jump（↓ 最新）/ input（输入框）/ area（面板本身）。
    public bool ChatSendWheelToForTest(string which, int delta)
    {
        try
        {
            IntPtr h = IntPtr.Zero;
            string w = (which ?? "").Trim().ToLower();
            if (w == "input") { if (tbChatInput != null) h = tbChatInput.Handle; }
            else if (w == "area") h = pnlChat.Handle;
            else if (w == "jump") { if (btnChatJumpLatest != null) h = btnChatJumpLatest.Handle; }
            else if (chatContent != null)
            {
                foreach (Control c in chatContent.Controls)
                {
                    if (w == "copy") { Button b = c as Button; if (b != null && b.Text == "复制") { h = b.Handle; break; } }
                    else { TextBox t = c as TextBox; if (t != null) { h = t.Handle; break; } }
                }
            }
            if (h == IntPtr.Zero) return false;
            // WM_MOUSEWHEEL=0x020A；wParam 高字是增量，lParam（屏幕坐标）这里用不上（她不做坐标判断）
            SendMessage(h, 0x020A, (IntPtr)(delta << 16), IntPtr.Zero);
            return true;
        }
        catch { return false; }
    }
    /// 自测用：现在一共挂了多少个控件的滚轮转发
    public int ChatWheelHookCountForTest() { try { return chatWheelHooked.Count; } catch { return -1; } }
    bool ChatWheelForTestAt(int delta, bool toPanel)
    {
        try
        {
            int cx = Math.Max(1, pnlChat.ClientSize.Width / 2);
            int cy = Math.Max(1, pnlChat.ClientSize.Height / 2);
            Point sp = pnlChat.PointToScreen(new Point(cx, cy));
            long wp = ((long)(ushort)(short)delta) << 16;
            long lp = ((long)(ushort)(short)sp.X) | (((long)(ushort)(short)sp.Y) << 16);
            IntPtr h = toPanel ? pnlChat.Handle : (tbChatInput == null ? pnlChat.Handle : tbChatInput.Handle);
            return OnChatWheel(wp, lp, h);
        }
        catch { return false; }
    }
    /// 自测用：对话区里的气泡清单 → "left,right,width,height,R-G-B,scrollbars,text"
    public string[] ChatBubblesForTest()
    {
        var res = new List<string>();
        try
        {
            if (chatContent == null) return res.ToArray();
            foreach (Control c in chatContent.Controls)
            {
                TextBox tb = c as TextBox;
                if (tb == null) continue;
                res.Add(tb.Left + "," + tb.Right + "," + tb.Width + "," + tb.Height + ","
                    + tb.BackColor.R + "-" + tb.BackColor.G + "-" + tb.BackColor.B + "," + tb.ScrollBars
                    + "," + (tb.Tag == null ? "?" : tb.Tag.ToString())
                    + "," + tb.Text.Replace("\r\n", "\\n"));
            }
        }
        catch { }
        return res.ToArray();
    }
    /// 自测用：第 i 条气泡内部当前顶行（0 = 没滚过）——验证"整页到头了才让气泡内部滚"这条分支真的在动
    public int ChatBubbleFirstLineForTest(int i)
    {
        try
        {
            if (chatContent == null) return -1;
            int n = 0;
            foreach (Control c in chatContent.Controls)
            {
                TextBox tb = c as TextBox;
                if (tb == null) continue;
                if (n == i) return FirstVisibleLine(tb);
                n++;
            }
        }
        catch { }
        return -1;
    }
    /// 自测用：画布宽度 vs 面板宽度（验证靠右的消息没被父控件裁掉）
    public string ChatCanvasForTest()
    {
        try { return "panelW=" + pnlChat.ClientSize.Width + " canvasW=" + (chatContent == null ? -1 : chatContent.Width); }
        catch (Exception e) { return "err:" + e.Message; }
    }
    /// 自测用：露在外面的「复制」按钮数 / 总数（"半隐藏"= 平时 0/n）
    public string ChatCopyButtonsForTest()
    {
        int vis = 0, all = 0;
        try
        {
            if (chatContent == null) return "0/0";
            foreach (Control c in chatContent.Controls)
            {
                Button b = c as Button;
                if (b == null || b.Text != "复制") continue;
                all++;
                if (b.Visible) vis++;
            }
        }
        catch { }
        return vis + "/" + all;
    }
    /// 自测用：模拟"鼠标停在第 i 条气泡上"（走悬停那条路，不真动鼠标）
    public bool ChatHoverBubbleForTest(int i)
    {
        try
        {
            int n = 0;
            foreach (Control c in chatContent.Controls)
            {
                TextBox tb = c as TextBox;
                if (tb == null) continue;
                if (n == i)
                {
                    Button b = CopyButtonOf(tb);
                    if (b == null) return false;
                    ChatCopyHoverIn(b);
                    return b.Visible;
                }
                n++;
            }
        }
        catch { }
        return false;
    }
    /// 某条气泡下沿挂着的那个「复制」（没有就 null）
    Button CopyButtonOf(Control body)
    {
        try
        {
            if (chatContent == null || body == null) return null;
            foreach (Control c in chatContent.Controls)
            {
                Button b = c as Button;
                if (b == null || b.Text != "复制") continue;
                if (b.Left >= body.Left - 6 && b.Left <= body.Right + 6 && b.Top >= body.Bottom && b.Top <= body.Bottom + 40) return b;
            }
        }
        catch { }
        return null;
    }

    /// UITEST7 用：把对话记录指向一个**临时**目录（默认是 data\console_chat，真实那份一点不碰）
    static string chatDirOverride = "";
    public void SetConsoleChatDirForTest(string dir) { chatDirOverride = dir == null ? "" : dir; }

    /// 任务记录视图（在同一页里）：按通道筛选 + 只看失败
    void RefreshTasks(bool rebuild)
    {
        try
        {
            string dir = PersonaDir();
            var files = new List<string>();
            try { foreach (string f in Directory.GetFiles(dir, "tasks_*.md")) files.Add(f); } catch { }
            files.Sort(delegate (string a, string b) { return File.GetLastWriteTime(b).CompareTo(File.GetLastWriteTime(a)); });

            var items = new List<string>();
            var keys = new List<string>();
            int total = 0, fails = 0;
            foreach (string f in files)
            {
                string key = Path.GetFileNameWithoutExtension(f).Substring("tasks_".Length);
                var rows = ReadTaskRows(f);
                total += rows.Count;
                foreach (string[] r in rows) if (r[4].StartsWith("❌") || r[4].StartsWith("⚠")) fails++;
                string label = key == "console" ? "控制台对话" : (key == "dm" ? "私聊" : "群 " + key);
                string nm = (key == "console" || key == "dm") ? "" : GroupNameOf(key);
                if (nm != "") label += "（" + nm + "）";
                items.Add(label + " · " + rows.Count + " 件");
                keys.Add(key);
            }
            items.Insert(0, "全部（共 " + total + " 件，失败/部分 " + fails + " 件）");
            keys.Insert(0, "*");

            if (cmbTaskGroup != null)
            {
                string sig = string.Join("|", items.ToArray());
                if (rebuild || cmbTaskGroup.Items.Count != items.Count || cmbTaskGroup.Tag as string != sig)
                {
                    int keep = Math.Max(0, cmbTaskGroup.SelectedIndex);
                    cmbTaskGroup.Tag = sig;
                    cmbTaskGroup.BeginUpdate();
                    cmbTaskGroup.Items.Clear();
                    foreach (string it in items) cmbTaskGroup.Items.Add(it);
                    cmbTaskGroup.EndUpdate();
                    cmbTaskGroup.SelectedIndex = keep < items.Count ? keep : 0;
                }
            }
            string selKey = "*";
            int si = cmbTaskGroup == null ? 0 : cmbTaskGroup.SelectedIndex;
            if (si > 0 && si < keys.Count) selKey = keys[si];
            bool failOnly = chkTaskFail != null && chkTaskFail.Checked;

            var sb = new StringBuilder();
            int shown = 0;
            sb.Append("══════ ").Append(selKey == "*" ? "全部通道" : selKey).Append(" 的任务记录")
              .Append(failOnly ? "（只看失败/部分完成）" : "").Append(" ══════\r\n");
            sb.Append("她**真的做过**的事（同一份数据也喂给她当记忆）：时间 / 谁要求的 / 做了什么 / 产物证据 / 结果。\r\n");
            sb.Append("控制台对话里派的活也在里面（「控制台对话」那一组）。\r\n\r\n");
            foreach (string f in files)
            {
                string key = Path.GetFileNameWithoutExtension(f).Substring("tasks_".Length);
                if (selKey != "*" && key != selKey) continue;
                var rows = ReadTaskRows(f);
                if (rows.Count == 0) continue;
                rows.Reverse();
                var keep = new List<string[]>();
                foreach (string[] r in rows)
                {
                    bool bad = r[4].StartsWith("❌") || r[4].StartsWith("⚠");
                    if (failOnly && !bad) continue;
                    keep.Add(r);
                }
                if (keep.Count == 0) continue;
                string title = key == "console" ? "控制台对话" : (key == "dm" ? "私聊" : "群 " + key + (GroupNameOf(key) == "" ? "" : "（" + GroupNameOf(key) + "）"));
                sb.Append("──── ").Append(title).Append("（").Append(keep.Count).Append(" 件）────\r\n");
                foreach (string[] r in keep)
                {
                    shown++;
                    sb.Append(r[4]).Append(' ').Append(r[0]).Append("  ").Append(r[2]).Append("\r\n");
                    sb.Append("      要的人：").Append(r[1]);
                    if (r[3] != "" && !r[3].StartsWith("（")) sb.Append("  ｜ 产物：").Append(r[3]);
                    sb.Append("\r\n");
                }
                sb.Append("\r\n");
            }
            if (shown == 0) sb.Append(failOnly ? "（没有失败记录 —— 挺好）\r\n" : "（还没有任务记录）\r\n");
            string body = sb.ToString();
            string vsig = body.Length + ":" + body.GetHashCode().ToString();
            if (rtTasksBox != null && vsig != chatTaskSig) { chatTaskSig = vsig; SetTasksRichText(body); }
        }
        catch (Exception e) { if (rtTasksBox != null) rtTasksBox.Text = "读取任务履历失败：" + e.Message; }
    }

    // ══════════════════════════════════════════════════════════════════════════
    // 任务记录正文的「上色」（2026-10-08 爸爸："额，现在还不是很美观，但是已经能显示了"）
    //   原来是一整块**纯文本**塞进 RichTextBox：没有颜色、没有缩进、标题和正文一样灰，
    //   89 件活糊成一片，不好扫。现在改成 **RTF**：
    //     · ══ 大标题      → 主题强调色 + 加粗
    //     · ──── 通道标题  → 主题强调色
    //     · ✅/❌/⚠ 开头   → 绿 / 红 / 琥珀（"做成没做成"一眼就看出来）
    //     · 「要的人：」「产物：」续行 → 主题次要色（弱化成注释）
    //     · 正文            → 主题正文色
    //   只换"怎么显示"，**一个字都没改**：rtTasksBox.Text 拿到的还是同一份纯文本，
    //   复制、自测、签名比对（chatTaskSig）全都不受影响。
    //   ⚠ 颜色不能写死：主题（config.json 的 panel.theme）有深有浅，所以颜色表是在
    //     生成时**从 Skin 现取**的，换肤之后重新生成一次就跟上了。
    // ══════════════════════════════════════════════════════════════════════════

    /// 把纯文本正文按行上色后写进控件；RTF 万一出错就退回纯文本（宁可丑，绝不能空）
    void SetTasksRichText(string plain)
    {
        if (rtTasksBox == null) return;
        try
        {
            rtTasksBox.Rtf = TasksRtf(plain);
            try { rtTasksBox.SelectionStart = 0; rtTasksBox.SelectionLength = 0; } catch { }
        }
        catch
        {
            try { rtTasksBox.Text = plain; } catch { }
        }
    }

    /// 每行该用哪个颜色（返回颜色表里的序号；0 = 不画）
    static int TaskLineColor(string line, out bool bold)
    {
        bold = false;
        if (line == null || line.Length == 0) return 0;
        if (line.StartsWith("══", StringComparison.Ordinal)) { bold = true; return 2; }   // 大标题
        if (line.StartsWith("────", StringComparison.Ordinal)) return 2;                  // 通道标题
        if (line.StartsWith("❌", StringComparison.Ordinal)) return 5;                    // 失败
        if (line.StartsWith("⚠", StringComparison.Ordinal)) return 6;                    // 部分完成
        if (line.StartsWith("✅", StringComparison.Ordinal)) return 4;                    // 做成
        if (line.StartsWith("（", StringComparison.Ordinal)) return 3;                    // 提示行
        if (line.StartsWith("  ", StringComparison.Ordinal)) return 3;                    // 续行（要的人/产物）
        return 1;                                                                        // 正文
    }

    static string RtfColorItem(Color c) { return "\\red" + c.R + "\\green" + c.G + "\\blue" + c.B + ";"; }

    /// 中文/emoji 必须走 \uNNNN（RTF 的 \u 是**有符号 16 位**，>32767 的要减 65536；
    /// 代理对（有些 emoji）会自然拆成两个 \u，RichEdit 自己会合回去）
    static string RtfEscape(string s)
    {
        var sb = new StringBuilder(s.Length + 24);
        foreach (char ch in s)
        {
            if (ch == '\\') sb.Append("\\\\");
            else if (ch == '{') sb.Append("\\{");
            else if (ch == '}') sb.Append("\\}");
            else if (ch == '\t') sb.Append("\\tab ");
            else if (ch < 0x20 || ch == 0x7f) sb.Append(' ');
            else if (ch < 0x80) sb.Append(ch);
            else
            {
                int v = ch;
                if (v > 32767) v -= 65536;
                sb.Append("\\u").Append(v.ToString()).Append('?');
            }
        }
        return sb.ToString();
    }

    string TasksRtf(string plain)
    {
        Color txt = Skin.TextColor, acc = Skin.AccentColor, sub = Skin.SubColor;
        Color ok = Color.FromArgb(46, 190, 110);
        Color bad = Color.FromArgb(232, 96, 96);
        Color warn = Color.FromArgb(226, 168, 60);

        var sb = new StringBuilder(plain.Length * 3 + 512);
        sb.Append(@"{\rtf1\ansi\ansicpg936\deff0");
        sb.Append(@"{\fonttbl{\f0\fmodern Consolas;}{\f1\fnil\fcharset134 Microsoft YaHei UI;}}");
        sb.Append(@"{\colortbl ;");                       // 第 0 项固定留给"自动色"
        sb.Append(RtfColorItem(txt));                     // 1 正文
        sb.Append(RtfColorItem(acc));                     // 2 标题
        sb.Append(RtfColorItem(sub));                     // 3 次要
        sb.Append(RtfColorItem(ok));                      // 4 ✅
        sb.Append(RtfColorItem(bad));                     // 5 ❌
        sb.Append(RtfColorItem(warn));                    // 6 ⚠
        sb.Append("}");
        // \li 左缩进、\ri 右缩进、\sl276\slmult1 = 行距 1.15 倍（不夹字，看着松快一点）
        sb.Append(@"\viewkind4\uc1\pard\f0\fs19\li170\ri150\sl276\slmult1 ");
        string[] lines = plain.Replace("\r\n", "\n").Replace('\r', '\n').Split('\n');
        for (int i = 0; i < lines.Length; i++)
        {
            if (i > 0) sb.Append(@"\par").Append('\n');
            string ln = lines[i];
            bool bold;
            int ci = TaskLineColor(ln, out bold);
            if (ci == 0 || ln.Length == 0) continue;
            sb.Append(@"\cf").Append(ci).Append(' ');
            if (bold) sb.Append(@"\b ");
            sb.Append(RtfEscape(ln));
            if (bold) sb.Append(@"\b0");
        }
        sb.Append('}');
        return sb.ToString();
    }
}
