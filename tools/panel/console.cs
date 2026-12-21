// 霄 · 桌面控制台（C# WinForms，编译为独立 exe）
// 注意：C# 5 语法（csc 4.0）——不许用 => 表达式体成员、字符串插值、?.、nameof、局部函数
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Text;
using System.Text.RegularExpressions;
using System.Windows.Forms;

public partial class CyberConsole : Form
{
    // ---- 路径 ----
    static string ExeDir = AppDomain.CurrentDomain.BaseDirectory;
    static string Root = ExeDir.TrimEnd('\\');
    static string Data { get { return Path.Combine(Root, "data"); } }
    static string StatusFile { get { return Path.Combine(Data, "status.json"); } }
    static string CmdFile { get { return Path.Combine(Data, "panel_cmd.jsonl"); } }
    static string ControlFile { get { return Path.Combine(Data, "control.json"); } }
    static string LogFile { get { return Path.Combine(Data, "panel_log.txt"); } }
    static string PidFile { get { return Path.Combine(Data, "bot.pid"); } }
    static string CfgFile { get { return Path.Combine(Root, "config.json"); } }
    // 新页签的数据源（由 tools\ocx_report.mjs / tools\selfupgrade_report.mjs 生成）
    static string OcxFile { get { return Path.Combine(Data, "opencodex.json"); } }
    static string SuFile { get { return Path.Combine(Data, "selfupgrade.json"); } }

    static string QQ = "3926794740";

    // ---- 控件 ----
    TabControl tabs = new TabControl();
    Label lblStat = new Label();
    ComboBox cmbGroups = new ComboBox(), cmbMsg = new ComboBox(), cmbMem = new ComboBox();
    TextBox tbNick = new TextBox(), tbCmd = new TextBox(), tbSay = new TextBox();
    Label lblNickAuto = null;                // 「群管理」页：只读显示 NapCat 自动拿到的她的群名片
    // 2026-09-29：对话页改成消息卡片（见 tools\panel\chat.cs），原来的等宽文本框 rtCmd 不再需要
    Button btnCmdRaw = null;                 // 指令台：对话 ↔ 原始日志 切换
    Button btnToBall = new Skin.RoundButton();         // 顶部条：收起成悬浮球
    Label lblCmdHint = new Label();          // 指令台：用法提示
    // 对话页的重绘签名/视图状态都在 tools\panel\chat.cs 里（partial）；这里不再留旧字段
    bool cmdRawMode = false;                 // false = 对话，true = 整条面板日志
    ListView lvGroups = new ListView();
    ListBox lbMsg = new ListBox();
    TextBox tbGlobalMem = new TextBox(), tbGroupMem = new TextBox(), tbGAdd = new TextBox(), tbLAdd = new TextBox(), tbPerson = new TextBox();
    NumericUpDown numCap = new NumericUpDown(), numCool = new NumericUpDown(), numDMin = new NumericUpDown(), numDMax = new NumericUpDown(), numPause = new NumericUpDown(), numRecall = new NumericUpDown();
    // 注：「活跃时段/允许说话时间」与「认主/命令模式口令」两组控件已按主人要求从设置页移除，
    //     对应 config.json 字段（behavior.active_hours、command_mode.enable_phrase/disable_phrase）
    //     一个字都没删，只是界面上不再暴露，QQ 高级指令仍可改。
    TextBox tbDsModel = new TextBox();
    // 🐱✂ 2026-10-07 爸爸："猫娘模式开关还是放设置吧，我手动可以控制"
    //   → 「设置」页加两个复选框：猫娘模式（behavior.nyan_mode）/ 断句（behavior.split_reply.enabled）。
    //   勾一下立刻下发 `设置 猫娘模式 开|关` / `设置 断句 开|关`（她写 config.json，即刻生效）。
    CheckBox chkNyan = new Skin.RoundCheck(), chkSplit = new Skin.RoundCheck();
    // 🔥 2026-10-16 爸爸："增加火力全开模式……控制台增加这个模式的开关"
    //   → 设置页第三个复选框，写 config.json 的 behavior.fire_mode（勾一下立刻下发「设置 火力全开 开|关」）。
    CheckBox chkFire = new Skin.RoundCheck();
    // 🛠🔁🔓 2026-10-17 爸爸："我没看到这个权限开关，以后这个开关常开吧，我不想每次都动手。改代码也是。"
    //   根因：她照着 selfupgrade.js 的报错文案念「设置 改代码 开 / 设置 高级指令 开」，
    //   但**那两个指令从来没实现过**，控制台里也没有开关 → 爸爸怎么找都找不到。
    //   现在三个权限开关都摆在这一页（勾一下立刻下发，写 config.json）：
    //     改代码 selfupgrade.allow_code ｜ 自重启 selfupgrade.allow_restart ｜ 高级指令 advanced.allow_any_config
    CheckBox chkCode = new Skin.RoundCheck(), chkRestart = new Skin.RoundCheck(), chkAdvanced = new Skin.RoundCheck();
    ComboBox cmbTheme = new ComboBox();      // 「设置」页：界面主题下拉（2026-10-02 加，爸爸要改外观）
    TextBox tbMaster = new TextBox(), tbSecret = new TextBox();
    TextBox tbGroupManual = new TextBox();
    // 注：cmbPrimary（主导 AI 下拉）2026-10-01 随「本地兜底模型」一起从界面移除（本地模型只部署、不参与生成）。
    System.Windows.Forms.Timer timer = new System.Windows.Forms.Timer();
    bool settingsLoaded = false;
    // 🩸 2026-10-08（爸爸："消息流也有类似问题"）——消息流的增量状态
    string msgStreamGid = "";        // 当前这条列表是哪个群的
    string msgStreamLastKey = "";    // 已经渲染的最后一条的 key（群号|时间|谁|内容）
    bool msgStreamStick = true;      // 是否跟着最新一条走（用户往上翻就自动关掉）
    // 🐱✂ 程序回填两个复选开关时别触发 CheckedChanged（否则"打开控制台"就等于替爸爸按了一次开关）
    bool suppressToggleSend = false;
    // 🩸 2026-10-01 爸爸："控制面板上调整参数疑似伪调参"
    //   真原因（查到的）：设置页那 6 个数字框**只在第一次刷新时**从 config.json 回填一次（settingsLoaded 锁死），
    //   之后 config.json 再怎么变，面板上显示的还是老数字。于是：
    //     · 她在别处改了参数（self_config / QQ 指令 / 我重启）= 面板显示过期 → 你看着"好像没生效"；
    //     · 你点「应用设置」时，下发的是**面板上那串（过期的）数字** → 把你刚改好的又写回去 = 看起来就是"伪调参"；
    //     · 更糟的是控制台刚起来还没跑到第一次回填（2 秒内）就点应用 → 6 个框还是初始 0 →
    //       一次性下发「上限 0 / 冷却 0 / 延迟 0 0 / 暂停 0 / 撤回 0」，把她参数全清零。
    //   现在：① 每次刷新都跟着 config.json 走，**只有你正在输入的那一栏**不被覆盖；
    //        ② 「应用设置」只下发**和当前 config 不一样**的项（其余一个字都不发），并如实报"发了哪几条"；
    //        ③ 还没读到过 config 之前，「应用设置」按钮是**禁用**的（不可能再一键清零）。
    Button btnApplySettings = null;
    Label lblSetHint = null;
    bool refreshing = false;
    string curGid = "";

    // ---- 任务D：记忆页里的「按群分类的每日总结」视图（纯读 data\persona\ 的文本文件；不新增顶层页签）----
    // 结构：记忆页里放一个子页签控件 memSub（不是顶层页签，9 个顶层页签一个没多）：
    //   ① 每日总结（按群）—— 新增：左边群列表 lbSumGroups（第一项「全部 / 概览」）+ 🔄 刷新；
    //                          右边 sumTabs 三块：每日总结（日记）/ 熟人备忘 / 任务履历
    //   ② 记忆（全局 / 本群）—— 原来这一页的控件原样搬过来（坐标、事件、逻辑都没改，只换了父容器）
    TabControl memSub = new TabControl();
    TabPage tabMemSum = null, tabMemOld = null;
    ListBox lbSumGroups = new ListBox();
    Button btnSumRefresh = new Skin.RoundButton();
    Label lblSumStat = new Label();
    TabControl sumTabs = new TabControl();
    TextBox tbSumDiary = new TextBox(), tbSumPeople = new TextBox(), tbSumTasks = new TextBox();
    System.Windows.Forms.Timer sumTimer = new System.Windows.Forms.Timer();
    const string SumAllKey = "ALL";        // 「全部 / 概览」在群列表里的键
    string sumSelKey = SumAllKey;          // 当前选中的键（ALL 或群号）
    string sumListSig = "";                // 群列表签名：列表内容没变就不重建（不抢选中、不闪屏）
    List<string> sumKeys = new List<string>();   // 与 lbSumGroups 的项一一对应的键
    string sumDiaryShown = "", sumPeopleShown = "", sumTasksShown = "";   // 已显示出来的文本（没变就不动控件）
    bool sumInList = false;                // 正在重建列表（忽略选中变化事件）
    DateTime sumReadAt = DateTime.MinValue;
    int sumGroupCount = 0, sumDiaryCount = 0;
    // 自检用计数：三块文本框各自被"真的赋值"过几次（内容没变就不赋值 → 滚动位置不会被重置）
    int sumDiarySets = 0, sumPeopleSets = 0, sumTasksSets = 0, sumScrollKeeps = 0;

    // ---- 任务E：记忆页 · 子页签①②（爸爸 2026-09-26 补的分类口径：**两类，编号与顺序不许变**）----
    //   ① 每日群记忆（按天、按群）  ② 群友记忆（按群友、跨天累积）
    // 数据源（纯读，绝不修改；跟机器人那一侧共用同一套结构）：
    //   ① data\persona\groups\<群号>\daily_<YYYY-MM-DD>.md   某一天的：今天群里发生了什么 / 今天新见到的群规·黑话·梗 / 今天每个人在群里怎么样
    //      data\persona\groups\<群号>\group.md               群级**长期**记忆（跨天累积的群规/黑话/梗/重要事件）
    //   ② data\persona\groups\<群号>\<QQ>.md                某个群友自己的档案（称呼/偏好/关系/历史要点，≤20 条）
    //      data\persona\groups\<群号>\people.md              派生清单（自动生成，只读）
    //   （全局记忆 data\persona\global.md 不属于这两类，仍在子页签④「记忆（全局 / 本群）」里看/改）
    // ⚠ 这些内容都是「霄」自己写的（夜间记忆归档 + 她随手记），面板只负责**展示与查看**，可人工修正。
    // 每 10 秒自动重读；内容没变就不碰控件（沿用 SetMonoText，正在看的滚动位置不会被顶掉）。

    // ① 每日群记忆
    TabPage tabDaily = null;
    ListBox lbDayGroups = new ListBox(), lbDays = new ListBox();
    TextBox tbDayDaily = new TextBox(), tbDayGroup = new TextBox();
    // ① 每日群记忆（2026-09-27 爸爸要求：每一天做成可收起/展开的卡片）——
    //   右下那块不再是两个大文本框，而是一叠卡片：点标题 ▾/▸ 收起展开。
    //   tbDayDaily / tbDayGroup 保留成"不可见的数据载体"：内容照旧填（离线自检就是读它们的 .Text
    //   来断言"这一天、这个群"的内容对不对），但不参与界面显示。
    Panel pnlDayCards = new Panel();
    readonly Dictionary<string, bool> dayExpanded = new Dictionary<string, bool>();
    string dayCardsSig = "";
    string dayForceOpenDate = "";   // 从中间那个日期列表点了一天 → 这一次强制把它展开（点完清空）
    int lastDayCardsW = 0;          // 卡片区上次的宽度（宽度变了就重排）
    bool dayResizing = false;       // 重排防重入（滚动条出现也会改尺寸）
    Font dayHeadFont = null, dayBodyFont = null;
    // ② 群友档案（2026-10-14 爸爸："对每个人完整记忆做成可收起展开的，收起时只能看到近期的记忆点和对该群友的印象"）
    //   → 跟 ① 每日群记忆同一套卡片机制：第一张（常开）是【印象】+ 统计 + 最近几条要点，
    //     后面每天一张、默认收起，点标题 ▸/▾ 展开看那天的全部。
    //   tbArcDetail 保留成"不可见的数据载体"（离线自检/诊断读它的 .Text 断言内容），不参与界面显示。
    Panel pnlMemCards = new Panel();
    readonly Dictionary<string, bool> memExpanded = new Dictionary<string, bool>();
    Font memHeadFont = null, memBodyFont = null;
    int lastMemCardsW = 0;
    Button btnDayRefresh = new Skin.RoundButton();
    Label lblDayStat = new Label(), lblDayGrpHdr = new Label(), lblDaysHdr = new Label();
    const string DayAllKey = "ALL";        // 「全部 / 概览」在群列表里的键
    string daySelGid = DayAllKey;          // 当前选中的群（ALL 或群号）
    string daySelDate = "";                // 当前选中的日期（YYYY-MM-DD；"" = 还没选）
    string dayGrpSig = "", dayDateSig = "";    // 群列表 / 日期列表签名（没变就不重建）
    List<string> dayKeys = new List<string>();      // 与 lbDayGroups 的项一一对应的键
    List<string> dayDates = new List<string>();     // 与 lbDays 的项一一对应的日期
    string dayDailyShown = "", dayGroupShown = "";  // 已显示出来的文本（没变就不动控件）
    int dayDailySets = 0, dayGroupSets = 0;
    bool dayInList = false;
    DateTime dayReadAt = DateTime.MinValue;
    int dayGroupCount = 0, dayDateCount = 0;

    // ② 群友记忆（成员档案）
    TabPage tabArc = null;
    ListBox lbArcGroups = new ListBox(), lbArcMembers = new ListBox();
    TextBox tbArcDetail = new TextBox();
    Button btnArcRefresh = new Skin.RoundButton();
    Label lblArcStat = new Label(), lblArcMemHdr = new Label(), lblArcGrpHdr = new Label();
    const string ArcAllKey = "ALL";        // 「全部 / 概览」在群列表里的键
    string arcSelGid = ArcAllKey;          // 当前选中的群（ALL 或群号）
    string arcSelQq = "";                  // 当前选中的群友（"" = 还没点人）
    string arcSelMemberGid = "";           // 当前选中的那个群友属于哪个群（ALL 视图下要用）
    string arcListSig = "";                // 群列表签名：没变就不重建（不抢选中、不闪屏）
    string arcListSigMembers = "";         // 群友清单签名：没变就不重建（不抢选中）
    List<string> arcKeys = new List<string>();          // 与 lbArcGroups 的项一一对应的键
    List<string> arcMemberKeys = new List<string>();    // 与 lbArcMembers 的项一一对应的键（"群号|QQ"）
    string arcDetailShown = "";            // 已显示出来的文本（没变就不动控件）
    int arcDetailSets = 0, arcScrollKeeps = 0;
    bool arcInList = false;                // 正在重建列表（忽略选中变化事件）
    DateTime arcReadAt = DateTime.MinValue;
    int arcGroupCount = 0, arcMemberCount = 0;
    // 「④ 记忆（全局 / 本群）」两个旧框也改成"内容没变就不赋值"，别再每 2 秒把滚动顶回顶部
    string memGlobalShown = "", memGroupShown = "";

    // ---- 任务A：左侧可折叠侧边栏（替掉顶部横排页签头）----
    // 结构：pnlSide(Dock=Left) → 顶部「☰」按钮 + 填满剩余的 lbSide（自绘，选中项用皮肤主色高亮）
    // 点 lbSide 的某一项 = tabs.SelectedIndex = 该项序号；tabs 自己变（例如「看该群消息」跳到消息流）也会反向同步。
    // 页签本身一个没少：tabs 还是那 9 个 TabPage，只是把页签头藏起来（ItemSize 1×1 + FlatButtons）。
    Panel pnlSide = new Panel();
    Button btnSideToggle = new Skin.RoundButton();
    SideList lbSide = new SideList();
    bool sideCollapsed = false;          // 折叠状态存 data\panel_ui.json 的 sidebar_collapsed
    bool sideSyncing = false;            // 防止「点列表→切页签→回写列表」来回递归
    int sideProgramIndex = -1;           // 最近一次由程序内部设置的选中序号
    DateTime sideProgramAt = DateTime.MinValue;
    string sideSkinTag = null;           // 已按哪个主题重绘过（ThemeName），变了才 Invalidate
    Color sideLastBack = Color.Empty, sideLastFore = Color.Empty;   // 最近一次给「选中项」画上去的底色/字色（自检报告用）
    static readonly int SideWide = 180;  // 展开宽
    static readonly int SideNarrow = 48; // 折叠宽（只显示首字/图标）
    // 折叠时显示的短标签（顺序与页签一一对应；超出的页签自动取页签名首字）
    static readonly string[] SideShort = new string[] { "总", "群", "聊", "息", "忆", "设", "ox", "迭" };   // 2026-09-29：指令台→「对话」（任务记录合进对话页，不再单独占页签）

    /// 侧边栏用的自绘 ListBox（双缓冲，避免 2 秒一次刷新时闪）
    class SideList : ListBox
    {
        public SideList()
        {
            DrawMode = DrawMode.OwnerDrawFixed;
            BorderStyle = BorderStyle.None;
            IntegralHeight = false;
            ItemHeight = 36;
            DoubleBuffered = true;
            TabStop = false;
        }
        // 🩸 2026-10-21（加「B站」「皮套」两页时发现的）：皮肤换肤会给这个 ListBox 换字体，
        //   ListBox 换字体时会**自己重算 ItemHeight**（36 → 实测约 52px），
        //   于是左侧列表一屏只装得下 8 项 —— 原来正好 8 个页签，现在 10 个，最后两页（B站 / 皮套）
        //   就被挤到可视区下面去了，不滚轮根本看不到。
        //   这里在字体变化后把行高按回 36：恢复的是本类原本设定的行高，外观语言没变，
        //   只是不让"换肤"把它撑大（10 项 × 36 = 360px，一屏放得下）。
        protected override void OnFontChanged(EventArgs e)
        {
            base.OnFontChanged(e);
            try { ItemHeight = 36; } catch { }
        }
    }

    // ---- 新页签「openCodex」/「自我迭代」控件与状态 ----
    TabPage tabOcx = null, tabSu = null;
    Label lblOcxStat = new Label(), lblOcxHint = new Label(), lblSuStat = new Label();
    WebBrowser wbOcx = new WebBrowser();
    Panel pnlOcxHint = new Panel();
    TextBox tbOcxLogs = new TextBox(), tbSuTask = new TextBox();
    DataGridView dgvSuHist = new DataGridView(), dgvSuBak = new DataGridView();
    System.Windows.Forms.Timer ocxTimer = new System.Windows.Forms.Timer();
    System.Windows.Forms.Timer suTimer = new System.Windows.Forms.Timer();
    string ocxRaw = "", suRaw = "";
    string ocxNavUrl = "";         // 已经导航过的面板地址（为空=还没导航/代理停过，需要再导航一次）
    bool ocxNavPending = false;    // 还没成功导航（等页签真显示出来再补一次）
    bool ocxShowBrowser = false;   // 当前显示的是内嵌面板还是“没跑”的提示（自己记状态，别依赖 Visible 的生效值）
    int ocxPort = 10100;
    DateTime ocxCollectedAt = DateTime.MinValue, suCollectedAt = DateTime.MinValue;

    // ---- 霄控制（启动 / 重启 / 停止）控件与状态 ----
    static string UiFile { get { return Path.Combine(Data, "panel_ui.json"); } }
    // 启动分身.bat：文件名保持不变（主人双击的就是它），只有界面文案叫「霄」
    static string BatFile { get { return Path.Combine(Root, "启动分身.bat"); } }
    Panel pnlAvatar = new Panel();
    Label lblAvatar = new Label();
    Label lblAvWarn = new Label();      // 状态条下面那行红字（启动失败/升级中拒绝操作，只在界面显示，绝不弹窗）
    Button btnAvStart = new Skin.RoundButton(), btnAvRestart = new Skin.RoundButton(), btnAvStop = new Skin.RoundButton();
    CheckBox chkAvAuto = new Skin.RoundCheck();
    bool avatarAutoRun = true;          // 控制台启动时自动拉起霄（存 data\panel_ui.json，默认【打开】——走 启动分身.bat 已实测可用）
    string avatarAutoKey = "auto_start_bot";  // 用户现有 json 里用的是哪个键就写回哪个（兼容 autoStartBot / autostart_avatar）
    int avatarLastMethod = -1;          // 上次成功用过的启动方式序号（写在 panel_ui.json 里备查；每次启动只用一种方式，不再换着试）
    bool autoStartTried = false;        // 每次控制台运行只自动拉起一次

    // 霄的名字（config.json 的 spirit_name，现在是「霄」）→ 界面上直接显示「霄」
    static string SpiritName = "";
    static string SpiritTag() { return (SpiritName == "" || SpiritName == "霄") ? "霄" : ("霄「" + SpiritName + "」"); }

    // 🩸 2026-10-16「控制台一直掉」排查（爸爸："控制台一直掉啊"）——
    //   日志里出现过好几条「启动检查」却**没有**任何「消息循环已退出 / 收到关闭请求」的收尾行，
    //   看着就像"控制台静默消失、然后被自动拉起"。查到的真相是：**这里根本不需要"消失"**。
    //   tools\_shot_devcat.mjs、data\tmp\tabs\TabsProbe.cs 这类探针把 控制台.exe 用
    //   Assembly.Load/LoadFrom 反射加载**进探针自己的进程**里跑（没有新的 控制台.exe 进程），
    //   它们调 form.Show() → 这段启动检查代码照跑，写的还是**真的** data\panel_log.txt；
    //   跑完又 Environment.Exit(0) → Main 尾巴那句「消息循环已退出」永远不会执行。
    //   于是日志里就留下"启动行有、退出行无"的假象，而任务管理器里从来没有第二个控制台进程。
    //   从此每一条启动行都自带身份：真进程写「宿主=控制台」，反射加载进探针的会明写着警告。
    static string HostTag()
    {
        try
        {
            var p = Process.GetCurrentProcess();
            string who = p.ProcessName;
            bool real = (who == "控制台");
            return "｜宿主进程=" + who + (real ? "（真进程 PID=" + p.Id + "）" : "（⚠ 反射加载进探针，不是新进程 PID=" + p.Id + "）");
        }
        catch { return "｜宿主进程=?（探测失败）"; }
    }

    // 霄运行判据用的采样（status.json 新鲜 + uptimeSec 在 60 秒窗口内还在增长 + PID 真的活着）
    static readonly double AvWindowSec = 60.0;   // uptimeSec 增长/新鲜窗口（秒）——原来是 12 秒，升级期间会误判
    DateTime avLastSampleAt = DateTime.MinValue, avLastGrowAt = DateTime.MinValue;
    int avLastStatusPid = -1;
    long avLastUptime = -1;
    long avUptime = 0;
    int avStatusPid = 0;
    double avStatusAge = -1;
    bool avRunning = false, avProvisional = false, avPidAlive = false;
    // 🩸 2026-10-03 事故：这台机器上"跨进程探测"会**假阴性** —— GetProcessById / 进程枚举 / WMI
    //   全都说"进程不存在"，但 status.json 心跳完全正常（uptimeSec 每秒在涨）、bot.lock 也握着。
    //   原因：她/控制台可能分别由沙箱内外的不同宿主拉起，进程可见性被隔开。
    //   结论：**以文件心跳为准**，进程探测只当附加证据，绝不再用它判定"她死了"。
    bool avHeartbeat = false;           // status.json 新鲜 + uptimeSec 在涨（不依赖进程探测）
    bool avPidProbeBlind = false;       // 心跳正常但探测不到进程 → 说明这台机器探测不可信
    bool avNapcat = false, avAvatarActive = false;
    string avEngine = "", avWhy = "", avOverride = "";
    bool avNoticeIsError = true;        // 状态条最后一行：true=红字（失败/拒绝），false=绿字（成功/提示）
    // 自我升级中 → 一律当“忙碌中”（升级期间它会杀掉自己再重启）
    // 判定见 UpgradeBusy(...)：① data\selfupgrade.json 的 ongoing=true（且那份报告还新鲜）
    //                        ② 或 data\panel_log.txt 里最近一次「🧬 自我升级开始」之后还没出现收尾记录
    bool avBusy = false;
    string avBusyWhy = "";
    string avBusyStale = "";            // ongoing=true 但报告太老 → 不算忙碌，只把原因写进判据里
    static readonly string BusyMsg = "霄正在自我升级，先别动她";
    static readonly double BusyFreshMin = 30.0;   // 升级痕迹只在 30 分钟内算数（老数据不能把控制台永久锁死）

    // 启动后的轮询（每 2 秒一次，最长 60 秒）
    System.Windows.Forms.Timer avTimer = new System.Windows.Forms.Timer();
    DateTime avStartAt = DateTime.MinValue;
    Process avStartProc = null;
    int avStartPid = 0;
    string avStartHow = "", avStartResult = "", avTried = "";
    DateTime avTryAt = DateTime.MinValue;
    int avTryIdx = -1;
    int[] avOrder = new int[] { 0 };   // 本次启动用哪种方式（只有一种，绝不换第二种）
    bool avStartDone = true, avStartQuiet = true;

    // 自动化验证用：--uitest2 时确认为 Yes、不弹框，动作写进报告文件
    static bool AutoConfirm = false;
    static string UiTestLog = null;

    public CyberConsole(bool selfTest) : this(selfTest, false) { }
    public CyberConsole(bool selfTest, bool startAsBall)
    {
        Text = "控制台";
        // ===== 换肤：主题取自 config.json 的 panel.theme，2 秒内自动跟随（只改外观，不动功能）=====
        try
        {
            Skin.Init(AppDomain.CurrentDomain.BaseDirectory.TrimEnd('\\'));
            var skinTimer = new System.Windows.Forms.Timer();
            skinTimer.Interval = 2000;
            skinTimer.Tick += delegate { try { Skin.Tick(this); } catch { } };
            skinTimer.Start();
            this.Shown += delegate { try { Skin.Tick(this); } catch { } };
        // 🩸 启动时也夹一次窗口位置：万一上次退出前被挪到屏幕外（-32000 那种），
        //    或者换了显示器/分辨率，保证一开就看得见（见 ClampToVisibleScreen 的注释）
        this.Shown += delegate { try { ClampToVisibleScreen(); } catch { } };
        }
        catch { }
        // 任务A 后左侧多了 180px 侧边栏：窗口只加宽（920→1120），高度保持原来的 680，
        // 这样 9 个页面原有控件（最宽到 x=880）不会被裁掉，竖向上也不会比原来更贴到屏幕外。
        Size = new Size(1120, 680);
        MinimumSize = new Size(1000, 600);
        StartPosition = FormStartPosition.CenterScreen;
        TopMost = true;
        Font = new Font("Microsoft YaHei UI", 9.5f);

        ballModeAtStart = startAsBall;   // --ball：开机就用悬浮球起来（主窗口不出来）
        LoadUiSettings();          // 读 data\panel_ui.json（自动拉起开关 + 侧边栏折叠 + 悬浮球位置）
        // 任务A：页签头藏起来（不再是顶部横排 9 个页签），改由左侧 pnlSide 的列表切换 tabs.SelectedIndex。
        // 9 个 TabPage 一个没动，内容与逻辑完全不变；Alignment/ItemSize 只是把页签头条压成 1 像素。
        tabs.Dock = DockStyle.Fill;
        tabs.Appearance = TabAppearance.FlatButtons;
        tabs.SizeMode = TabSizeMode.Fixed;
        tabs.ItemSize = new Size(1, 1);
        tabs.Multiline = false;
        BuildAvatarBar();          // 顶部「霄控制」条（状态行 + 启动/重启/停止）——原样不动
        BuildSidebar();            // 左侧可折叠侧边栏（☰ + 9 个页面项）
        Controls.Add(tabs);
        Controls.Add(pnlSide);
        Controls.Add(pnlAvatar);
        tabs.BringToFront();      // 让 Dock=Fill 的页签最后参与布局，顶部条/侧边栏才不会被压在页签下面
        UpdateAvatarLabel();

        BuildHome();
        BuildGroups();
        try { _chatTabIndex = tabs.TabPages.Count; } catch { }   // 下一个建的就是「对话」页（自测/诊断用）
        BuildChat();      // 2026-09-29：指令台 → 「对话」页（消息卡片式；任务记录合在这一页里，见 chat.cs）
        BuildMsg();
        BuildMem();
        BuildSettings();
        // 2026-09-27 爸爸：「记忆的功能可以替代日志了，日志的部分删掉吧」→ 「日志」页签整个去掉
        BuildOcx();          // 新页签：openCodex
        BuildSelfUpgrade();  // 新页签：自我迭代
        // 2026-10-21 新增两页（都排在最末尾建 → 前面所有页签的序号、_chatTabIndex 一个都没变）
        BuildBili();         // 新页签「B站」：登录态 / 扫码登录 / 谁@了她 / 两个闸门开关 / 今日用量
        BuildPet();          // 新页签「皮套」：8123 状态 / 表情下拉 / 三档大小 / 随情绪开关 / 重开悬浮壳

        SyncSideItems();     // 页签都建好了 → 侧边栏按顺序填好，并同步当前选中
        ApplySidebarLayout();
        InitBiliPetTimers(); // 皮套页的 3 秒自动刷新 + 切页即刷（都只在页面可见时跑）

        // 🖼 `--tab <页面名或序号>`：启动完成后切到指定页（放在 Shown 里，避免被侧边栏同步覆盖）
        this.Shown += delegate
        {
            try
            {
                string wantTab = null;
                var a0 = Environment.GetCommandLineArgs();
                for (int i = 0; i < a0.Length - 1; i++) if (a0[i] == "--tab") wantTab = a0[i + 1];
                if (string.IsNullOrEmpty(wantTab)) return;
                int idx = -1;
                int.TryParse(wantTab, out idx);
                if (idx < 0)
                {
                    for (int i = 0; i < tabs.TabPages.Count; i++)
                        if (tabs.TabPages[i].Text == wantTab) { idx = i; break; }
                }
                if (idx >= 0 && idx < tabs.TabPages.Count) { tabs.SelectedIndex = idx; SyncSideFromTabs(); }
            }
            catch { }
        };

        timer.Interval = 2000;
        timer.Tick += (s, e) => RefreshUI();
        timer.Start();
        RefreshUI();

        // 切到 openCodex / 自我迭代 时：补一次内嵌面板导航 + 按需采集；同时把左侧列表选中项同步过来
        tabs.SelectedIndexChanged += delegate
        {
            try { SyncSideFromTabs(); TryNavigateOcx(); CollectOcx(false); CollectSu(false); }
            catch { }
            // 切到「记忆」页时立刻重读一次（纯文件读取，几十毫秒）
            try { if (tabs.SelectedTab != null && tabs.SelectedTab.Text == "记忆") { RefreshMemSummary(false); RefreshMemDaily(false); RefreshMemMembers(false); } }
            catch { }
            // 🔧 切到「开发者」页（隐藏页签）时立刻重读一次提示词/工具调用
            try { if (tabs.SelectedTab != null && tabs.SelectedTab.Text == "开发者") RefreshDev(true); }
            catch { }
        };

        // 记忆页的四块子页签每 10 秒自动重读一次：
        //   ① 每日群记忆 / ② 群友记忆 / ③ 每日总结（按群）
        // （内容没变就不动控件 → 用户正在滚动/选中时不会被顶回顶部；详见 SetMonoText）
        sumTimer.Interval = 10000;
        sumTimer.Tick += (s, e) => { RefreshMemSummary(false); RefreshMemDaily(false); RefreshMemMembers(false); };
        sumTimer.Start();
        Shown += delegate { try { RefreshMemSummary(true); RefreshMemDaily(true); RefreshMemMembers(true); } catch { } };

        // 新页签：每 5 秒重读各自的 json（重读很便宜；采集脚本按需在后台跑）
        ocxTimer.Interval = 5000;
        ocxTimer.Tick += (s, e) => RefreshOcx(false);
        ocxTimer.Start();
        suTimer.Interval = 5000;
        suTimer.Tick += (s, e) => RefreshSu();
        suTimer.Start();
        // 「启动霄」后的轮询：1 秒一次，3 秒起判、最多 30 秒
        avTimer.Interval = 1000;
        avTimer.Tick += (s, e) => { try { AvStartTick(); } catch { } };
        RefreshOcx(true);
        RefreshSu();
        Shown += delegate { try { RefreshOcx(true); RefreshSu(); } catch { } };
        // 控制台启动后：勾了「自动拉起」且检测到霄没跑，就安静地启动一次（失败只记日志 + 红字）
        Shown += delegate { try { AvatarOnShown(); } catch (Exception e) { LogLine("[控制台] 自动拉起检查异常：" + e.Message); } };

        // 关闭按钮 = 收起成悬浮球（球菜单里才有真正的"退出控制台"）；--ball 启动时直接收起来
        FormClosing += OnConsoleFormClosing;
        Shown += delegate
        {
            if (ballModeAtStart) { try { HideToBall(); Opacity = 1; } catch { } }
        };

        if (selfTest) { Console.WriteLine("SELFTEST_OK"); Environment.Exit(0); }
        // 🔧 开发者模式：上次开着就带着「开发者」页签起来（隐藏页签，平时不存在）
        try { RestoreDevTabOnStart(); } catch { }
    }

    // ================= 任务A：左侧可折叠侧边栏 =================
    // 只做外观与导航：9 个页面的内容、控件、事件、业务逻辑一个字没改。
    void BuildSidebar()
    {
        pnlSide.Dock = DockStyle.Left;
        pnlSide.Width = sideCollapsed ? SideNarrow : SideWide;
        pnlSide.BackColor = Color.FromArgb(24, 26, 32);   // 首帧先给深色，之后每 2 秒由 skin.cs 按主题接管

        btnSideToggle.Text = "☰";
        btnSideToggle.Dock = DockStyle.Top;
        btnSideToggle.Height = 34;
        btnSideToggle.FlatStyle = FlatStyle.Flat;
        btnSideToggle.TabStop = false;
        btnSideToggle.Click += delegate { ToggleSidebar(); };
        pnlSide.Controls.Add(btnSideToggle);

        lbSide.Dock = DockStyle.Fill;
        lbSide.DrawItem += SideDrawItem;
        lbSide.SelectedIndexChanged += delegate
        {
            if (sideSyncing) return;
            int i = lbSide.SelectedIndex;
            // 分清「用户真的点了/用键盘选了」和「程序内部改的」：
            //   · 程序内部刚设过的同一个值（3 秒内）→ 是异步补发出来的回声，忽略
            //   · 列表没有焦点、鼠标也没按着 → 不是用户操作，忽略
            //   （曾经出现过一次「代码设 tabs=7 却被侧边栏拽回别的页」，加了这两道闸就不会再发生。）
            bool recentProgram = (i == sideProgramIndex) && ((DateTime.Now - sideProgramAt).TotalSeconds < 3.0);
            bool userDriven = lbSide.Focused || (Control.MouseButtons & MouseButtons.Left) != 0;
            if (recentProgram || !userDriven)
            {
                if (UiTestLog != null) TLog("SIDE: 忽略非用户触发的选中变化 i=" + i + "（程序回声=" + recentProgram + " 焦点=" + lbSide.Focused + "）");
                return;
            }
            try
            {
                if (i >= 0 && i < tabs.TabPages.Count && tabs.SelectedIndex != i)
                {
                    if (UiTestLog != null) TLog("SIDE: 用户点了侧边栏第 " + i + " 项=" + Convert.ToString(lbSide.Items[i]) + " → 切页签");
                    tabs.SelectedIndex = i;
                }
            }
            catch { }
        };
        pnlSide.Controls.Add(lbSide);
        lbSide.BringToFront();       // Dock=Fill 的控件要最后参与布局，才不会被顶部的 ☰ 压住
    }

    // ================= 悬浮球（2026-09-29 爸爸要的：开机自启、收起状态）=================
    // 主窗口和球是同一个进程里的两个窗口（共用消息循环）：点球 → 主窗口出来、球藏起来；
    // 主窗口点「◍ 收起成小球」或点关闭 → 又只剩球。位置与"开机用球"都记在 panel_ui.json。
    CyberBallForm ballForm = null;
    bool ballEnabled = true;          // panel_ui.json 的 ball（false = 不要球，关窗就是真关）
    int ballX = -1, ballY = -1;       // panel_ui.json 的 ball_x / ball_y
    bool ballModeAtStart = false;     // --ball：开机就用球起来
    public bool BallQuitRequested = false;   // 球菜单里的"退出控制台"（绕过"关窗=收起"）

    public string SpiritNameForBall()
    {
        try { return SpiritName; } catch { return "霄"; }
    }
    /// 球拖完存位置
    public void SaveBallPos(int x, int y)
    {
        ballX = x; ballY = y;
        SaveUiSettings();
    }
    /// 球菜单里的指令（和指令台同一条路：写 data\panel_cmd.jsonl）
    public void SendFromBall(string cmd)
    {
        try { Send(cmd); } catch { }
    }

    /// <summary>
    /// 🩸 2026-10-08 现场事故（爸爸："以前的消息呢？怎么看到的是空的"）：
    ///   控制台主窗口当时是 `visible=True` 但位置在 **(-32000,-32000)** —— WinForms 藏窗口的经典坐标，
    ///   等于"窗口在屏幕外"，他当然什么都看不到（消息其实一条没丢，还在 data\console_chat\）。
    ///   不管是谁把它弄出去的（误点了「◍ 收起成小球」、显示器换了、还是别的东西挪了它），
    ///   控制台**都必须自己能回到看得见的地方**。所以：每次展开/启动都过一遍这个夹取。
    /// </summary>
    void ClampToVisibleScreen()
    {
        try
        {
            var scr = Screen.FromControl(this).WorkingArea;      // 当前所在屏（或主屏）的可用区
            if (scr.Width < 200 || scr.Height < 200) scr = Screen.PrimaryScreen.WorkingArea;
            int w = Math.Max(MinimumSize.Width, Math.Min(Width <= 0 ? 1120 : Width, scr.Width));
            int h = Math.Max(MinimumSize.Height, Math.Min(Height <= 0 ? 680 : Height, scr.Height));
            int x = Left;
            int y = Top;
            // 只要窗口跟可用屏幕**一点交叠都没有**（含 -32000 这种），就摆到屏幕中上偏左
            bool visible = (x + w > scr.Left + 40) && (x < scr.Right - 40) && (y + h > scr.Top + 20) && (y < scr.Bottom - 20);
            if (!visible)
            {
                x = scr.Left + Math.Max(10, (scr.Width - w) / 2);
                y = scr.Top + Math.Max(10, (scr.Height - h) / 3);
                LogLine("[控制台] 窗口原本在屏幕外（" + Left + "," + Top + "）→ 已挪回可见区域（" + x + "," + y + "）");
            }
            SetBounds(x, y, w, h);
            if (WindowState == FormWindowState.Minimized) WindowState = FormWindowState.Normal;
        }
        catch { }
    }

    /// 收起成小球：主窗口藏起来，球出来
    public void HideToBall()
    {
        try
        {
            if (ballForm == null || ballForm.IsDisposed)
                ballForm = new CyberBallForm(this, ballX, ballY);
            ShowInTaskbar = false;
            Hide();
            // 球的位置也要夹到屏幕里（以前存了个屏幕外的坐标就会"球也看不见、窗口也看不见"）
            try
            {
                var scr = Screen.PrimaryScreen.WorkingArea;
                int bx = ballX >= 0 ? ballX : ballForm.Left;
                int by = ballY >= 0 ? ballY : ballForm.Top;
                bx = Math.Max(scr.Left, Math.Min(bx, scr.Right - ballForm.Width));
                by = Math.Max(scr.Top, Math.Min(by, scr.Bottom - ballForm.Height));
                ballX = bx; ballY = by;
                ballForm.Location = new Point(bx, by);
            }
            catch { ballForm.Location = new Point(ballX >= 0 ? ballX : ballForm.Left, ballY >= 0 ? ballY : ballForm.Top); }
            ballForm.Show();
            ballForm.BringToFront();
            LogLine("[控制台] 已收起成悬浮球（单击球展开；右键有菜单）");
        }
        catch (Exception e) { LogLine("[控制台] 收起成球失败：" + e.Message); }
    }

    /// 从球展开主窗口
    public void ExpandFromBall()
    {
        try
        {
            if (ballForm != null && !ballForm.IsDisposed)
            {
                ballX = ballForm.Left; ballY = ballForm.Top;   // 记住拖动后的位置
                ballForm.Hide();
            }
            ShowInTaskbar = true;
            Show();
            WindowState = FormWindowState.Normal;
            ClampToVisibleScreen();      // 🩸 展开也夹一次：绝不让人对着"屏幕外的窗口"干瞪眼
            Activate();
            BringToFront();
            SaveUiSettings();
            LogLine("[控制台] 已从悬浮球展开");
        }
        catch (Exception e) { LogLine("[控制台] 展开失败：" + e.Message); }
    }

    /// 主窗口的关闭按钮：默认"收起成球"（球菜单里才有真正的"退出控制台"）
    void OnConsoleFormClosing(object sender, FormClosingEventArgs e)
    {
        try
        {
            // 2026-09-29：留下"谁要关我"的证据（排查控制台会自己消失，球却还在的情况）
            LogLine("[控制台] 收到关闭请求：原因=" + e.CloseReason + "，退出按钮已按=" + BallQuitRequested + "，球模式=" + ballEnabled);
            if (BallQuitRequested || !ballEnabled) return;
            if (e.CloseReason != CloseReason.UserClosing) return;
            e.Cancel = true;
            HideToBall();
        }
        catch { }
    }

    /// 「☰」：展开（180px）↔ 折叠（48px，只显示首字），状态写回 data\panel_ui.json
    void ToggleSidebar()
    {
        sideCollapsed = !sideCollapsed;
        ApplySidebarLayout();
        SaveUiSettings();
        LogLine("[控制台] 侧边栏" + (sideCollapsed ? "已折叠" : "已展开") +
            "（宽 " + (sideCollapsed ? SideNarrow : SideWide) + "px，已写回 data\\panel_ui.json 的 sidebar_collapsed=" +
            (sideCollapsed ? "true" : "false") + "）");
    }
    void ApplySidebarLayout()
    {
        try
        {
            pnlSide.Width = sideCollapsed ? SideNarrow : SideWide;
            btnSideToggle.Text = sideCollapsed ? "☰" : "☰  收起";
            lbSide.Invalidate();
        }
        catch { }
    }

    /// 按页签顺序把每一项填进左侧列表（页签名原样搬过来，不改名）
    void SyncSideItems()
    {
        sideSyncing = true;
        try
        {
            lbSide.Items.Clear();
            foreach (TabPage p in tabs.TabPages) lbSide.Items.Add(p.Text);
            int want = tabs.SelectedIndex >= 0 && tabs.SelectedIndex < lbSide.Items.Count ? tabs.SelectedIndex : 0;
            sideProgramIndex = want; sideProgramAt = DateTime.Now;
            lbSide.SelectedIndex = want;
        }
        catch { }
        finally { sideSyncing = false; }
        lbSide.Invalidate();
    }
    /// tabs 自己变了（代码里 tabs.SelectedIndex=3、--uitest 切页签等）→ 左侧列表跟着高亮
    void SyncSideFromTabs()
    {
        if (sideSyncing) return;
        sideSyncing = true;
        try
        {
            if (tabs.SelectedIndex >= 0 && tabs.SelectedIndex < lbSide.Items.Count && lbSide.SelectedIndex != tabs.SelectedIndex)
            {
                sideProgramIndex = tabs.SelectedIndex; sideProgramAt = DateTime.Now;
                lbSide.SelectedIndex = tabs.SelectedIndex;
            }
        }
        catch { }
        finally { sideSyncing = false; }
    }
    /// 主题换了才重绘（Skin.Tick 会把主题名写进 this.Tag）
    void SyncSidebarSkin()
    {
        string tag = this.Tag == null ? "" : this.Tag.ToString();
        if (tag == sideSkinTag) return;
        sideSkinTag = tag;
        try { pnlSide.Invalidate(true); lbSide.Invalidate(); } catch { }
    }
    /// 折叠时显示的短标签：预设表里的用预设，多出来的页签取页签名首字
    string SideShortOf(int i)
    {
        if (i >= 0 && i < SideShort.Length) return SideShort[i];
        try
        {
            string t = Convert.ToString(lbSide.Items[i]);
            if (!string.IsNullOrEmpty(t)) return t.Substring(0, 1);
        }
        catch { }
        return "•";
    }
    /// 自绘：普通项用主题底色 + 主题文字色；选中项用皮肤主色（Accent）高亮 + 底色文字
    void SideDrawItem(object sender, DrawItemEventArgs e)
    {
        try
        {
            if (e.Index < 0 || e.Index >= lbSide.Items.Count) return;
            bool sel = (e.State & DrawItemState.Selected) == DrawItemState.Selected;
            Color accent = Skin.AccentColor, bg = Skin.BgColor;
            Color back = sel ? accent : bg;
            Color fore = sel ? bg : Skin.TextColor;
            Color dim = sel ? bg : Skin.SubColor;
            if (sel) { sideLastBack = back; sideLastFore = fore; }

            using (var br = new SolidBrush(back)) e.Graphics.FillRectangle(br, e.Bounds);
            string name = Convert.ToString(lbSide.Items[e.Index]);
            string tag = SideShortOf(e.Index);
            Font baseFont = lbSide.Font;
            Font smallFont = new Font(baseFont.FontFamily, Math.Max(8f, baseFont.Size - 1f));
            try
            {
                if (sideCollapsed)
                {
                    var sf = new StringFormat();
                    sf.Alignment = StringAlignment.Center; sf.LineAlignment = StringAlignment.Center;
                    using (var b2 = new SolidBrush(fore)) e.Graphics.DrawString(tag, baseFont, b2, e.Bounds, sf);
                    sf.Dispose();
                }
                else
                {
                    var sf1 = new StringFormat(); sf1.LineAlignment = StringAlignment.Center;
                    using (var b3 = new SolidBrush(dim)) e.Graphics.DrawString(tag, smallFont, b3, new RectangleF(e.Bounds.X + 10, e.Bounds.Y, 30, e.Bounds.Height), sf1);
                    sf1.Dispose();
                    var sf2 = new StringFormat(); sf2.LineAlignment = StringAlignment.Center;
                    using (var b4 = new SolidBrush(fore)) e.Graphics.DrawString(name, baseFont, b4, new RectangleF(e.Bounds.X + 44, e.Bounds.Y, Math.Max(16, e.Bounds.Width - 50), e.Bounds.Height), sf2);
                    sf2.Dispose();
                }
                using (var pen = new Pen(Skin.LineColor))
                    e.Graphics.DrawLine(pen, e.Bounds.Left, e.Bounds.Bottom - 1, e.Bounds.Right, e.Bounds.Bottom - 1);
            }
            finally { smallFont.Dispose(); }
        }
        catch { }
    }

    // ================= UI 构建 =================
    void BuildHome()
    {
        var t = new TabPage("总览"); tabs.TabPages.Add(t);
        lblStat.SetBounds(10, 10, 870, 160); lblStat.BorderStyle = BorderStyle.FixedSingle; t.Controls.Add(lblStat);

        // 🎨 2026-10-14（爸爸："第一页下半排就是我要的效果，所有都照着这个整改"）：
        //   这 5 个原来是"实底主按钮"，现在**全部并进幽灵样式** —— 平时只有文字，鼠标悬停才浮出圆角底。
        AddBtn(t, "① 拉起 NapCat（容器线路）", 10, 182, 240, 40, (s, e) => StartNapcat());
        // 这两个按钮与顶部「霄控制」同一套逻辑（判据也一致：status.json 新鲜 + uptimeSec 在涨）
        AddBtn(t, "② 启动霄", 260, 182, 140, 40, (s, e) => DoStartAvatar(false));
        AddBtn(t, "⏹ 停止霄", 410, 182, 130, 40, (s, e) => DoStopAvatar(false));
        AddBtn(t, "🟢 接管（开始说话）", 550, 182, 160, 40, (s, e) => SetAvatar(true));
        AddBtn(t, "⚪ 回归（停止说话）", 720, 182, 160, 40, (s, e) => SetAvatar(false));

        // 🧹 2026-10-14 去冗余（爸爸："控制台上有不少冗余按键，排查并清除"）：
        //   · 「打开项目目录」删了 —— 「打开数据文件夹」够用（项目目录就是它的上一层）
        //   · 「一键刷新说话风格」参数页那个重复的删了
        // 🧹 2026-10-16（爸爸："（一键刷新说话风格）这个功能其实不用放在明面上吧"）：
        //   「一键刷新说话风格」在**这一页也拿掉了** —— 它属于**维护用**功能，不是日常按钮，
        //   界面上（控制台/桌面/开始菜单）一个入口都不留。
        //   功能一点没动，仍然能跑，只是改成命令行调：
        //     tools\刷新说话风格.bat      （双击也行，就在 tools 里）
        //     node tools\build_profile.mjs
        //   ⚠ RefreshStyle() 那个方法**故意留着**（见下面它的定义）—— 那是后端调用链的一环，
        //     网页面板 POST /api/style/refresh 还要用它；这里只摘 UI，不摘链路。
        // 🧭 2026-10-16（爸爸的决定）：原在这排的「测试 AI」**搬到「设置」页**去了 ——
        //   日常操作台不占它的版面，排查模型链路时到「设置」页找得到（见 BuildSettings 里那个同名按钮）。
        //   动作一个字没变，还是 Send("测试")；后端链路（src\bot.js 的 /^(测试|ping)$/ 分支 +
        //   回执进「对话」页那套 consoleEcho）**一行都没动**。
        // 🗑 2026-10-16（爸爸："总览页的「群列表」是多余的"）：**「群列表」整个删了** ——
        //   它调的就是 Send("群列表")，跟「群管理」页那个「🔁 从QQ拉取群列表」**完全是同一句**，
        //   功能一个字不差。留一个就够，日常操作台不再重复摆它（「群管理」页那个**一个字没动**）。
        // 📐 y=232 这一排**整排取消** —— 不再留孤零零的按钮，也不留半行空白。
        //   「打开数据文件夹」挪到下面「窗口置顶」那一行的**右端**（见 chk 后面那句 AddBtn），
        //   右沿对齐 880、与复选框行垂直居中，形成"左边选项 / 右边动作"的一行。
        //   ⚠ hint(10,276,860,22) 与「窗口置顶」(10,302,110,24) 的坐标**一个都没动**。

        var hint = new Label();
        hint.Text = "顺序：① 拉起 NapCat（容器线路，无需管理员）→ ② 启动霄（启动分身.bat）→ 群管理允许目标群 → 🟢接管 后才会说话";
        hint.SetBounds(10, 276, 860, 22); hint.ForeColor = Color.DimGray; t.Controls.Add(hint);

        var chk = new Skin.RoundCheck();
        chk.Text = "窗口置顶"; chk.Checked = true; chk.SetBounds(10, 302, 110, 24);
        chk.CheckedChanged += (s, e) => { TopMost = chk.Checked; };
        t.Controls.Add(chk);
        // ↪ 「打开数据文件夹」：原来在 y=232 那排（那排已整排取消，见上面注释），现在右对齐挂在这一行。
        //   按钮 (730,298,150,34) → x 730..880（右沿对齐上一排 ⚪ 回归 的 880），y 298..330（中心 315）；
        //   复选框 (10,302,110,24) → y 302..326（中心 314），两者基本齐平。
        //   上沿 298 正好贴住上面那个 hint 标签的下沿（276+22=298）→ **不重叠**。
        //   （爸爸建议的是 y=296；这里挪 2px 到 298，纯粹是为了让开 hint 的标签框，不然两者会叠 2 像素。）
        AddBtn(t, "打开数据文件夹", 730, 298, 150, 34, (s, e) => OpenFolder(Data));
    }

    void BuildGroups()
    {
        var t = new TabPage("群管理"); tabs.TabPages.Add(t);
        cmbGroups.SetBounds(10, 14, 430, 26); cmbGroups.DropDownStyle = ComboBoxStyle.DropDownList; t.Controls.Add(cmbGroups);
        AddBtn(t, "🔁 从QQ拉取群列表", 450, 12, 180, 30, (s, e) => { Send("群列表"); });
        var l1 = new Label(); l1.Text = "她在这个群的昵称（群友喊她用的名字；多个用「、」隔开）："; l1.SetBounds(10, 52, 430, 22); t.Controls.Add(l1);
        tbNick.SetBounds(10, 76, 320, 26); t.Controls.Add(tbNick);
        // 2026-10-01：这栏以前写的是「我在该群昵称」——那个"我"是站在**她**的视角，
        //   爸爸看了会以为填的是自己的昵称。它其实 = 大号在该群的群名片（她拿小号模仿大号），
        //   用途只有一个：**没被 @ 但直接喊名字时，她要知道那是在喊她**。
        //   她账号在那群的真实群名片由 NapCat 自动拿（下面这行只读显示），这栏填的是**额外别名**。
        var l1b = new Label();
        l1b.AutoSize = false;
        l1b.Font = new Font("Microsoft YaHei UI", 8f);
        l1b.ForeColor = SystemColors.GrayText;
        l1b.Text = "自动群名片（NapCat 报的，只读）：—";
        l1b.SetBounds(10, 104, 620, 20);
        t.Controls.Add(l1b);
        lblNickAuto = l1b;
        AddBtn(t, "✔ 允许该群", 340, 74, 120, 30, (s, e) =>
        {
            string gid = Sel(cmbGroups);
            if (gid == null) { MessageBox.Show("请先在上面的下拉框里选择要操作的群（或用手动输入群号的那个按钮）。"); return; }
            Send("允许群 " + gid + " " + tbNick.Text.Trim());
            MessageBox.Show("已发送：允许群 " + gid + " " + tbNick.Text.Trim() + "\n\n2 秒后可在「对话」页看到回执。");
        });
        AddBtn(t, "✘ 禁止该群", 470, 74, 120, 30, (s, e) =>
        {
            string gid = Sel(cmbGroups);
            if (gid == null) { MessageBox.Show("请先选择群。"); return; }
            Send("禁止群 " + gid);
            MessageBox.Show("已发送：禁止群 " + gid);
        });
        AddBtn(t, "学群规", 600, 74, 100, 30, (s, e) =>
        {
            string gid = Sel(cmbGroups);
            if (gid == null) { MessageBox.Show("请先选择群。"); return; }
            Send("重学群规 " + gid);
            MessageBox.Show("已发送：重学群规 " + gid);
        });
        AddBtn(t, "看该群消息", 710, 74, 150, 30, (s, e) => { if (Sel(cmbGroups) != null) { curGid = Sel(cmbGroups); tabs.SelectedIndex = 3; RefreshUI(); } });

        // 手动输入群号直接允许（下拉框没数据时也能用）
        var l9 = new Label(); l9.Text = "手动输入群号允许："; l9.SetBounds(470, 8, 160, 20); t.Controls.Add(l9);
        tbGroupManual.SetBounds(600, 6, 140, 24); t.Controls.Add(tbGroupManual);
        AddBtn(t, "允许这个群号", 744, 4, 120, 28, (s, e) =>
        {
            string g = tbGroupManual.Text.Trim();
            if (g == "") { MessageBox.Show("请先输入群号。"); return; }
            Send("允许群 " + g + " " + tbNick.Text.Trim());
            MessageBox.Show("已发送：允许群 " + g + " " + tbNick.Text.Trim());
        });

        lvGroups.SetBounds(10, 140, 870, 396); lvGroups.View = View.Details; lvGroups.FullRowSelect = true; lvGroups.GridLines = true;
        // 「她在该群昵称」= 群友喊她用的名字（不是爸爸的昵称）；「群名片」= NapCat 自动拿到的她账号群名片
        lvGroups.Columns.Add("群名", 250); lvGroups.Columns.Add("群号", 120); lvGroups.Columns.Add("状态", 110);
        lvGroups.Columns.Add("她在该群的昵称（别名）", 190); lvGroups.Columns.Add("自动群名片", 110); lvGroups.Columns.Add("群规", 80);
        t.Controls.Add(lvGroups);
    }

    /// 只读那行：显示 NapCat 自动拿到的"她账号在该群的群名片"
    void RefreshNickAutoLabel()
    {
        try
        {
            if (lblNickAuto == null) return;
            string gid = Sel(cmbGroups);
            if (gid == null) { lblNickAuto.Text = "自动群名片（NapCat 报的，只读）：先在上面选一个群"; return; }
            var groups = ParseGroupsFromConfig(SafeRead(CfgFile));
            string card = "";
            foreach (var g in groups) if (String.Equals(g.id, gid, StringComparison.Ordinal)) card = g.selfNick;
            string alias = "";
            foreach (var g in groups) if (String.Equals(g.id, gid, StringComparison.Ordinal)) alias = g.nick;
            lblNickAuto.Text = "自动群名片（NapCat 报的，只读）：" + (string.IsNullOrEmpty(card) ? "（还没拿到，连上 QQ 后启动时会自动刷）" : card)
                + "　｜　上面那栏填的是**别名**（" + (string.IsNullOrEmpty(alias) ? "现在是空的 → 只用自动群名片" : "现在是「" + alias + "」")
                + "），作用是：别人没 @ 但直接喊名字时，她也知道是在喊她。";
        }
        catch { }
    }


    // ---------- 💬 控制台对话：读写 data\console_chat\{inbox,outbox}.jsonl ----------
    /// 爸爸在这里打的一句 → inbox（她 2 秒内会读走、处理、把回执写进 outbox）
    void SendChat(string textArg)
    {
        string text = (textArg ?? "").Replace("\r", " ").Replace("\n", " ").Trim();
        if (text == "") return;
        // 🔧 开发者模式：在对话里打「开发者模式」/「关闭开发者模式」= 本机开关，**不转发给她**
        if (TryHandleDevCommand(text)) return;
        try
        {
            string dir = Path.Combine(Data, "console_chat");
            Directory.CreateDirectory(dir);
            string line = "{\"t\":" + NowMs() + ",\"from\":\"master\",\"text\":\"" + JsonEscape(text) + "\"}\n";
            File.AppendAllText(Path.Combine(dir, "inbox.jsonl"), line, new UTF8Encoding(false));
            chatRenderSig = "";   // 强制下一轮重画，让这句话立刻出现
            LogLine("[控制台] 对话 → " + SpiritTag() + "：" + text);
            try
            {
                SampleAvatarState();
                if (!avRunning && !ProbablyRunningNow())
                    Warn("她没在跑，这句话先排着（她上线后会自动读到并回答）");
            }
            catch { }
            RefreshUI();
        }
        catch (Exception e) { MessageBox.Show("写入对话失败：" + e.Message); }
    }
    static long NowMs() { return (long)(DateTime.UtcNow - new DateTime(1970, 1, 1)).TotalMilliseconds; }
    static string JsonEscape(string s)
    {
        var sb = new StringBuilder();
        foreach (char c in s ?? "")
        {
            if (c == '"' || c == '\\') sb.Append('\\').Append(c);
            else if (c == '\t') sb.Append("\\t");
            else if (c < ' ') sb.Append(' ');
            else sb.Append(c);
        }
        return sb.ToString();
    }
    /// 只清窗口（inbox/outbox/offset），她的记忆与任务履历不动
    void ClearConsoleChat()
    {
        string dir = Path.Combine(Data, "console_chat");
        foreach (string f in new string[] { "inbox.jsonl", "outbox.jsonl", "offset.json" })
        {
            try { File.WriteAllText(Path.Combine(dir, f), "", new UTF8Encoding(false)); } catch { }
        }
        LogLine("[控制台] 已清空对话窗口（只清显示，记忆不动）");
    }

    /// 对话窗口要显示的内容：inbox + outbox 按时间合并
    static string ChatConvo(int maxLines)
    {
        var rows = new List<string[]>();
        string dir = Path.Combine(Data, "console_chat");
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
                long t = JsonNum(l, "t");
                string text = JsonStr(l, "text");
                if (text == "") continue;
                string who = f.StartsWith("inbox") ? "爸爸" : "霄";
                rows.Add(new string[] { t.ToString(), who, text, JsonStr(l, "kind") });
            }
        }
        rows.Sort(delegate (string[] a, string[] b) { return long.Parse(a[0]).CompareTo(long.Parse(b[0])); });
        var sb = new StringBuilder();
        if (rows.Count == 0)
        {
            sb.Append("（还没有对话）\r\n\r\n");
            sb.Append("在这里直接跟「霄」说话就行 —— 聊天、派活、下指令都可以，不用开 QQ：\r\n");
            sb.Append("  帮我把上周的群聊整理成一份 Word 周报，放到我的文档目录\r\n");
            sb.Append("  在 中枢 群里说一句：今晚十点开黑\r\n");
            sb.Append("  状态 / 群列表 / 允许群 123456789 / 私聊白名单 / 帮助\r\n\r\n");
            sb.Append("她做的事和她本体完全同步（同一套工具、记忆、任务履历）；回复只显示在这里，不往 QQ 发。\r\n");
            return sb.ToString();
        }
        int s = Math.Max(0, rows.Count - maxLines);
        for (int i = s; i < rows.Count; i++)
        {
            string t = "";
            try { t = new DateTime(1970, 1, 1).AddMilliseconds(long.Parse(rows[i][0])).ToLocalTime().ToString("MM-dd HH:mm:ss"); } catch { }
            string kind = rows[i][3];
            string mark = rows[i][1] == "霄" && kind == "task" ? "（做事回报）" : "";
            sb.Append("[").Append(t).Append("] ").Append(rows[i][1]).Append(mark).Append("：").Append(rows[i][2]).Append("\r\n");
        }
        return sb.ToString();
    }

    /// 指令台用：从面板日志里只挑"我的指令 ↔ 她的回执"这几类行（原始日志挪到按钮后面）
    static string MasterConvo(int maxLines)
    {
        var keep = new List<string>();
        try
        {
            foreach (string l in TailLines(LogFile, 6000))
            {
                if (l.IndexOf("▶ 面板指令:") >= 0 || l.IndexOf("[回复爸爸]") >= 0 || l.IndexOf("[回复主人]") >= 0
                    || l.IndexOf("爸爸指令通道") >= 0 || l.IndexOf("✘ 指令失败") >= 0 || l.IndexOf("本机控制台指令") >= 0
                    || l.IndexOf("🧬 自我升级") >= 0 || l.IndexOf("↩ 已回滚") >= 0 || l.IndexOf("🐕 看门狗") >= 0
                    || l.IndexOf("私聊发给爸爸") >= 0)
                    keep.Add(l.Trim());
            }
        }
        catch { }
        var sb = new StringBuilder();
        if (keep.Count == 0)
        {
            sb.Append("（还没有指令记录）\r\n\r\n");
            sb.Append("用法：上面输入框打一句指令 → 回车。例如：\r\n");
            sb.Append("  状态              她回一句现在什么情况\r\n");
            sb.Append("  群列表            她加入的所有群\r\n");
            sb.Append("  允许群 123456789  让某个群能说话（支持群名）\r\n");
            sb.Append("  私聊白名单        现在谁能私聊她、谁在用临时通道\r\n");
            sb.Append("  记忆 老张欠我一顿饭   让她长期记住一件事\r\n");
            sb.Append("  作息 / 晚点睡 2:30 / 现在睡   作息控制\r\n");
            sb.Append("  帮助              全部指令\r\n");
            return sb.ToString();
        }
        int s = Math.Max(0, keep.Count - maxLines);
        for (int i = s; i < keep.Count; i++) sb.Append(keep[i]).Append("\r\n");
        return sb.ToString();
    }

    // ---------------- 任务记录页（2026-09-29 爸爸要的：能看"完成过的任务"的记录）----------------
    // 数据源就是她自己的任务履历 data\persona\tasks_<群号>.md（控制台通道是 tasks_console.md），
    // 直接把 markdown 表格读出来列成清单：时间 / 谁要求的 / 做了什么 / 产物证据 / 结果。
    // 这一页跟她本体是同一份数据 —— 她在 QQ 里做的、在控制台里做的，都在这儿。


    /// 任务履历文件：data\persona\tasks_<key>.md
    static string TaskFileOf(string key)
    {
        return Path.Combine(PersonaDir(), "tasks_" + key + ".md");
    }
    /// 读一个任务履历文件里的表格行 → "时间 | 谁 | 做了什么 | 证据 | 结果"
    static List<string[]> ReadTaskRows(string file)
    {
        var rows = new List<string[]>();
        try
        {
            if (!File.Exists(file)) return rows;
            foreach (string line in File.ReadAllLines(file, Encoding.UTF8))
            {
                if (!line.StartsWith("|")) continue;
                string[] cells = line.Trim().Trim('|').Split('|');
                if (cells.Length < 5) continue;
                for (int i = 0; i < cells.Length; i++) cells[i] = cells[i].Trim();
                if (!Regex.IsMatch(cells[0], @"^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$")) continue;
                rows.Add(cells);
            }
        }
        catch { }
        return rows;
    }


    void BuildMsg()
    {
        var t = new TabPage("消息流"); tabs.TabPages.Add(t);
        cmbMsg.SetBounds(10, 14, 380, 26); cmbMsg.DropDownStyle = ComboBoxStyle.DropDownList;
        cmbMsg.SelectedIndexChanged += (s, e) => { if (refreshing) return; curGid = Sel(cmbMsg) ?? curGid; RefreshUI(); };
        t.Controls.Add(cmbMsg);
        AddBtn(t, "刷新", 400, 12, 90, 30, (s, e) => RefreshUI());
        tbSay.SetBounds(10, 50, 600, 26); t.Controls.Add(tbSay);
        AddBtn(t, "以霄身份发送", 620, 48, 150, 30, (s, e) => { if (curGid != "" && tbSay.Text.Trim() != "") { Send("说 " + curGid + " " + tbSay.Text.Trim()); tbSay.Text = ""; } });
        lbMsg.SetBounds(10, 90, 770, 440); lbMsg.Font = new Font("Consolas", 9f); t.Controls.Add(lbMsg);
        // 🩸 2026-10-08 爸爸："消息流也有类似问题" —— 以前每 2 秒 Items.Clear() + 重填 60 条，
        //   于是 ① 视口每 2 秒被顶回顶部（得自己拉到底）② 你在看历史时也被拽走 ③ 一闪一闪。
        //   现在：**只在真有新消息时追加**，并且"本来就贴着底"才自动跟着走；用户自己滚开了就不动。
        lbMsg.SelectedIndexChanged += delegate { NoteMsgStreamUserScroll(); };
        lbMsg.MouseWheel += delegate (object s2, MouseEventArgs e2)
        {
            try
            {
                // ListBox 自己会滚，这里只更新"还跟不跟着最新一条走"
                msgStreamStick = MsgStreamAtBottom();
            }
            catch { }
        };
        lbMsg.MouseDown += delegate { try { msgStreamStick = MsgStreamAtBottom(); } catch { } };
        lbMsg.KeyDown += delegate { try { msgStreamStick = MsgStreamAtBottom(); } catch { } };
    }

    /// <summary>消息流：现在是不是贴着最新一条（自测/排查用）</summary>
    bool MsgStreamAtBottom()
    {
        try
        {
            if (lbMsg.Items.Count == 0) return true;
            int lastVisible = lbMsg.TopIndex + (lbMsg.ClientSize.Height / Math.Max(1, lbMsg.ItemHeight)) - 1;
            return lastVisible >= lbMsg.Items.Count - 2;
        }
        catch { return true; }
    }

    /// <summary>点选/滚轮之后重新判断"还要不要跟着最新走"（自测也能直接调）</summary>
    internal void NoteMsgStreamUserScroll() { try { msgStreamStick = MsgStreamAtBottom(); } catch { } }

    public int MsgStreamCount() { try { return lbMsg.Items.Count; } catch { return 0; } }
    public int MsgStreamTopForTest() { try { return lbMsg.TopIndex; } catch { return -1; } }
    /// UITEST7 用：把"当前群"设成测试群（不动用户的真实选择，测完自己会切回去）
    public void SetCurGidForTest(string gid) { curGid = gid == null ? "" : gid; }
    /// <summary>自测用：切到第 n 个页签（`tabs` 字段不是 public，PowerShell 反射拿不到，只能由内部代劳）</summary>
    public void SwitchToTabForTest(int idx) { try { tabs.SelectedIndex = idx; } catch { } }
    internal bool MsgStreamStick() { return msgStreamStick; }
    public string MsgStreamInfo()
    {
        try
        {
            return "items=" + lbMsg.Items.Count + " top=" + lbMsg.TopIndex + " itemH=" + lbMsg.ItemHeight
                + " clientH=" + lbMsg.ClientSize.Height + " stick=" + msgStreamStick
                + " atBottom=" + MsgStreamAtBottom() + " gid=" + msgStreamGid;
        }
        catch (Exception e) { return "err:" + e.Message; }
    }

    void BuildMem()
    {
        // 爸爸 2026-09-26 的分类口径：记忆分两类，**编号与顺序不许变**：
        //   ① 每日群记忆（按天、按群） ② 群友记忆（按群友、跨天累积）
        // 再加上原来就有、控件一个没动的两块（③ 每日总结（按群）④ 记忆（全局 / 本群））——
        // 全是**页内子页签**，顶层页签仍然是 9 个。
        var t = new TabPage("记忆"); tabs.TabPages.Add(t);
        memSub.Dock = DockStyle.Fill;
        memSub.Appearance = TabAppearance.FlatButtons;      // 扁平头，配色跟皮肤走
        tabDaily = new TabPage("① 每日群记忆");
        tabArc = new TabPage("② 群友记忆");
        tabMemSum = new TabPage("③ 每日总结（每个群的日志）");
        tabMemOld = new TabPage("④ 记忆（全局 / 本群）");
        memSub.TabPages.Add(tabDaily);
        memSub.TabPages.Add(tabArc);
        memSub.TabPages.Add(tabMemSum);
        memSub.TabPages.Add(tabMemOld);
        t.Controls.Add(memSub);
        BuildMemDaily(tabDaily);
        BuildMemMembers(tabArc);
        BuildMemSummary(tabMemSum);
        BuildMemOld(tabMemOld);
    }

    /// 记忆页 · 子页签②：原有控件（全局记忆 / 本群专属记忆 / 追加按钮）—— 坐标与逻辑与原实现一字不差
    void BuildMemOld(TabPage t)
    {
        var l1 = new Label(); l1.Text = "全局记忆（所有群共享）· 🧠 霄自己写的，可人工修正"; l1.SetBounds(10, 10, 500, 20); t.Controls.Add(l1);
        tbGlobalMem.SetBounds(10, 32, 770, 90); tbGlobalMem.Multiline = true; tbGlobalMem.ReadOnly = true; tbGlobalMem.ScrollBars = ScrollBars.Vertical; tbGlobalMem.Font = new Font("Consolas", 9f); t.Controls.Add(tbGlobalMem);
        tbGAdd.SetBounds(10, 128, 600, 26); t.Controls.Add(tbGAdd);
        AddBtn(t, "追加全局记忆", 620, 126, 160, 30, (s, e) => { if (tbGAdd.Text.Trim() != "") { Send("记忆 " + tbGAdd.Text.Trim()); tbGAdd.Text = ""; } });

        var l2 = new Label(); l2.Text = "本群专属记忆（绝不与其他群混用）· 🧠 霄自己写的，可人工修正"; l2.SetBounds(10, 166, 600, 20); t.Controls.Add(l2);
        cmbMem.SetBounds(10, 188, 380, 26); cmbMem.DropDownStyle = ComboBoxStyle.DropDownList;
        cmbMem.SelectedIndexChanged += (s, e) => { if (refreshing) return; RefreshUI(); };
        t.Controls.Add(cmbMem);
        tbGroupMem.SetBounds(10, 222, 770, 140); tbGroupMem.Multiline = true; tbGroupMem.ReadOnly = true; tbGroupMem.ScrollBars = ScrollBars.Vertical; tbGroupMem.Font = new Font("Consolas", 9f); t.Controls.Add(tbGroupMem);
        tbLAdd.SetBounds(10, 370, 480, 26); t.Controls.Add(tbLAdd);
        AddBtn(t, "追加到本群", 500, 368, 120, 30, (s, e) => { if (Sel(cmbMem) != null && tbLAdd.Text.Trim() != "") { Send("记住群 " + Sel(cmbMem) + " " + tbLAdd.Text.Trim()); tbLAdd.Text = ""; } });
        tbPerson.SetBounds(10, 406, 480, 26); t.Controls.Add(tbPerson);
        AddBtn(t, "记群友（QQ或昵称 描述）", 500, 404, 250, 30, (s, e) =>
        {
            if (Sel(cmbMem) == null || tbPerson.Text.Trim() == "") return;
            string v = tbPerson.Text.Trim(); int i = v.IndexOf(' ');
            string who = i < 0 ? v : v.Substring(0, i);
            string body = i < 0 ? "" : v.Substring(i + 1);
            Send("记人 " + Sel(cmbMem) + " " + who + " " + body); tbPerson.Text = "";
        });
    }

    // ================= 任务E：记忆页 · 子页签①「每日群记忆」/ ②「群友记忆」=================
    // 爸爸 2026-09-26 的分类口径：**两类，编号与顺序不许变**
    //   ① 每日群记忆 = 按天按群：groups\<群号>\daily_<YYYY-MM-DD>.md（今天群里发生了什么 /
    //                  今天新见到的群规·黑话·梗·重要事件 / 今天每个人在群里怎么样）
    //                  ＋ groups\<群号>\group.md（群级**长期**记忆，跨天累积）
    //   ② 群友记忆   = 按群友：groups\<群号>\<QQ>.md（他一个人的档案：称呼/偏好/关系/历史要点，跨天累积）
    // 两类的文件名与内容都不许混；面板只读展示（可复制），数据由「霄」自己在夜间记忆归档里写。
    static string GroupsRoot() { return Path.Combine(PersonaDir(), "groups"); }
    static string GroupDirOf(string gid) { return Path.Combine(GroupsRoot(), gid); }
    static string DailyPathOf(string gid, string date) { return Path.Combine(GroupDirOf(gid), "daily_" + date + ".md"); }

    /// 有记忆的群号：groups\ 下的子目录（新结构）+ data\persona\ 下老文件名兜底
    static List<string> ArcGroupIds()
    {
        var ids = new List<string>();
        try
        {
            string dir = GroupsRoot();
            if (Directory.Exists(dir))
                foreach (string d in Directory.GetDirectories(dir))
                {
                    string g = Path.GetFileName(d);
                    if ((Regex.IsMatch(g, @"^\d{4,}$") || g == "dm") && !ids.Contains(g)) ids.Add(g);
                }
        }
        catch { }
        try
        {
            string dir = PersonaDir();
            if (Directory.Exists(dir))
                foreach (string f in Directory.GetFiles(dir, "*.md"))
                {
                    string g = GidFromPersonaFileName(Path.GetFileName(f));
                    if (g != "" && !ids.Contains(g)) ids.Add(g);
                }
        }
        catch { }
        ids.Sort(StringComparer.Ordinal);
        return ids;
    }

    /// 某个群有哪几天的每日群记忆（daily_<日期>.md，**新的在前**）
    static List<string> DayDatesOf(string gid)
    {
        var list = new List<string>();
        try
        {
            string dir = GroupDirOf(gid);
            if (Directory.Exists(dir))
                foreach (string f in Directory.GetFiles(dir, "daily_*.md"))
                {
                    var m = Regex.Match(Path.GetFileName(f), @"^daily_(\d{4}-\d{2}-\d{2})\.md$");
                    if (m.Success && !list.Contains(m.Groups[1].Value)) list.Add(m.Groups[1].Value);
                }
        }
        catch { }
        list.Sort();
        list.Reverse();
        return list;
    }

    /// 群友清单的一行（② 群友记忆用）
    class ArcMember
    {
        public string Qq = "";
        public string Name = "";
        public string Last = "";
        public int Points = 0;
    }

    /// 某个群的群友清单：优先读派生索引 people.md；没有就扫 <QQ>.md 的文件头（只读）
    /// 注意：daily_<日期>.md / group.md / people.md 都不是群友档案，绝不混进来。
    static List<ArcMember> ArcMembersOf(string gid)
    {
        var list = new List<ArcMember>();
        string dir = GroupDirOf(gid);
        try
        {
            string idx = SafeRead(Path.Combine(dir, "people.md"));
            foreach (string line in idx.Replace("\r\n", "\n").Split('\n'))
            {
                var m = Regex.Match(line, @"^\|\s*(.*?)\s*\|\s*(\d{4,})\s*\|\s*(\d{4}-\d{2}-\d{2} \d{2}:\d{2}(?::\d{2})?)\s*\|\s*(\d+)\s*\|\s*$");
                if (!m.Success) continue;
                var mm = new ArcMember();
                mm.Name = m.Groups[1].Value.Trim();
                mm.Qq = m.Groups[2].Value;
                mm.Last = m.Groups[3].Value;
                int n = 0; int.TryParse(m.Groups[4].Value, out n);
                mm.Points = n;
                list.Add(mm);
            }
        }
        catch { }
        // 🩸 2026-10-13 爸爸："现在是不是以前的记忆不会显示？"
        //   查清了：people.md 是**派生清单**，每个群最多列 members_per_group 人（原来是 100）；
        //   而档案文件是每个群友一份，实测已经到 172 个 → 多出来的人**不在下拉里、记忆页点都点不到**，
        //   看起来就像"以前的记忆不显示了"。现在**以文件为准**：people.md 里没有的，也从目录里补进来。
        try
        {
            var known = new HashSet<string>();
            foreach (var x in list) known.Add(x.Qq);
            if (Directory.Exists(dir))
                foreach (string f in Directory.GetFiles(dir, "*.md"))
                {
                    string fn = Path.GetFileName(f);
                    if (!Regex.IsMatch(fn, @"^\d{4,}\.md$")) continue;
                    string qq = fn.Substring(0, fn.Length - 3);
                    if (known.Contains(qq)) continue;
                    string txt = SafeRead(f);
                    if (txt.Trim() == "") continue;
                    var mm = new ArcMember();
                    mm.Qq = qq;
                    var nm = Regex.Match(txt, @"^#\s*群友档案\s*·\s*(.+?)（\d{4,}）", RegexOptions.Multiline);
                    mm.Name = nm.Success ? nm.Groups[1].Value.Trim() : qq;
                    var lt = Regex.Match(txt, @"最近说话\s*(\d{4}-\d{2}-\d{2} \d{2}:\d{2}(?::\d{2})?)");
                    mm.Last = lt.Success ? lt.Groups[1].Value : "";
                    var pc = Regex.Match(txt, @"共\s*(\d+)\s*条要点");
                    int n2 = 0; if (pc.Success) int.TryParse(pc.Groups[1].Value, out n2);
                    mm.Points = n2;
                    list.Add(mm);
                }
        }
        catch { }
        if (list.Count == 0)
        {
            try
            {
                if (Directory.Exists(dir))
                    foreach (string f in Directory.GetFiles(dir, "*.md"))
                    {
                        string fn = Path.GetFileName(f);
                        if (!Regex.IsMatch(fn, @"^\d{4,}\.md$")) continue;
                        string txt = SafeRead(f);
                        var mm = new ArcMember();
                        mm.Qq = fn.Substring(0, fn.Length - 3);
                        var nm = Regex.Match(txt, @"^#\s*群友档案\s*·\s*(.+?)（\d{4,}）", RegexOptions.Multiline);
                        mm.Name = nm.Success ? nm.Groups[1].Value.Trim() : mm.Qq;
                        var lt = Regex.Match(txt, @"最近说话\s*(\d{4}-\d{2}-\d{2} \d{2}:\d{2}(?::\d{2})?)");
                        mm.Last = lt.Success ? lt.Groups[1].Value : "";
                        var pc = Regex.Match(txt, @"共\s*(\d+)\s*条要点");
                        int n = 0; if (pc.Success) int.TryParse(pc.Groups[1].Value, out n);
                        mm.Points = n;
                        list.Add(mm);
                    }
            }
            catch { }
        }
        list.Sort(delegate (ArcMember a, ArcMember b)
        {
            int c = string.CompareOrdinal(b.Last, a.Last);
            if (c != 0) return c;
            return string.CompareOrdinal(a.Qq, b.Qq);
        });
        return list;
    }

    /// 只读、可滚动、可复制的等宽文本框（跟子页签③的三块一个样式）
    static void SetupMono(TextBox tb, bool wrap)
    {
        tb.Multiline = true;
        tb.ReadOnly = true;
        tb.WordWrap = wrap;
        tb.ScrollBars = wrap ? ScrollBars.Vertical : ScrollBars.Both;
        tb.HideSelection = false;
        tb.Font = new Font("Consolas", 9f);
    }

    // ---------------- ① 每日群记忆 ----------------
    void BuildMemDaily(TabPage t)
    {
        var bottom = new Panel();
        bottom.Dock = DockStyle.Bottom;
        bottom.Height = 58;
        btnDayRefresh.Text = "🔄 重新读取";
        btnDayRefresh.Dock = DockStyle.Left;
        btnDayRefresh.Width = 130;
        btnDayRefresh.Click += delegate { RefreshMemDaily(true); };
        lblDayStat.AutoSize = false;
        lblDayStat.Dock = DockStyle.Fill;
        lblDayStat.Font = new Font("Microsoft YaHei UI", 8.5f);
        lblDayStat.Text = "正在读取 data\\persona\\groups\\<群号>\\daily_*.md …";
        bottom.Controls.Add(lblDayStat);
        bottom.Controls.Add(btnDayRefresh);
        lblDayStat.BringToFront();
        t.Controls.Add(bottom);

        var body = new Panel();
        body.Dock = DockStyle.Fill;

        // 右：一叠可收起/展开的"每一天"卡片（最新的一天默认展开；最后一张是群级长期记忆）
        // 注：tbDayDaily / tbDayGroup 现在只当数据载体（不进界面），离线自检仍读它们的 Text
        var right = new Panel();
        right.Dock = DockStyle.Fill;
        SetupMono(tbDayDaily, true);
        SetupMono(tbDayGroup, false);
        pnlDayCards.Dock = DockStyle.Fill;
        pnlDayCards.AutoScroll = true;
        if (dayHeadFont == null) dayHeadFont = new Font("Microsoft YaHei UI", 10.5f, FontStyle.Bold);
        if (dayBodyFont == null) dayBodyFont = new Font("Consolas", 9f);
        right.Controls.Add(pnlDayCards);
        // 窗口大小变了 → 卡片宽度要跟着重排（否则第一次布局时卡片是按"还没展开的小尺寸"画的，会挤成一条）
        pnlDayCards.SizeChanged += delegate
        {
            if (dayResizing) return;
            int w = pnlDayCards.ClientSize.Width;
            if (Math.Abs(w - lastDayCardsW) < 24) return;
            lastDayCardsW = w;
            dayResizing = true;
            try { dayCardsSig = ""; FillMemDaily(); }
            catch { }
            finally { dayResizing = false; }
        };

        // 中：日期列表（这个群有哪几天的每日群记忆）
        var mid = new Panel();
        mid.Dock = DockStyle.Left;
        mid.Width = 196;
        lblDaysHdr.Dock = DockStyle.Top;
        lblDaysHdr.Height = 24;
        lblDaysHdr.Font = new Font("Microsoft YaHei UI", 9f);
        lblDaysHdr.Text = "哪几天（新的在上）";
        lbDays.Dock = DockStyle.Fill;
        lbDays.IntegralHeight = false;
        lbDays.Font = new Font("Microsoft YaHei UI", 9.5f);
        lbDays.SelectedIndexChanged += delegate
        {
            if (dayInList) return;
            int i = lbDays.SelectedIndex;
            if (i < 0 || i >= dayDates.Count) return;
            if (dayDates[i] == daySelDate) return;
            daySelDate = dayDates[i];
            dayForceOpenDate = daySelDate;    // 点日期 = 想立刻看那一天 → 强制展开它的卡片
            FillMemDaily();
        };
        mid.Controls.Add(lbDays);
        mid.Controls.Add(lblDaysHdr);
        lbDays.BringToFront();

        // 左：群列表（含「全部 / 概览」）
        var left = new Panel();
        left.Dock = DockStyle.Left;
        left.Width = 208;
        lblDayGrpHdr.Dock = DockStyle.Top;
        lblDayGrpHdr.Height = 24;
        lblDayGrpHdr.Font = new Font("Microsoft YaHei UI", 9f);
        lblDayGrpHdr.Text = "群（选一个看它的每日记忆）";
        lbDayGroups.Dock = DockStyle.Fill;
        lbDayGroups.IntegralHeight = false;
        lbDayGroups.Font = new Font("Microsoft YaHei UI", 9.5f);
        lbDayGroups.SelectedIndexChanged += delegate
        {
            if (dayInList) return;
            int i = lbDayGroups.SelectedIndex;
            if (i < 0 || i >= dayKeys.Count) return;
            string k = dayKeys[i];
            if (k == daySelGid) return;
            daySelGid = k;
            daySelDate = "";                 // 换群 → 重新挑最新的一天
            FillMemDaily();
        };
        left.Controls.Add(lbDayGroups);
        left.Controls.Add(lblDayGrpHdr);
        lbDayGroups.BringToFront();

        body.Controls.Add(right);
        body.Controls.Add(mid);
        body.Controls.Add(left);
        right.BringToFront();
        t.Controls.Add(body);
        body.BringToFront();
    }

    /// 重建群列表 / 日期列表（内容没变就不重建），再填两块内容
    void RefreshMemDaily(bool rebuild)
    {
        try
        {
            var names = GroupNames();
            var ids = ArcGroupIds();
            var items = new List<string>();
            var keys = new List<string>();
            int totalDays = 0;
            items.Add("全部 / 概览"); keys.Add(DayAllKey);
            foreach (string g in ids)
            {
                string nm = names.ContainsKey(g) ? names[g] : "";
                string label = nm == "" ? g : (nm + " · " + g);
                int n = DayDatesOf(g).Count;
                totalDays += n;
                items.Add(label + "（" + n + " 天）"); keys.Add(g);
            }
            dayGroupCount = ids.Count;
            dayDateCount = totalDays;
            string sig = string.Join("\n", items.ToArray());
            if (rebuild || sig != dayGrpSig)
            {
                string keepKey = daySelGid;
                dayInList = true;
                try
                {
                    lbDayGroups.BeginUpdate();
                    lbDayGroups.Items.Clear();
                    for (int i = 0; i < items.Count; i++) lbDayGroups.Items.Add(items[i]);
                    lbDayGroups.EndUpdate();
                }
                finally { dayInList = false; }
                dayKeys = keys;
                dayGrpSig = sig;
                int idx = dayKeys.IndexOf(keepKey);
                if (idx < 0) { idx = 0; keepKey = DayAllKey; }
                daySelGid = keepKey;
                if (lbDayGroups.SelectedIndex != idx)
                {
                    dayInList = true;
                    try { lbDayGroups.SelectedIndex = idx; }
                    finally { dayInList = false; }
                }
            }
            FillMemDaily();
        }
        catch { }
    }

    /// 按当前选中项填：① 日期列表 + 那一天的每日群记忆 + 该群的群级长期记忆（group.md）
    void FillMemDaily()
    {
        try
        {
            bool all = daySelGid == DayAllKey;
            var gids = all ? ArcGroupIds() : new List<string>(new string[] { daySelGid });

            // 日期列表（"全部 / 概览"时把所有群的日期并起来，重复的只留一份）
            var dates = new List<string>();
            foreach (string g in gids)
                foreach (string d in DayDatesOf(g))
                    if (!dates.Contains(d)) dates.Add(d);
            dates.Sort();
            dates.Reverse();
            string dsig = string.Join("\n", dates.ToArray());
            if (dsig != dayDateSig)
            {
                dayInList = true;
                try
                {
                    lbDays.BeginUpdate();
                    lbDays.Items.Clear();
                    foreach (string d in dates) lbDays.Items.Add(d);
                    lbDays.EndUpdate();
                }
                finally { dayInList = false; }
                dayDateSig = dsig;
            }
            dayDates = dates;
            // 选中的日期：换群之后一定是"这个群里存在的某一天"（列表没变也要重新认一次，
            // 否则切群时 daySelDate 还空着，右边就成了"还没有每日群记忆"）
            int didx = dayDates.IndexOf(daySelDate);
            if (didx < 0) didx = dates.Count > 0 ? 0 : -1;
            daySelDate = didx >= 0 ? dayDates[didx] : "";
            if (didx >= 0 && lbDays.SelectedIndex != didx)
            {
                dayInList = true;
                try { lbDays.SelectedIndex = didx; }
                finally { dayInList = false; }
            }
            lblDaysHdr.Text = "哪几天（新的在上，共 " + dates.Count + " 天）";

            // ---- ① 每日群记忆：一天一张可收起/展开的卡片 ----
            // 语义（爸爸 2026-09-27 强调）：这是**霄自己总结的"今天发生了什么"**，
            // 一个群一份、每个群都不一样 → 单群模式只渲染这个群的那几天；
            // 「全部 / 概览」按群分段，各群的卡片绝不混在一起。
            var cards = new List<DayCard>();
            var sbd = new StringBuilder();          // 数据载体（离线自检读它）
            var sbg = new StringBuilder();
            if (dates.Count == 0) daySelDate = "";
            if (daySelDate == "")
            {
                sbd.Append("（还没有任何每日群记忆。）\r\n\r\n");
                sbd.Append("① 每日群记忆 是「霄」在**夜间记忆归档**里写的：一天一份 daily_<日期>.md，\r\n");
                sbd.Append("内容是「今天群里发生了什么 / 今天新见到的群规·黑话·梗·重要事件 / 今天每个人在群里怎么样」。\r\n");
                sbd.Append("等下一次夜间整理之后，这里就会出现那一天的记忆。\r\n");
                if (!all)
                    cards.Add(new DayCard { Key = "empty:" + daySelGid, Head = "这个群还没有每日群记忆", Body = "等下一次夜间整理（凌晨那次睡眠）之后，这里就会出现「" + GroupNameOf(daySelGid) + "」每天的总结。", DefaultOpen = true });
            }
            else if (all)
            {
                sbd.Append("【全部 / 概览】各群的每日群记忆（① 按天按群；每个群都不一样）\r\n\r\n");
                foreach (string g in gids)
                {
                    var ds = DayDatesOf(g);
                    if (ds.Count == 0) continue;
                    string nm = GroupNameOf(g);
                    cards.Add(new DayCard { Section = true, Key = "sec:" + g, Head = "群 " + g + (nm == "" ? "" : "（" + nm + "）") + "　共 " + ds.Count + " 天" });
                    sbg.Append("══════ 群 ").Append(g).Append(" ══════\r\n");
                    int shown = 0;
                    foreach (string d in ds)
                    {
                        string raw = SafeRead(DailyPathOf(g, d));
                        if (raw.Trim() == "") continue;
                        sbd.Append("──── 群 ").Append(g).Append(" · ").Append(d).Append(" ────\r\n").Append(StripMemoryMeta(raw)).Append("\r\n\r\n");
                        cards.Add(MakeDayCard(g, d, raw, 0, true));
                        shown++;
                    }
                    if (shown == 0) cards.Add(new DayCard { Key = "empty:" + g, Head = "（这个群还没有内容）", Section = false });
                }
                if (cards.Count == 0)
                    cards.Add(new DayCard { Key = "empty:all", Head = "哪个群都还没有每日群记忆", Body = "等夜间整理跑过一次就会有。", DefaultOpen = true });
            }
            else
            {
                string f = DailyPathOf(daySelGid, daySelDate);
                sbd.Append("══════ 群 ").Append(daySelGid).Append(" · ").Append(daySelDate)
                   .Append(" 的每日群记忆（① 按天按群）══════\r\n");
                sbd.Append("文件：").Append(f).Append("（霄自己写的，可人工修正）\r\n\r\n");
                int newest = 0;
                var ds = DayDatesOf(daySelGid);
                int idx = ds.IndexOf(daySelDate);
                if (idx >= 0) newest = idx;                       // 列表是"新的在前"，idx=0 就是最新的一天
                foreach (string d in ds)
                {
                    string raw = SafeRead(DailyPathOf(daySelGid, d));
                    if (raw.Trim() == "") continue;
                    // 默认展开"当前选中的那天"（= 最新的那天）；别的卡片默认收起
                    cards.Add(MakeDayCard(daySelGid, d, raw, 0, d == daySelDate));
                }
                string rawSel = SafeRead(f);
                if (rawSel.Trim() == "") sbd.Append("（这一天还没有每日群记忆）\r\n");
                else sbd.Append(StripMemoryMeta(rawSel)).Append("\r\n");
                if (newest < 0) newest = 0;
            }
            SetMonoText(tbDayDaily, sbd.ToString(), ref dayDailyShown, ref dayDailySets);

            // 群级长期记忆（group.md，跨天累积；跟"某一天"分开，做成最后一张卡片）
            if (all)
            {
                sbg.Append("【全部 / 概览】各群的群级长期记忆（group.md，跨天累积的群规/黑话/梗/重要事件）｜共 ")
                   .Append(gids.Count).Append(" 个群\r\n\r\n");
                if (gids.Count == 0) sbg.Append("（data\\persona\\groups\\ 下还没有任何群）\r\n");
                foreach (string g in gids)
                {
                    sbg.Append("══════ 群 ").Append(g).Append("　groups\\").Append(g).Append("\\group.md ══════\r\n");
                    string txt = SafeRead(Path.Combine(GroupDirOf(g), "group.md"));
                    if (txt.Trim() == "") sbg.Append("（这个群还没有群级长期记忆——霄会在夜间记忆归档里慢慢攒）\r\n");
                    else sbg.Append(StripMemoryMeta(txt)).Append("\r\n");
                    sbg.Append("\r\n");
                }
            }
            else
            {
                string gf = Path.Combine(GroupDirOf(daySelGid), "group.md");
                sbg.Append("══════ 群 ").Append(daySelGid).Append(" 的群级长期记忆（群规/黑话/梗/重要事件）══════\r\n");
                sbg.Append("文件：").Append(gf).Append("（跨天累积的，不是某一天的；某一天的看上面的卡片）\r\n\r\n");
                string txt = SafeRead(gf);
                if (txt.Trim() == "") sbg.Append("（这个群还没有群级长期记忆——霄会在夜间记忆归档里慢慢攒）\r\n");
                else sbg.Append(StripMemoryMeta(txt)).Append("\r\n");
                cards.Add(new DayCard
                {
                    Key = "group:" + daySelGid,
                    Head = "群级长期记忆（跨天累积的群规 / 黑话 / 梗 / 重要事件）",
                    Body = StripMemoryTitle(StripMemoryMeta(txt)),
                });
            }
            SetMonoText(tbDayGroup, sbg.ToString(), ref dayGroupShown, ref dayGroupSets);

            // 内容签名：只有"内容真的变了"才重建卡片（不然每 10 秒重读会把展开状态和滚动位置冲掉）
            var sig = new StringBuilder();
            foreach (var c in cards) sig.Append(c.Key).Append('|').Append(c.Head).Append('|').Append(c.Body.Length).Append('\n');
            string sigS = sig.ToString();
            // 中间那个日期列表点了一下 → 把那一天的卡片强制展开（内容没变也要重建，否则点日期看不出反应）
            bool forceOpen = false;
            if (dayForceOpenDate != "")
            {
                foreach (var c in cards)
                    if (!c.Section && c.Key.EndsWith("|" + dayForceOpenDate, StringComparison.Ordinal)) { dayExpanded[c.Key] = true; forceOpen = true; }
                dayForceOpenDate = "";
            }
            if (sigS != dayCardsSig || forceOpen)
            {
                dayCardsSig = sigS;
                RebuildDayCards(cards);
            }

            dayReadAt = DateTime.Now;
            UpdateDayStat();
        }
        catch { }
    }

    // ---------------- ① 每日群记忆：可收起/展开的"每一天"卡片 ----------------
    // 爸爸 2026-09-27：「每一天的记忆做成可以收起和展开的；每日群记忆是她总结的，是描述今天发生的事情，
    //                  每个群都不一样」——所以一张卡片 = 某个群 + 某一天，标题上是那天的统计，正文才是她的总结。
    sealed class DayCard
    {
        public string Key = "";      // "gid|date" / "group:gid" / "sec:gid" / "empty:..."
        public string Head = "";     // 标题行（卡片头）
        public string Body = "";     // 正文（收起时不显示）
        public bool Section = false; // 分段标题（「全部/概览」里按群分段），不做收起展开
        public bool DefaultOpen = false;
    }

    /// 某个群某个群名的显示用名字（空 = 没有）
    static string GroupNameOf(string gid)
    {
        try
        {
            var names = GroupNames();
            return names.ContainsKey(gid) ? names[gid] : "";
        }
        catch { return ""; }
    }

    /// 从 daily 文件开头那行 `>` 里抠出统计（"今天的事 3 条 · 群规/黑话/梗 1 条 · 今日人物 12 人"）
    static string DayStatsOf(string raw)
    {
        try
        {
            foreach (string line in (raw ?? "").Replace("\r\n", "\n").Split('\n'))
            {
                string t = line.Trim();
                if (!t.StartsWith(">")) continue;
                var parts = t.TrimStart('>').Trim().Split('｜');
                if (parts.Length >= 2) return parts[parts.Length - 1].Trim();
            }
        }
        catch { }
        return "";
    }

    /// 去掉正文开头那行 `# 标题`（卡片头已经写了日期和群名，正文里再来一遍是重复）
    static string StripMemoryTitle(string txt)
    {
        var lines = new List<string>((txt ?? "").Replace("\r\n", "\n").Split('\n'));
        int i = 0;
        while (i < lines.Count && lines[i].Trim() == "") i++;
        if (i < lines.Count && lines[i].TrimStart().StartsWith("#")) lines.RemoveAt(i);
        return string.Join("\r\n", lines.ToArray()).Trim();
    }

    DayCard MakeDayCard(string gid, string date, string raw, int seq, bool defaultOpen)
    {
        string wd = "";
        try { var d = DateTime.ParseExact(date, "yyyy-MM-dd", null); wd = " 周" + "日一二三四五六"[(int)d.DayOfWeek]; } catch { }
        string nm = GroupNameOf(gid);
        string stats = DayStatsOf(raw);
        string head = date + wd + (nm == "" ? "" : "　" + nm) + (stats == "" ? "" : "　｜　" + stats);
        return new DayCard
        {
            Key = gid + "|" + date,
            Head = head,
            Body = StripMemoryTitle(StripMemoryMeta(raw)),
            DefaultOpen = defaultOpen,
        };
    }

    /// 收起/展开状态（没记过就用默认值）
    bool DayIsOpen(DayCard c)
    {
        bool v;
        if (dayExpanded.TryGetValue(c.Key, out v)) return v;
        return c.DefaultOpen;
    }

    /// 通用版：任意卡片区都能用（每日群记忆 / 群友档案共用一套渲染）
    static bool CardIsOpen(Dictionary<string, bool> state, DayCard c)
    {
        bool v;
        if (state != null && state.TryGetValue(c.Key, out v)) return v;
        return c.DefaultOpen;
    }

    /// ① 每日群记忆的卡片（薄包装，真正的渲染在 RebuildCards）
    void RebuildDayCards(List<DayCard> cards, string focusKey = "")
    {
        RebuildCards(pnlDayCards, dayExpanded, cards, focusKey);
    }

    /// 重画整叠卡片。点标题 → 改状态 → 再进来重画（卡片不多，直接重建最简单也最不容易错）
    void RebuildCards(Panel target, Dictionary<string, bool> state, List<DayCard> cards, string focusKey = "")
    {
        try
        {
            if (target == null) return;
            var fontHead = target == pnlDayCards ? dayHeadFont : memHeadFont;
            var fontBody = target == pnlDayCards ? dayBodyFont : memBodyFont;
            if (fontHead == null) fontHead = dayHeadFont;
            if (fontBody == null) fontBody = dayBodyFont;
            target.SuspendLayout();
            target.Controls.Clear();
            int y = 6;
            int w = Math.Max(360, target.ClientSize.Width - 26);
            Control focusCtrl = null;
            foreach (var c in cards)
            {
                if (c.Section)
                {
                    var sec = new Label();
                    sec.AutoSize = false;
                    sec.Font = fontHead;
                    sec.Text = "▍" + c.Head;
                    sec.SetBounds(6, y, w, 28);
                    try { sec.ForeColor = Skin.AccentColor; } catch { }
                    target.Controls.Add(sec);
                    y += 32;
                    continue;
                }
                bool open = CardIsOpen(state, c);
                bool hasBody = !string.IsNullOrEmpty(c.Body);
                var head = new Label();
                head.AutoSize = false;
                head.Font = fontHead;
                head.Text = (hasBody ? (open ? "▾  " : "▸  ") : "·  ") + c.Head;
                head.SetBounds(6, y, w, 28);
                head.Cursor = hasBody ? Cursors.Hand : Cursors.Default;
                try { head.ForeColor = Skin.TextColor; } catch { }
                if (hasBody)
                {
                    var card = c;   // 闭包捕获
                    var list = cards;
                    var st = state;
                    var tgt = target;
                    head.Click += delegate
                    {
                        st[card.Key] = !CardIsOpen(st, card);
                        RebuildCards(tgt, st, list, card.Key);
                    };
                }
                target.Controls.Add(head);
                if (!string.IsNullOrEmpty(focusKey) && c.Key == focusKey) focusCtrl = head;
                y += 30;
                if (open && hasBody)
                {
                    var body = new TextBox();
                    body.Multiline = true;
                    body.ReadOnly = true;
                    body.WordWrap = true;
                    body.ScrollBars = ScrollBars.Vertical;
                    body.BorderStyle = BorderStyle.FixedSingle;
                    body.Font = fontBody;
                    body.BackColor = Color.White;
                    body.Text = c.Body.Replace("\n", "\r\n");
                    int h = MeasureCardBody(c.Body, w - 24, fontBody);
                    body.SetBounds(26, y, w - 20, h);
                    target.Controls.Add(body);
                    y += h + 10;
                }
                else y += 4;
            }
            target.ResumeLayout();
            if (focusCtrl != null) { try { target.ScrollControlIntoView(focusCtrl); } catch { } }
        }
        catch { try { target.ResumeLayout(); } catch { } }
    }

    /// 正文该给多高（按字体真实测量，最多 420px，里面自己滚）
    int MeasureCardBody(string text, int width, Font font = null)
    {
        try
        {
            if (string.IsNullOrEmpty(text)) return 44;
            var f = font ?? dayBodyFont;
            var size = TextRenderer.MeasureText(text, f, new Size(Math.Max(120, width), int.MaxValue),
                TextFormatFlags.WordBreak | TextFormatFlags.TextBoxControl);
            return Math.Max(52, Math.Min(size.Height + 18, 420));
        }
        catch { return 140; }
    }

    void UpdateDayStat()
    {
        try
        {
            string cur = daySelGid == DayAllKey ? "全部 / 概览" : daySelGid;
            int i = lbDayGroups.SelectedIndex;
            if (i >= 0 && i < lbDayGroups.Items.Count) cur = Convert.ToString(lbDayGroups.Items[i]);
            lblDayStat.Text = "当前：" + cur + "（共 " + dayGroupCount + " 个群 · 有记忆的天数 " + dayDateCount +
                " · 正在看 " + (daySelDate == "" ? "(还没有)" : daySelDate) + " · 最后读取 " + dayReadAt.ToString("HH:mm:ss") + "）\r\n" +
                "① 每日群记忆 = 「霄」自己总结的**这一天群里发生了什么**，一个群一份、每个群都不一样；点卡片标题可收起／展开（最新的一天默认展开）。\r\n" +
                "只读不改：data\\persona\\groups\\<群号>\\daily_<日期>.md（某一天）／group.md（群级长期，单独一张卡）—— 每 10 秒自动重读，内容没变时不重建卡片";
        }
        catch { }
    }

    // ---------------- ② 群友记忆 ----------------
    void BuildMemMembers(TabPage t)
    {
        var bottom = new Panel();
        bottom.Dock = DockStyle.Bottom;
        bottom.Height = 58;
        btnArcRefresh.Text = "🔄 重新读取";
        btnArcRefresh.Dock = DockStyle.Left;
        btnArcRefresh.Width = 130;
        btnArcRefresh.Click += delegate { RefreshMemMembers(true); };
        lblArcStat.AutoSize = false;
        lblArcStat.Dock = DockStyle.Fill;
        lblArcStat.Font = new Font("Microsoft YaHei UI", 8.5f);
        lblArcStat.Text = "正在读取 data\\persona\\groups\\<群号>\\<QQ>.md …";
        bottom.Controls.Add(lblArcStat);
        bottom.Controls.Add(btnArcRefresh);
        lblArcStat.BringToFront();
        t.Controls.Add(bottom);

        var body = new Panel();
        body.Dock = DockStyle.Fill;

        // 右：他一个人的完整档案 —— 2026-10-14 改成**可收起/展开的卡片**（跟 ① 同一套渲染）：
        //   第一张常开（印象 + 统计 + 最近几条），后面每天一张、默认收起。
        //   tbArcDetail 不显示，只当数据载体（离线自检/诊断读它的 .Text）。
        var right = new Panel();
        right.Dock = DockStyle.Fill;
        if (memHeadFont == null) memHeadFont = new Font("Microsoft YaHei UI", 10.5f, FontStyle.Bold);
        if (memBodyFont == null) memBodyFont = new Font("Consolas", 9f);
        if (dayHeadFont == null) dayHeadFont = new Font("Microsoft YaHei UI", 10.5f, FontStyle.Bold);
        if (dayBodyFont == null) dayBodyFont = new Font("Consolas", 9f);
        pnlMemCards.Dock = DockStyle.Fill;
        pnlMemCards.AutoScroll = true;
        SetupMono(tbArcDetail, true);
        tbArcDetail.Dock = DockStyle.Fill;
        tbArcDetail.Visible = false;
        right.Controls.Add(pnlMemCards);
        right.Controls.Add(tbArcDetail);
        pnlMemCards.BringToFront();
        pnlMemCards.SizeChanged += delegate
        {
            // 宽度变了 → 重新排一遍（卡片是按像素高度手工摆的）
            try
            {
                int w = pnlMemCards.ClientSize.Width;
                if (w != lastMemCardsW && w > 0) { lastMemCardsW = w; if (arcSelQq != "") FillArcMember(arcSelMemberGid, arcSelQq); }
            }
            catch { }
        };

        // 中：群友清单（点一个人 → 右边看他的完整档案）
        var mid = new Panel();
        mid.Dock = DockStyle.Left;
        mid.Width = 252;
        lblArcMemHdr.Dock = DockStyle.Top;
        lblArcMemHdr.Height = 24;
        lblArcMemHdr.Font = new Font("Microsoft YaHei UI", 9f);
        lblArcMemHdr.Text = "群友清单（点一个人看完整档案）";
        lbArcMembers.Dock = DockStyle.Fill;
        lbArcMembers.IntegralHeight = false;
        lbArcMembers.Font = new Font("Microsoft YaHei UI", 9.5f);
        lbArcMembers.SelectedIndexChanged += delegate
        {
            if (arcInList) return;
            int i = lbArcMembers.SelectedIndex;
            if (i < 0 || i >= arcMemberKeys.Count) return;
            string[] parts = arcMemberKeys[i].Split('|');
            if (parts.Length < 2) return;
            arcSelMemberGid = parts[0];
            arcSelQq = parts[1];
            FillArcMember(parts[0], parts[1]);
        };
        mid.Controls.Add(lbArcMembers);
        mid.Controls.Add(lblArcMemHdr);
        lbArcMembers.BringToFront();

        // 左：群列表（含「全部 / 概览」）
        var left = new Panel();
        left.Dock = DockStyle.Left;
        left.Width = 208;
        lblArcGrpHdr.Dock = DockStyle.Top;
        lblArcGrpHdr.Height = 24;
        lblArcGrpHdr.Font = new Font("Microsoft YaHei UI", 9f);
        lblArcGrpHdr.Text = "群（选一个看它的群友）";
        lbArcGroups.Dock = DockStyle.Fill;
        lbArcGroups.IntegralHeight = false;
        lbArcGroups.Font = new Font("Microsoft YaHei UI", 9.5f);
        lbArcGroups.SelectedIndexChanged += delegate
        {
            if (arcInList) return;
            int i = lbArcGroups.SelectedIndex;
            if (i < 0 || i >= arcKeys.Count) return;
            string k = arcKeys[i];
            if (k == arcSelGid) return;
            arcSelGid = k;
            arcSelQq = "";
            arcSelMemberGid = "";
            FillMemMembers();
        };
        left.Controls.Add(lbArcGroups);
        left.Controls.Add(lblArcGrpHdr);
        lbArcGroups.BringToFront();

        body.Controls.Add(right);
        body.Controls.Add(mid);
        body.Controls.Add(left);
        right.BringToFront();
        t.Controls.Add(body);
        body.BringToFront();
    }

    /// 重建群列表（内容没变就不重建），再按当前选中项填群友清单与档案
    void RefreshMemMembers(bool rebuild)
    {
        try
        {
            var names = GroupNames();
            var ids = ArcGroupIds();
            var items = new List<string>();
            var keys = new List<string>();
            int totalMembers = 0;
            items.Add("全部 / 概览"); keys.Add(ArcAllKey);
            foreach (string g in ids)
            {
                string nm = names.ContainsKey(g) ? names[g] : "";
                string label = nm == "" ? g : (nm + " · " + g);
                int n = ArcMembersOf(g).Count;
                totalMembers += n;
                items.Add(label + "（" + n + " 人）"); keys.Add(g);
            }
            arcMemberCount = totalMembers;
            string sig = string.Join("\n", items.ToArray());
            if (rebuild || sig != arcListSig)
            {
                string keepKey = arcSelGid;
                arcInList = true;
                try
                {
                    lbArcGroups.BeginUpdate();
                    lbArcGroups.Items.Clear();
                    for (int i = 0; i < items.Count; i++) lbArcGroups.Items.Add(items[i]);
                    lbArcGroups.EndUpdate();
                }
                finally { arcInList = false; }
                arcKeys = keys;
                arcListSig = sig;
                int idx = arcKeys.IndexOf(keepKey);
                if (idx < 0) { idx = 0; keepKey = ArcAllKey; }
                arcSelGid = keepKey;
                if (lbArcGroups.SelectedIndex != idx)
                {
                    arcInList = true;
                    try { lbArcGroups.SelectedIndex = idx; }
                    finally { arcInList = false; }
                }
            }
            arcGroupCount = ids.Count;
            FillMemMembers();
        }
        catch { }
    }

    /// 按当前选中的群（ALL 或群号）填：群友清单 + 群友完整档案
    void FillMemMembers()
    {
        try
        {
            bool all = arcSelGid == ArcAllKey;
            var gids = all ? ArcGroupIds() : new List<string>(new string[] { arcSelGid });

            var items = new List<string>();
            var keys = new List<string>();
            foreach (string g in gids)
            {
                foreach (ArcMember m in ArcMembersOf(g))
                {
                    string nm = m.Name == "" ? m.Qq : m.Name;
                    string label = all ? (g + " · " + nm + "（" + m.Qq + "）") : (nm + "（" + m.Qq + "）");
                    if (m.Last != "") label += "　" + m.Last.Substring(5);
                    if (m.Points > 0) label += "　" + m.Points + " 条";
                    items.Add(label);
                    keys.Add(g + "|" + m.Qq);
                }
            }
            string sig = string.Join("\n", items.ToArray());
            if (sig != arcListSigMembers)
            {
                arcInList = true;
                try
                {
                    lbArcMembers.BeginUpdate();
                    lbArcMembers.Items.Clear();
                    for (int i = 0; i < items.Count; i++) lbArcMembers.Items.Add(items[i]);
                    lbArcMembers.EndUpdate();
                }
                finally { arcInList = false; }
                arcMemberKeys = keys;
                arcListSigMembers = sig;
                int idx = arcMemberKeys.IndexOf(arcSelMemberGid + "|" + arcSelQq);
                if (idx < 0) idx = items.Count > 0 ? 0 : -1;
                if (idx >= 0 && lbArcMembers.SelectedIndex != idx)
                {
                    arcInList = true;
                    try { lbArcMembers.SelectedIndex = idx; }
                    finally { arcInList = false; }
                }
                if (idx >= 0)
                {
                    string[] parts = arcMemberKeys[idx].Split('|');
                    if (parts.Length >= 2) { arcSelMemberGid = parts[0]; arcSelQq = parts[1]; }
                }
                else { arcSelMemberGid = ""; arcSelQq = ""; }
            }
            lblArcMemHdr.Text = "群友清单（" + items.Count + " 人，点一个人看完整档案）";

            // 点了人就显示他的全部历史条目；没点就给一段说明。
            // SetMonoText 内部"内容没变就不赋值"，所以这里每轮都调用也不会把滚动位置顶掉。
            if (arcSelMemberGid != "" && arcSelQq != "")
            {
                FillArcMember(arcSelMemberGid, arcSelQq);
            }
            else
            {
                var sbd = new StringBuilder();
                sbd.Append("【群友记忆】这里看的是**每个群友自己的档案**（② 按群友，跨天累积）。\r\n\r\n");
                sbd.Append("· 左边先选一个群（或「全部 / 概览」）\r\n");
                sbd.Append("· 中间是这个群的**群友清单**（昵称 + QQ + 最近更新 + 要点条数）\r\n");
                sbd.Append("· **点某个群友 → 这里显示他的完整档案**（所有历史条目，带时间，每人最多 20 条）\r\n\r\n");
                sbd.Append("🚫 这里只有「这个人是什么样的人」；「某一天群里发生了什么」不在这里，\r\n");
                sbd.Append("   那是 ① 每日群记忆（groups\\<群号>\\daily_<日期>.md），请去子页签「① 每日群记忆」看。\r\n\r\n");
                sbd.Append("🧠 档案都是「霄」自己攒的（夜间记忆归档 + 她随口记），面板只负责展示；\r\n");
                sbd.Append("   爸爸想改就改 —— 改文件、或用「④ 记忆（全局 / 本群）」里的追加按钮都行。\r\n");
                SetMonoText(tbArcDetail, sbd.ToString(), ref arcDetailShown, ref arcDetailSets);
            }
            arcReadAt = DateTime.Now;
            UpdateArcStat();
        }
        catch { }
    }

    /// 记忆文件的开头有几行 `>` 引用块（"霄自己写的，可人工修正｜更新于…｜共 N 条（上限 20）"、
    /// "只属于本群"、"新的在上"）—— 那是给程序看的元信息（memory_store.js 的 headerOf 要读里面的时间戳），
    /// 不是给人看的。爸爸 2026-09-27 明确说了：这些说明**不要出现在面板里**，写进说明书就行。
    /// 所以展示时把顶部的 `>` 引用块整段掐掉，只留标题（# 群友档案 …）和真正的条目。
    /// ⚠ 只掐文件顶部的引用块；正文里出现的 `>`（如果有）一律照原样显示。
    static string StripMemoryMeta(string txt)
    {
        var raw = (txt ?? "").Replace("\r\n", "\n").Split('\n');
        var keep = new List<string>();
        bool started = false;
        foreach (var line in raw)
        {
            string t = line.Trim();
            if (!started)
            {
                if (t.StartsWith(">")) continue;                       // 顶部元信息引用块 → 不显示
                if (t == "" || t.StartsWith("#")) { keep.Add(line); continue; }   // 标题和空行留着
                started = true;                                        // 第一条真内容 → 后面原样照抄
            }
            else if (t.StartsWith("> ⚠"))
            {
                // 2026-10-13：程序自动生成的**告警行**（例：people_index.md 结尾那句
                // "还有 N 位群友超出每群 100 人的上限，没有进清单"）也跟着正文一起落到文件里，
                // 在记忆页里就是一行噪音 → 掐掉。数据本身还在文件里，想看原始文件还能看到。
                // 只掐 "> ⚠" 这种明确是告警的，正文里普通的 "> 引用" 照旧保留（有测试盯着）。
                continue;
            }
            keep.Add(line);
        }
        return string.Join("\r\n", keep).Trim();
    }

    /// 显示某个群友的**完整档案**（他名下的所有历史条目，带时间）
    void FillArcMember(string gid, string qq)
    {
        try
        {
            var sb = new StringBuilder();            // 数据载体（不显示；自检/诊断读它）
            var cards = new List<DayCard>();         // 界面：可收起/展开的卡片
            string f = Path.Combine(GroupDirOf(gid), qq + ".md");
            var list = ArcMembersOf(gid);
            ArcMember hit = null;
            foreach (ArcMember m in list) if (m.Qq == qq) { hit = m; break; }
            string nm = hit == null || hit.Name == "" ? qq : hit.Name;
            sb.Append("══════ 群友记忆 · ").Append(nm).Append("（").Append(qq).Append("） · 群 ").Append(gid).Append(" ══════\r\n");
            sb.Append("文件：").Append(f).Append("\r\n\r\n");
            string txt = SafeRead(f);
            if (txt.Trim() == "")
            {
                sb.Append("（data\\persona\\groups\\").Append(gid).Append("\\").Append(qq).Append(".md 还不存在）\r\n");
                cards.Add(new DayCard
                {
                    Key = "mem|" + gid + "|" + qq + "|empty",
                    Head = nm + "（" + qq + "）· 还没有档案",
                    Body = "data\\persona\\groups\\" + gid + "\\" + qq + ".md 还不存在。\n（她还没跟这个人打过交道，或者夜间归档还没写到这一份。）",
                    DefaultOpen = true,
                });
            }
            else
            {
                // 🗓 2026-10-11 爸爸："记忆页我看不到以前的记忆 / 对群友性格的应该要结合以前的记忆"
                //   → 这里不再把文件原样吐出来，而是：**先给结论**（印象 + 覆盖多少天），
                //     再把要点**按天分组**（新的一天在前）—— "以前的"一眼就能看到，也不用自己数日期。
                var re = new Regex(@"^-\s*(\d{4}-\d{2}-\d{2})\s+(\d{2}:\d{2})(?::\d{2})?\s*[｜|]\s*(?:\[([^\]]{1,12})\]\s*)?(.*)$");
                string impText = "", impDate = "";
                var byDay = new List<string>();
                var dayLines = new Dictionary<string, List<string>>();
                foreach (string raw in txt.Replace("\r\n", "\n").Split('\n'))
                {
                    var mm = re.Match(raw.Trim());
                    if (!mm.Success) continue;
                    string d = mm.Groups[1].Value, hm = mm.Groups[2].Value, tag = mm.Groups[3].Value, body = mm.Groups[4].Value.Trim();
                    if (body == "") continue;
                    if (tag == "印象") { impText = body; impDate = d; continue; }
                    if (!dayLines.ContainsKey(d)) { dayLines[d] = new List<string>(); byDay.Add(d); }
                    dayLines[d].Add("  " + hm + "  " + (tag != "" ? "[" + tag + "] " : "") + body);
                }
                byDay.Sort();
                byDay.Reverse();
                int total = 0;
                foreach (string d in byDay) total += dayLines[d].Count;
                // ── 数据载体：保持"整份内容"（自检就用它断言"一条不少"）──
                sb.Append("【印象").Append(impDate != "" ? "（" + impDate + " 形成）" : "").Append("】")
                  .Append(impText != "" ? impText : "（还没写过印象 —— 今晚夜间归档会补上）").Append("\r\n");
                sb.Append("共 ").Append(total).Append(" 条要点 ｜ 覆盖 ").Append(byDay.Count).Append(" 天")
                  .Append(byDay.Count > 0 ? "（" + byDay[byDay.Count - 1] + " → " + byDay[0] + "）" : "")
                  .Append(" ｜ 下面按天分组，新的在前\r\n\r\n");
                foreach (string d in byDay)
                {
                    string head = "── " + d + "（" + dayLines[d].Count + " 条）";
                    sb.Append(head).Append(new string('─', Math.Max(4, 50 - head.Length))).Append("\r\n");
                    foreach (string l in dayLines[d]) sb.Append(l).Append("\r\n");
                    sb.Append("\r\n");
                }
                // ── 界面卡片 ──
                // 第 1 张（常开）：印象 + 统计 + 最近几条要点 —— 收起状态下看到的就是这些
                int recentN = 6;
                var recent = new List<string>();
                foreach (string d in byDay)
                {
                    foreach (string l in dayLines[d])
                    {
                        if (recent.Count >= recentN) break;
                        recent.Add("  " + d + " " + l.Trim());
                    }
                    if (recent.Count >= recentN) break;
                }
                var impBody = new StringBuilder();
                impBody.Append(impText != "" ? impText : "（还没写过印象 —— 今晚夜间归档会补上）").Append("\r\n\r\n")
                  .Append("共 ").Append(total).Append(" 条要点 ｜ 覆盖 ").Append(byDay.Count).Append(" 天")
                  .Append(byDay.Count > 0 ? "（" + byDay[byDay.Count - 1] + " → " + byDay[0] + "）" : "");
                if (recent.Count > 0)
                {
                    impBody.Append("\r\n\r\n最近要点（新的在前，全部 ").Append(total).Append(" 条见下面按天的卡片）：\r\n");
                    impBody.Append(string.Join("\r\n", recent.ToArray()));
                }
                cards.Add(new DayCard
                {
                    Key = "mem|" + gid + "|" + qq + "|imp",
                    Head = "【印象】她对这个人整体的判断" + (impDate != "" ? "（" + impDate + " 形成）" : "（还没写过）"),
                    Body = impBody.ToString(),
                    DefaultOpen = true,
                });
                if (byDay.Count > 0)
                {
                    cards.Add(new DayCard { Key = "mem|" + gid + "|" + qq + "|sec", Head = "按天看全部（点标题展开/收起）", Section = true });
                    foreach (string d in byDay)
                    {
                        string wd = "";
                        try { var dd = DateTime.ParseExact(d, "yyyy-MM-dd", null); wd = " 周" + "日一二三四五六"[(int)dd.DayOfWeek]; } catch { }
                        cards.Add(new DayCard
                        {
                            Key = "mem|" + gid + "|" + qq + "|" + d,
                            Head = d + wd + "　" + dayLines[d].Count + " 条",
                            Body = string.Join("\r\n", dayLines[d].ToArray()),
                            DefaultOpen = false,
                        });
                    }
                }
            }
            SetMonoText(tbArcDetail, sb.ToString(), ref arcDetailShown, ref arcDetailSets);
            RebuildCards(pnlMemCards, memExpanded, cards, cards.Count > 0 ? cards[0].Key : "");
            arcReadAt = DateTime.Now;
            UpdateArcStat();
        }
        catch { }
    }

    void UpdateArcStat()
    {
        try
        {
            string cur = arcSelGid == ArcAllKey ? "全部 / 概览" : arcSelGid;
            int i = lbArcGroups.SelectedIndex;
            if (i >= 0 && i < lbArcGroups.Items.Count) cur = Convert.ToString(lbArcGroups.Items[i]);
            lblArcStat.Text = "当前：" + cur + "（共 " + arcGroupCount + " 个群 · 群友 " + arcMemberCount + " 人 · 已选群友 " +
                (arcSelQq == "" ? "(还没点人)" : arcSelQq) + " · 最后读取 " + arcReadAt.ToString("HH:mm:ss") + "）\r\n" +
                "只读不改：② data\\persona\\groups\\<群号>\\<QQ>.md（某一群友的完整档案）／people.md（群友清单）—— 每 10 秒自动重读，内容没变时不碰控件";
        }
        catch { }
    }

    // ================= 任务D：记忆页 · 子页签①「每日总结（按群）」=================
    // 数据源全是本机纯文本（data\persona\），控制台自己直接读，全程只读、绝不修改：
    //   diary_YYYY-MM-DD.md（每天一份日记，可能含多群分节 / 并进来的 [群 号] 任务摘要行）
    //   people_<群号>.md（本群熟人备忘）  tasks_<群号>.md（本群任务履历）
    static string PersonaDir() { return Path.Combine(Data, "persona"); }
    static string DiaryPath(string date) { return Path.Combine(PersonaDir(), "diary_" + date + ".md"); }

    void BuildMemSummary(TabPage t)
    {
        // 版式一律用 Dock（不用 Anchor）：控件是在父容器还很小的时候建的，
        // 那时设 Anchor 会被"父容器后来变大"的差值撑坏（实测右三块被撑到 1520×873）。
        // Dock 每次布局都重算，跟父容器什么时候变大无关，最稳。

        // 底栏：🔄 刷新 + 状态行
        var bottom = new Panel();
        bottom.Dock = DockStyle.Bottom;
        bottom.Height = 58;
        btnSumRefresh.Text = "🔄 刷新";
        btnSumRefresh.Dock = DockStyle.Left;
        btnSumRefresh.Width = 104;
        btnSumRefresh.Click += delegate { RefreshMemSummary(true); };
        lblSumStat.AutoSize = false;
        lblSumStat.Dock = DockStyle.Fill;
        lblSumStat.Font = new Font("Microsoft YaHei UI", 8.5f);
        lblSumStat.Text = "正在读取 data\\persona\\ …";
        bottom.Controls.Add(lblSumStat);        // Fill 先加 → 参与布局时排最后
        bottom.Controls.Add(btnSumRefresh);
        lblSumStat.BringToFront();              // Dock=Fill 的控件要最后参与布局，才不会被左边按钮压住
        t.Controls.Add(bottom);

        // 主体：左＝群列表（第一项固定「全部 / 概览」），右＝三块子页签
        var body = new Panel();
        body.Dock = DockStyle.Fill;
        lbSumGroups.Dock = DockStyle.Left;
        lbSumGroups.Width = 214;
        lbSumGroups.IntegralHeight = false;
        lbSumGroups.Font = new Font("Microsoft YaHei UI", 9.5f);
        lbSumGroups.SelectedIndexChanged += delegate
        {
            if (sumInList) return;
            int i = lbSumGroups.SelectedIndex;
            if (i < 0 || i >= sumKeys.Count) return;
            string k = sumKeys[i];
            if (k == sumSelKey) return;
            sumSelKey = k;
            FillMemSummary();                     // 切群 → 三块内容立刻刷新（纯文件读取）
        };
        sumTabs.Dock = DockStyle.Fill;
        sumTabs.Appearance = TabAppearance.FlatButtons;
        // 爸爸 2026-10-01 定的口径（"改一下吧"）：
        //   · 每日总结 = **每个群的日志**（她为这个群做了几件事）→ 放第一块
        //   · 每日群记忆 = 给每个群写的**日记** → 在子页签①
        //   · 一天一篇的**全部群日记**（多个群里重要的事）也留在这里，方便一起看
        sumTabs.TabPages.Add(SumPage("群日志（完成了几件事）", tbSumTasks, false));
        sumTabs.TabPages.Add(SumPage("全部群的日记（一天一篇）", tbSumDiary, true));
        sumTabs.TabPages.Add(SumPage("熟人备忘", tbSumPeople, false));
        body.Controls.Add(lbSumGroups);
        body.Controls.Add(sumTabs);
        sumTabs.BringToFront();                 // Fill 最后参与布局
        t.Controls.Add(body);
        body.BringToFront();                    // 主体填满除底栏之外的整页
    }

    /// 三块内容都用「等宽字体 + 只读 + 可滚动 + 可复制」的 TextBox
    /// （日记换行显示；两张 Markdown 表格不换行，宽了就横向滚，列才对得齐）
    static TabPage SumPage(string title, TextBox tb, bool wrap)
    {
        var p = new TabPage(title);
        tb.Dock = DockStyle.Fill;
        tb.Multiline = true;
        tb.ReadOnly = true;
        tb.WordWrap = wrap;
        tb.ScrollBars = wrap ? ScrollBars.Vertical : ScrollBars.Both;
        tb.HideSelection = false;
        tb.Font = new Font("Consolas", 9f);
        p.Controls.Add(tb);
        return p;
    }

    /// 重建群列表（内容没变就不重建，免得抢走选中/闪屏），再按当前选中项填三块内容
    void RefreshMemSummary(bool rebuild)
    {
        try
        {
            var names = GroupNames();
            var ids = CollectPersonaGroups();
            var items = new List<string>();
            var keys = new List<string>();
            items.Add("全部 / 概览"); keys.Add(SumAllKey);
            foreach (string g in ids)
            {
                string nm = names.ContainsKey(g) ? names[g] : "";
                string label;
                if (g == "dm") label = (nm == "" ? "私聊（dm）" : ("私聊 · " + nm + "（dm）"));
                else if (nm == "") label = g;                       // 取不到群名 → 只显示群号
                else label = nm + " · " + g;
                items.Add(label); keys.Add(g);
            }
            string sig = string.Join("\n", items.ToArray());
            if (rebuild || sig != sumListSig)
            {
                string keepKey = sumSelKey;
                sumInList = true;
                try
                {
                    lbSumGroups.BeginUpdate();
                    lbSumGroups.Items.Clear();
                    for (int i = 0; i < items.Count; i++) lbSumGroups.Items.Add(items[i]);
                    lbSumGroups.EndUpdate();
                }
                finally { sumInList = false; }
                sumKeys = keys;
                sumListSig = sig;
                int idx = sumKeys.IndexOf(keepKey);
                if (idx < 0) { idx = 0; keepKey = SumAllKey; }      // 原来的群没了 → 回到「全部 / 概览」
                sumSelKey = keepKey;
                if (lbSumGroups.SelectedIndex != idx)
                {
                    sumInList = true;
                    try { lbSumGroups.SelectedIndex = idx; }
                    finally { sumInList = false; }
                }
            }
            sumGroupCount = ids.Count;
            sumDiaryCount = DiaryDatesDesc().Count;
            FillMemSummary();
        }
        catch { }
    }

    /// 按当前选中项（ALL 或群号）读文件填三块内容
    void FillMemSummary()
    {
        try
        {
            string key = sumSelKey;
            string diary, people, tasks;
            if (key == SumAllKey)
            {
                diary = RenderAllDiary();
                people = RenderAllFiles("people");
                // 爸爸 2026-10-01：「每日总结就是每个群的日志（完成了几件事）」
                //   → 这块的头一段是**按天统计**（每天她真做成了几件），后面才是原始表
                tasks = TasksDigest(SumAllKey) + RenderAllFiles("tasks");
            }
            else
            {
                diary = RenderGroupDiary(key);
                people = RenderGroupFile("people", key);
                tasks = TasksDigest(key) + RenderGroupFile("tasks", key);
            }
            SetMonoText(tbSumDiary, diary, ref sumDiaryShown, ref sumDiarySets);
            SetMonoText(tbSumPeople, people, ref sumPeopleShown, ref sumPeopleSets);
            SetMonoText(tbSumTasks, tasks, ref sumTasksShown, ref sumTasksSets);
            sumReadAt = DateTime.Now;
            UpdateSumStat();
        }
        catch { }
    }

    /// 群日志的"按天统计"：从 tasks_<群号>.md 的表格行里数出**每天几件事、成功几件、没做成几件**
    /// （爸爸 2026-10-01："每日总结就是每个群的日志（完成了几件事）"）
    static string TasksDigest(string key)
    {
        var files = new List<string>();
        try
        {
            if (key == SumAllKey)
            {
                string dir = PersonaDir();
                if (Directory.Exists(dir)) foreach (string f in Directory.GetFiles(dir, "tasks_*.md")) files.Add(f);
            }
            else files.Add(Path.Combine(PersonaDir(), "tasks_" + key + ".md"));
        }
        catch { }
        // date → [总, 成功, 没做成]
        var byDay = new SortedDictionary<string, int[]>(StringComparer.Ordinal);
        int rows = 0;
        foreach (string f in files)
        {
            if (!File.Exists(f)) continue;
            string[] lines;
            try { lines = File.ReadAllLines(f, Encoding.UTF8); } catch { continue; }
            foreach (string l0 in lines)
            {
                string l = (l0.Length > 0 && l0[0] == '\uFEFF') ? l0.Substring(1) : l0;
                if (!l.StartsWith("|")) continue;
                var m = Regex.Match(l, @"\|\s*(\d{4}-\d{2}-\d{2})\s+\d{1,2}:\d{2}\s*\|");
                if (!m.Success) continue;
                string day = m.Groups[1].Value;
                bool bad = l.Contains("❌") || l.Contains("⚠");
                int[] c;
                if (!byDay.TryGetValue(day, out c)) { c = new int[3]; byDay[day] = c; }
                c[0]++; if (bad) c[2]++; else c[1]++;
                rows++;
            }
        }
        var sb = new StringBuilder();
        sb.Append("【每日总结 · 每个群的日志】").Append(key == SumAllKey ? "全部群" : ("群 " + key))
          .Append("：她**真的做过**的事共 ").Append(rows).Append(" 件");
        if (key == SumAllKey) sb.Append("（").Append(files.Count).Append(" 个群的 tasks_*.md）");
        sb.Append("\r\n");
        if (rows == 0)
        {
            sb.Append("（还没有任何任务履历：她真做过的事会被记到这里，一行一件。）\r\n");
        }
        else
        {
            sb.Append("按天（新的在前）：");
            int n = 0;
            var days = new List<string>(byDay.Keys);
            days.Reverse();
            foreach (string d in days)
            {
                int[] c = byDay[d];
                sb.Append("\r\n  ").Append(d).Append("：").Append(c[0]).Append(" 件（成功 ").Append(c[1])
                  .Append(" / 没做成 ").Append(c[2]).Append("）");
                if (++n >= 14) { sb.Append("\r\n  …（更早的省略，下面表格里有全部）"); break; }
            }
            sb.Append("\r\n");
        }
        sb.Append("\r\n──────────────── 原始履历（一行一件，含产物证据）────────────────\r\n\r\n");
        return sb.ToString();
    }

    void UpdateSumStat()
    {
        try
        {
            string cur = sumSelKey == SumAllKey ? "全部 / 概览" : sumSelKey;
            int i = lbSumGroups.SelectedIndex;
            if (i >= 0 && i < lbSumGroups.Items.Count) cur = Convert.ToString(lbSumGroups.Items[i]);
            lblSumStat.Text = "当前：" + cur + "（群 " + sumGroupCount + " 个 · 日记 " + sumDiaryCount + " 份 · 最后读取 " +
                sumReadAt.ToString("HH:mm:ss") + "）\r\n" +
                "只读不改：**每日总结 = 每个群的日志（她真做成几件事）** ← tasks_<群号>.md；**每日群记忆 = 给每个群写的日记** ← groups\\<群号>\\daily_<日期>.md；一天一篇的全部群日记 ← diary_*.md —— 每 10 秒自动重读，切群立刻刷新";
        }
        catch { }
    }

    /// 只更新「真的变了」的文本框；内容变了才赋值，并把竖向滚动位置存下来再还原
    /// （内容没变 → 一个字节都不动控件：用户正在滚动/选中时绝不会被顶回顶部）
    void SetMonoText(TextBox tb, string now, ref string shown, ref int sets)
    {
        try
        {
            if (tb == null) return;
            if (now == null) now = "";
            if (now == shown) return;                                  // 内容没变 → 不动（不跳回顶部）
            if (tb.Focused && tb.SelectionLength > 0) return;           // 用户正在选中 → 这次先不换，等下一轮
            int line = FirstVisibleLine(tb);
            shown = now;
            tb.Text = now;
            sets++;
            if (line > 0) { ScrollToLine(tb, line); sumScrollKeeps++; }  // 还原滚动位置
        }
        catch { }
    }

    [System.Runtime.InteropServices.DllImport("user32.dll", CharSet = System.Runtime.InteropServices.CharSet.Auto)]
    static extern IntPtr SendMessage(IntPtr hWnd, int msg, IntPtr wParam, IntPtr lParam);
    const int EM_GETFIRSTVISIBLELINE = 0xCE;
    const int EM_LINESCROLL = 0xB6;
    static int FirstVisibleLine(TextBox tb)
    {
        try
        {
            if (tb == null || !tb.IsHandleCreated) return 0;
            return (int)SendMessage(tb.Handle, EM_GETFIRSTVISIBLELINE, IntPtr.Zero, IntPtr.Zero);
        }
        catch { return 0; }
    }
    static void ScrollToLine(TextBox tb, int line)
    {
        try
        {
            if (tb == null || line <= 0 || !tb.IsHandleCreated) return;
            SendMessage(tb.Handle, EM_LINESCROLL, IntPtr.Zero, (IntPtr)line);
        }
        catch { }
    }

    // ---------- data\persona\ 的读取与解析（只读） ----------

    /// 某群某天的日记内容：优先抽该群的分节；顺带把日记里并进来的 [群 号] 任务摘要行也抽出来；
    /// 这一天没有本群专属内容就返回 ""（由 RenderGroupDiary 决定要不要退化成整篇）
    static string RenderGroupDay(string date, string gid)
    {
        string txt = SafeRead(DiaryPath(date));
        if (txt.Trim() == "") return "";
        var sp = SplitDiary(txt);
        string region = sp.Regions.ContainsKey(gid) ? sp.Regions[gid] : "";
        List<string> tasks = null;
        sp.TaskLines.TryGetValue(gid, out tasks);
        bool hasRegion = region.Trim() != "";
        bool hasTasks = tasks != null && tasks.Count > 0;
        if (!hasRegion && !hasTasks) return "";
        var sb = new StringBuilder();
        sb.Append("══════ ").Append(date).Append("（diary_").Append(date).Append(".md）══════\r\n");
        if (hasRegion) sb.Append(region.Trim()).Append("\r\n");
        if (hasTasks)
        {
            // 2026-10-01 起日记里不再并任务条（爸爸："完成了几件事"归「每日总结」那个日志），
            // 老日记里可能还留着 📋 行，这里照样显示出来，别丢历史。
            sb.Append("── 老日记里的任务摘要（📋 行；新日记不再写，改看「群日志（完成了几件事）」）──\r\n");
            foreach (string l in tasks) sb.Append(l).Append("\r\n");
        }
        sb.Append("\r\n");
        return sb.ToString();
    }

    /// 某个群的日记：按日期倒序（最新在前）
    static string RenderGroupDiary(string gid)
    {
        var sb = new StringBuilder();
        var dates = DiaryDatesDesc();
        int hit = 0;
        foreach (string d in dates)
        {
            string one = RenderGroupDay(d, gid);
            if (one == "") continue;
            sb.Append(one);
            hit++;
        }
        if (hit == 0)
        {
            // 现在的日记是「整天合写」的一篇，没有按群分节 → 如实说明，并退化成"最近 7 天的整篇日记"
            sb.Append("（在 diary_*.md 里没有找到标着「群 ").Append(gid).Append("」的分节，也没有 [群 ").Append(gid).Append("] 的任务摘要行。）\r\n");
            sb.Append("霄的日记目前是整天合写的一篇，没有分群；下面把最近 7 天的整篇日记原样列出来（最新在前）。\r\n\r\n");
            int n = 0;
            foreach (string d in dates)
            {
                if (n >= 7) break;
                sb.Append("══════ ").Append(d).Append("（diary_").Append(d).Append(".md）══════\r\n");
                sb.Append(StripMemoryMeta(SafeRead(DiaryPath(d)))).Append("\r\n\r\n");
                n++;
            }
            if (dates.Count == 0) sb.Append("（data\\persona\\ 下还没有 diary_*.md；夜间记忆整理生成后会出现在这里）\r\n");
        }
        return sb.ToString();
    }

    /// 「全部 / 概览」：最近 7 天的日记，按日期倒序
    static string RenderAllDiary()
    {
        var sb = new StringBuilder();
        var dates = DiaryDatesDesc();
        sb.Append("【全部 / 概览】最近 7 天的日记（按日期倒序，最新在前）｜data\\persona\\ 共发现 ").Append(dates.Count).Append(" 份 diary_*.md\r\n\r\n");
        if (dates.Count == 0)
        {
            sb.Append("（data\\persona\\ 下还没有 diary_*.md；夜间记忆整理生成后会出现在这里）\r\n");
            return sb.ToString();
        }
        int n = 0;
        foreach (string d in dates)
        {
            if (n >= 7) break;
            sb.Append("══════ ").Append(d).Append("（diary_").Append(d).Append(".md）══════\r\n");
            sb.Append(StripMemoryMeta(SafeRead(DiaryPath(d)))).Append("\r\n\r\n");
            n++;
        }
        return sb.ToString();
    }

    /// 某个群的 people/tasks 文件（2026-09-26 起"熟人备忘"搬到了 groups\<群号>\people.md，老文件名也认）
    static string RenderGroupFile(string kind, string gid)
    {
        string f = kind == "people"
            ? Path.Combine(GroupDirOf(gid), "people.md")
            : Path.Combine(PersonaDir(), kind + "_" + gid + ".md");
        if (kind == "people" && !File.Exists(f)) f = Path.Combine(PersonaDir(), "people_" + gid + ".md");
        string txt = SafeRead(f);
        var sb = new StringBuilder();
        sb.Append("文件：").Append(f).Append("\r\n\r\n");
        if (txt.Trim() == "")
            sb.Append("（这个文件还不存在或还是空的：").Append(f).Append("）\r\n");
        else sb.Append(StripMemoryMeta(txt));
        return sb.ToString();
    }

    /// 「全部 / 概览」时的 people/tasks 文件：每份原样拼起来
    /// （people 现在是每组一份派生清单 groups\<群号>\people.md；想看某个人的**完整档案**请去子页签③）
    static string RenderAllFiles(string kind)
    {
        var files = new List<string>();
        try
        {
            if (kind == "people")
            {
                string gdir = GroupsRoot();
                if (Directory.Exists(gdir))
                    foreach (string d in Directory.GetDirectories(gdir))
                    {
                        string f = Path.Combine(d, "people.md");
                        if (File.Exists(f)) files.Add(f);
                    }
                string dir = PersonaDir();
                if (Directory.Exists(dir)) foreach (string f in Directory.GetFiles(dir, "people_*.md")) files.Add(f);
            }
            else
            {
                string dir = PersonaDir();
                if (Directory.Exists(dir)) foreach (string f in Directory.GetFiles(dir, kind + "_*.md")) files.Add(f);
            }
        }
        catch { }
        files.Sort(StringComparer.Ordinal);
        var sb = new StringBuilder();
        sb.Append("【全部 / 概览】").Append(kind == "people" ? "groups\\*\\people.md" : ("data\\persona\\" + kind + "_*.md"))
          .Append(" 共 ").Append(files.Count).Append(" 份（按路径排序，原样拼接）\r\n");
        if (kind == "people") sb.Append("（这里只有每人一行的小清单；要看某个群友的**全部历史条目**，去子页签③「本群档案」点他）\r\n");
        sb.Append("\r\n");
        if (files.Count == 0) sb.Append("（还没有 ").Append(kind).Append(" 文件）\r\n");
        foreach (string f in files)
        {
            sb.Append("══════ ").Append(Path.GetFileName(f)).Append(" ══════\r\n");
            sb.Append(StripMemoryMeta(SafeRead(f))).Append("\r\n\r\n");
        }
        return sb.ToString();
    }

    /// 倒序的日记日期（diary_YYYY-MM-DD.md）
    static List<string> DiaryDatesDesc()
    {
        var res = new List<string>();
        try
        {
            string dir = PersonaDir();
            if (Directory.Exists(dir))
            {
                foreach (string f in Directory.GetFiles(dir, "diary_*.md"))
                {
                    var m = Regex.Match(Path.GetFileName(f), @"^diary_(\d{4}-\d{2}-\d{2})\.md$");
                    if (m.Success && !res.Contains(m.Groups[1].Value)) res.Add(m.Groups[1].Value);
                }
            }
        }
        catch { }
        res.Sort();
        res.Reverse();                     // 日期倒序：最新在前
        return res;
    }

    /// data\persona\ 里出现过的所有群号：新结构目录（groups\<群号>\）+ 文件名（people_/tasks_/memory_）+ 日记正文里提到的群号
    static List<string> CollectPersonaGroups()
    {
        var ids = new List<string>();
        try
        {
            string gdir = GroupsRoot();
            if (Directory.Exists(gdir))
                foreach (string d in Directory.GetDirectories(gdir))
                {
                    string g = Path.GetFileName(d);
                    if ((Regex.IsMatch(g, @"^\d{4,}$") || g == "dm") && !ids.Contains(g)) ids.Add(g);
                }
            string dir = PersonaDir();
            if (!Directory.Exists(dir)) return ids;
            foreach (string f in Directory.GetFiles(dir, "*.md"))
            {
                string g = GidFromPersonaFileName(Path.GetFileName(f));
                if (g != "" && !ids.Contains(g)) ids.Add(g);
            }
            foreach (string date in DiaryDatesDesc())
            {
                string txt = SafeRead(DiaryPath(date));
                AddMatches(ids, txt, @"群\s*[:：]?\s*(\d{5,12})");       // [群 123] / 群 123 / 本群熟人备忘 · 群 123
                AddMatches(ids, txt, @"【\s*(\d{5,12})\s*】");
            }
        }
        catch { }
        ids.Sort(StringComparer.Ordinal);
        return ids;
    }
    static string GidFromPersonaFileName(string fn)
    {
        var m = Regex.Match(fn == null ? "" : fn, @"^(?:people|tasks|memory)_([A-Za-z0-9._-]+)\.md$");
        if (!m.Success) return "";
        string g = m.Groups[1].Value;
        if (g == "dm") return "dm";                       // 私聊（tasks_dm.md / people_dm.md）
        return Regex.IsMatch(g, @"^\d{5,12}$") ? g : "";
    }
    static void AddMatches(List<string> res, string txt, string pat)
    {
        try
        {
            if (string.IsNullOrEmpty(txt)) return;
            foreach (Match m in Regex.Matches(txt, pat))
            {
                string g = m.Groups[1].Value;
                if (!res.Contains(g)) res.Add(g);
            }
        }
        catch { }
    }

    /// 群名：优先 data\status.json 的 groups[].name，其次 config.json 的 groups.<群号>.name，都没有就只显示群号
    static Dictionary<string, string> GroupNames()
    {
        var map = new Dictionary<string, string>();
        try
        {
            var gs = ParseGroups(SafeRead(StatusFile));
            foreach (var g in gs)
                if (g.id != "" && g.name != null && g.name.Trim() != "" && !map.ContainsKey(g.id)) map[g.id] = g.name.Trim();
            var cf = ParseGroupsFromConfig(SafeRead(CfgFile));
            foreach (var g in cf)
                if (g.id != "" && g.name != null && g.name.Trim() != "" && !map.ContainsKey(g.id)) map[g.id] = g.name.Trim();
        }
        catch { }
        return map;
    }

    /// 日记拆解结果：按群分节 / 并进来的 📋 任务摘要行 / 不属于任何分节的正文
    class DiarySplit
    {
        public string Global = "";
        public Dictionary<string, string> Regions = new Dictionary<string, string>();
        public Dictionary<string, List<string>> TaskLines = new Dictionary<string, List<string>>();
    }

    /// 分节标题行 → 群号：## 群 123 / ### 【群 123】/ ## 123 …（只认 Markdown 标题行）
    static string SectionGid(string line)
    {
        if (line == null) return "";
        if (!Regex.IsMatch(line, @"^\s*#{1,6}\s")) return "";
        var m = Regex.Match(line, @"群\s*[:：]?\s*(\d{5,12})");
        if (m.Success) return m.Groups[1].Value;
        m = Regex.Match(line, @"【\s*(\d{5,12})\s*】");
        if (m.Success) return m.Groups[1].Value;
        m = Regex.Match(line, @"(?<![\d-])(\d{5,12})(?![\d-])");
        if (m.Success) return m.Groups[1].Value;
        return "";
    }

    /// 引用行里的任务摘要 → 群号；不是任务摘要行返回 ""；私聊那种没有群号的 📋 行归到 "dm"
    static string TaskLineGid(string line)
    {
        if (line == null || !Regex.IsMatch(line, @"^\s*>")) return "";
        var m = Regex.Match(line, @"\[\s*群\s*[:：]?\s*(\d{5,12})\s*\]");
        if (m.Success) return m.Groups[1].Value;
        if (Regex.IsMatch(line, @"^\s*>\s*(?:📋|📌)")) return "dm";
        return "";
    }

    /// 把一份日记拆成「全局正文 + 各群分节 + 各群任务摘要行」
    static DiarySplit SplitDiary(string text)
    {
        var res = new DiarySplit();
        if (text == null) return res;
        string[] lines = text.Replace("\r\n", "\n").Replace("\r", "\n").Split('\n');
        string cur = "";                                   // "" = 不属于任何群分节
        var sbGlob = new StringBuilder();
        var reg = new Dictionary<string, StringBuilder>();
        foreach (string line in lines)
        {
            string g = SectionGid(line);
            if (g != "")
            {
                cur = g;
                RegOf(reg, g).Append(line).Append("\n");
                continue;
            }
            string tg = TaskLineGid(line);
            if (tg != "")
            {
                List<string> lst;
                if (!res.TaskLines.TryGetValue(tg, out lst)) { lst = new List<string>(); res.TaskLines[tg] = lst; }
                lst.Add(line.Trim());
                if (cur != "") RegOf(reg, cur).Append(line).Append("\n");
                continue;                                  // 📋 行不写进全局正文，免得每个群都看到别人的任务摘要
            }
            if (cur == "") sbGlob.Append(line).Append("\n");
            else RegOf(reg, cur).Append(line).Append("\n");
        }
        res.Global = sbGlob.ToString().TrimEnd('\n');
        foreach (var kv in reg) res.Regions[kv.Key] = kv.Value.ToString().TrimEnd('\n');
        return res;
    }
    static StringBuilder RegOf(Dictionary<string, StringBuilder> d, string g)
    {
        StringBuilder sb;
        if (!d.TryGetValue(g, out sb)) { sb = new StringBuilder(); d[g] = sb; }
        return sb;
    }

    void BuildSettings()
    {
        var t = new TabPage("设置"); tabs.TabPages.Add(t);
        int x = 10;
        AddNum(t, "每群每小时上限", ref numCap, x); x += 130;
        AddNum(t, "群内冷却(秒)", ref numCool, x); x += 130;
        AddNum(t, "思考延迟最小(秒)", ref numDMin, x); x += 130;
        AddNum(t, "思考延迟最大(秒)", ref numDMax, x); x += 130;
        AddNum(t, "大号在线不抢话(秒)", ref numPause, x); x += 130;
        AddNum(t, "撤回窗口(秒)", ref numRecall, x);

        // 【已移除】原来这里第一行左边是「活跃时段（如 20-24,9-12；留空=全天）」输入框（behavior.active_hours）：
        //   机器人现在有自己的作息系统（config.json → sleep），这行不再需要，界面上去掉。
        //   config.json 里的 active_hours 字段一个字没删，只是面板不再暴露。
        // 🚫 2026-10-01 爸爸："本地模型保持部署，但不要让它作为霄的兜底了，霄也不需要兜底模型这块的设置了"
        //    → 「主导 AI」（deepseek/local）、「本地兜底模型」两个控件、以及「打开Qwen训练包」按钮整块拿掉，
        //      总览里也不提本地模型了（面板上不留任何跟兜底模型有关的东西）。
        //      「一键刷新风格」按钮改成只刷风格档案（tools\refresh_style.ps1 里的 Qwen 两步已移除）。
        var l3 = new Label(); l3.Text = "DeepSeek 模型"; l3.SetBounds(10, 80, 120, 20); t.Controls.Add(l3);
        tbDsModel.SetBounds(10, 102, 150, 26); t.Controls.Add(tbDsModel);

        // ---- 🐱✂ 两个开关（猫娘模式 / 断句）：勾一下立刻生效，不用点「应用设置」 ----
        //   为什么单独放一行、而不是并进上面那 6 个数字框：这两个是"说话的样子"，爸爸手动控制最频繁。
        //   🔥 2026-10-16 加第三个：火力全开（behavior.fire_mode）—— 阴阳怪气/嘲讽/毒舌放行，
        //     爸爸一句「关闭火力全开」或这里取消勾选，都**立刻**恢复（措辞与注释见 src/fire.js）。
        CheckBox[] toggles = AddToggleRow(t, 10, 190,
            new string[] { "🐱 猫娘模式（末尾带「喵～」）", "✂ 断句（闲聊拆成几个小句）", "🔥 火力全开（阴阳怪气/嘲讽/毒舌放行）" },
            new CheckBox[] { chkNyan, chkSplit, chkFire });
        try
        {
            toggles[0].CheckedChanged += (s, e) =>
            {
                if (!settingsLoaded || suppressToggleSend) return;
                Send("设置 猫娘模式 " + (chkNyan.Checked ? "开" : "关"));
                LogLine("[控制台] 猫娘模式 → " + (chkNyan.Checked ? "开" : "关") + "（已发给她写进 config.json）");
            };
            toggles[1].CheckedChanged += (s, e) =>
            {
                if (!settingsLoaded || suppressToggleSend) return;
                Send("设置 断句 " + (chkSplit.Checked ? "开" : "关"));
                LogLine("[控制台] 断句 → " + (chkSplit.Checked ? "开" : "关") + "（已发给她写进 config.json）");
            };
            // 🔥 火力全开：勾/取消都立刻下发；取消勾选 = 关（她要**立即**停）
            if (toggles.Length > 2 && toggles[2] != null)
            toggles[2].CheckedChanged += (s, e) =>
            {
                if (!settingsLoaded || suppressToggleSend || chkFire == null) return;
                Send("设置 火力全开 " + (chkFire.Checked ? "开" : "关"));
                LogLine("[控制台] 🔥 火力全开 → " + (chkFire.Checked ? "开（阴阳怪气/嘲讽放行；说「关闭火力全开」或取消勾选立刻停）" : "关（已恢复原来的软口径）") + "（已发给她写进 config.json）");
            };
        }
        catch { }

        // 🛠🔁🔓 权限开关（常开）：改代码 / 自重启 / 高级指令
        //   爸爸 2026-10-17："我没看到这个权限开关……以后这个开关常开吧，我不想每次都动手。改代码也是。"
        //   根因：她照着 selfupgrade.js 的报错文案念「设置 改代码 开 / 设置 高级指令 开」，可那两个指令
        //   从没实现过、控制台也没开关 → 爸爸怎么找都找不到。现在三条指令都真接上了，这里也给上开关。
        //   ⚠ 她本人改不了这三项（SELF_FORBIDDEN_CONFIG 黑名单），这里/爸爸指令是唯一入口。
        try
        {
            // 位置：贴在本页最下面那一排输入框（主人QQ / 口令锁，y=292~340）下面，别再压上去。
            CheckBox[] perms = new CheckBox[] { chkCode, chkRestart, chkAdvanced };
            string[] plabels = new string[] { "🛠 改代码（她能自己升级）", "🔁 自重启（她自己重启）", "🔓 高级指令（改白名单外的参数）" };
            int px = 10;
            for (int i = 0; i < perms.Length; i++)
            {
                perms[i].Text = plabels[i];
                perms[i].AutoSize = true;
                perms[i].SetBounds(px, 352, 260, 24);
                t.Controls.Add(perms[i]);
                px += 270;
            }
            var capPerm = new Label();
            capPerm.Text = "权限开关（常开就行）：她本人拧不动这三项，只有这里 / 爸爸指令能开关";
            capPerm.SetBounds(10, 382, 760, 20);
            t.Controls.Add(capPerm);
            if (perms[0] != null)
                perms[0].CheckedChanged += (s, e) =>
                {
                    if (!settingsLoaded || suppressToggleSend) return;
                    Send("设置 改代码 " + (chkCode.Checked ? "开" : "关"));
                    LogLine("[控制台] 🛠 改代码 → " + (chkCode.Checked ? "开（她能自己改代码/自升级）" : "关（只能改参数）"));
                };
            if (perms[1] != null)
                perms[1].CheckedChanged += (s, e) =>
                {
                    if (!settingsLoaded || suppressToggleSend) return;
                    Send("设置 自重启 " + (chkRestart.Checked ? "开" : "关"));
                    LogLine("[控制台] 🔁 自重启 → " + (chkRestart.Checked ? "开（她能自己重启）" : "关（只能爸爸手动重启）"));
                };
            if (perms[2] != null)
                perms[2].CheckedChanged += (s, e) =>
                {
                    if (!settingsLoaded || suppressToggleSend) return;
                    Send("设置 高级指令 " + (chkAdvanced.Checked ? "开" : "关"));
                    LogLine("[控制台] 🔓 高级指令 → " + (chkAdvanced.Checked ? "开（可改白名单外的参数）" : "关（只改白名单内）"));
                };
        }
        catch { }

        btnApplySettings = AddBtn(t, "💾 应用设置（只下发改过的项）", 10, 146, 300, 36, (s, e) => ApplySettings());
        AddBtn(t, "🔄 重新读取当前设置", 320, 146, 200, 36, (s, e) => { FillSettings(true); MessageBox.Show("已从 config.json 重新读取当前设置。"); });
        // 注：原来「打开 config.json」和「重新读取当前设置」都放在 (280,146)，前者被后者整个盖住（点不到），
        //     顺手挪到 (530,146)，两个按钮现在都能点到。
        AddBtn(t, "打开 config.json", 530, 146, 150, 36, (s, e) => Process.Start("notepad.exe", CfgFile));
        AddBtn(t, "打开风格档案", 690, 146, 150, 36, (s, e) => Process.Start("notepad.exe", Path.Combine(Data, "persona\\style.md")));
        // 🧹 2026-10-14：「一键刷新说话风格」在这一页删了 —— 跟「总览」那个重复（当时留了总览那个）
        // 🧹 2026-10-16：总览那个现在也删了（爸爸要求"不用放在明面上"）—— 所以**全控制台**都不再有这个按钮。
        //   它是维护用的，走命令行：tools\刷新说话风格.bat 或 node tools\build_profile.mjs。
        //   这一页保留的「打开风格档案」只是拿记事本看她现在的 style.md，只读、不改任何东西。
        // 🩸 2026-10-01：调参这件事最要紧的是"能核对"——点一下让她把**真正生效**的值报回来，
        //   回执会出现在「对话」页（面板来的指令现在也会写进对话页，见 bot.js 的 consoleEcho）。
        // 🩸 2026-10-16：这一排原来在 (320,190,240,34)，正好压在**第三个开关**（🔥 火力全开，也在 y=190）
        //   上面 → 先下移到 y=218 让开。
        // 📐 2026-10-16（爸爸："对齐吧"）：y=218 这一排**靠左对齐到 x=10**了 —— 原来从 320 起，左边空着
        //   320px，跟同页其它排（「应用设置」从 x=10 起）不一致。现在 (10,218,240,34)，
        //   「测试 AI」紧跟其后 (260,218,110,34)，中间 10px 缝，与同页其它按钮间距一致。
        //   为了腾出左边这一列（x<330）：「界面主题」标签+下拉从 (10,236)/(10,258) **挪到上面一行**
        //   (180,80)/(180,102)，紧挨「DeepSeek 模型」那个框（10..160），缝 20px ——
        //   那边原本是一大片空地，等于顺手把空档也填了。灰字 lblSetHint 留在 (380,258) 不动。
        AddBtn(t, "📋 看当前参数（她真正生效的）", 10, 218, 240, 34, (s, e) =>
        {
            Send("参数");
            MessageBox.Show("已把「参数」发给她。\n\n2 秒后在「对话」页（不是这里）看她报回来的完整清单；"
                + "同一行也会进「原始日志」。\n若对话页没有任何回话，说明她没在运行（按钮下方总览会显示）。");
        });
        // 🧭 2026-10-16（爸爸的决定）：「测试 AI」**从「总览」页搬到这一页** —— 日常不占总览的版面，
        //   排查模型链路时在「设置」页找得到。紧挨「看当前参数」右边、同一行同一高度(34)，缝 10px；
        //   宽度 110 刚好放下"测试 AI"四个字。动作与总览原来那个**完全一样**：Send("测试")。
        //   后端（src\bot.js 的 /^(测试|ping)$/ 分支）和回执进「对话」页那套一个字没改。
        AddBtn(t, "测试 AI", 260, 218, 110, 34, (s, e) => Send("测试"));
        lblSetHint = new Label();
        lblSetHint.AutoSize = false;
        lblSetHint.ForeColor = SystemColors.GrayText;
        lblSetHint.Font = new Font("Microsoft YaHei UI", 8f);
        // 📐 2026-10-16：这段灰字原来在 (330,236,610,46) —— 正好压在上面「📋 看当前参数」
        //   （当时在 320,218,240,34）的下半截上（两个控件的文字叠在一起，渲染出来能看见）。
        //   加了「测试 AI」以后会被压得更厉害，所以整块下移让开：改成 (380,258,540,46)。
        //   新位置与「主人QQ/口令锁」标签 (10,292 / 210,292)、保存按钮 (370,312) **都不重叠**；
        //   「界面主题」那一组现在已经挪到 (180,80)/(180,102)，也不冲突。
        //   📐 2026-10-16：宽度收到 500（400..900），好跟右边挪过来的「指令口令锁」标签框（210..390）真正分开。
        lblSetHint.SetBounds(400, 258, 500, 46);
        lblSetHint.Text = "面板上的数字每 2 秒自动跟随 config.json（你正在输入的那一栏不会被覆盖）；"
            + "点「应用设置」只把**你改过、且和 config.json 不一样**的项发给她，其余一个字都不发。";
        t.Controls.Add(lblSetHint);

        // 🎨 2026-10-02 爸爸："能改一下控制台的外观吗？"
        //   → 加一个「界面主题」下拉：选完点「应用设置」（或直接选，见下面的 SelectedIndexChanged）
        //     给她发 `设置 主题 <名字>` → 写 config.json 的 panel.theme → 皮肤引擎每 2 秒读一次，**立刻换肤**。
        //     皮肤表在 tools\panel\skin.cs（目前 7 套；她那边也有同名指令，QQ 里发也行）。
        // 📐 2026-10-16（爸爸："对齐吧"）：这一组从 (10,236)/(10,258) **挪到「DeepSeek 模型」右边**
        //   —— (180,80) 标签 + (180,102) 下拉，跟 tbDsModel（10..160）留 20px 缝。
        //   两个原因：① 把 y=218 那一排腾出来给「看当前参数 / 测试 AI」靠左对齐（不然那排正好压在这组上面）；
        //   ② 这一行右边原来空着 700 多像素，挪过来顺手把空档填了。
        var lTh = new Label(); lTh.Text = "界面主题（选完 2 秒内换肤）"; lTh.SetBounds(180, 80, 260, 20); t.Controls.Add(lTh);
        cmbTheme.SetBounds(180, 102, 260, 26);
        cmbTheme.DropDownStyle = ComboBoxStyle.DropDownList;
        try { cmbTheme.Items.AddRange(Skin.ThemeNames()); } catch { }
        cmbTheme.SelectedIndexChanged += (s, e) =>
        {
            try
            {
                if (!settingsLoaded || cmbTheme.SelectedItem == null) return;
                string want = Convert.ToString(cmbTheme.SelectedItem);
                string cur = JsonStrNth(SafeRead(CfgFile), "theme", 1);     // config.json 里第一个 theme = panel.theme
                if (want == cur) return;
                Send("设置 主题 " + want);
                LogLine("[控制台] 换肤 → " + want + "（已发给她写进 config.json）");
            }
            catch { }
        };
        t.Controls.Add(cmbTheme);

        // 【已移除】原来这一整块是「认主 / 群聊命令模式（口令）」，已按主人要求整块拿掉：
        //   · 认主短语（command_mode.ack_phrases，"我是你主人"那类）本来就只由 bot.js 兜底默认值，面板从来没暴露编辑框
        //   · 「开启命令模式口令」(command_mode.enable_phrase) / 「结束命令模式口令」(command_mode.disable_phrase) 输入框 → 去掉
        //   · 按钮「💾 应用认主/口令」（ApplyIdentity）→ 改成只管 主人QQ 与 口令锁
        //   · 原来那段「用法：主人在群里发『开启口令』…」提示（含认主/口令字样）→ 整段去掉
        //   · config.json 的 command_mode.* 字段一个字没删，QQ 高级指令（设置 开口令/闭口令）仍可改
        // 📐 2026-10-16：这一排原来是这样：l5 宽 200（10..210）跟右边「指令口令锁」标签框（180..360）
        //   在 180..210 这段**框是叠着的**；我先试着把 l5 收窄到 170，结果**把字截断了**
        //   （渲染出来是"主人QQ（只有他能下指"，少最后两个字）—— 因为皮肤会把字号放大，这行字实际要 ~200px。
        //   所以改回 200，改成**把右边那三样各往右挪 30px、灰字往右挪 20px**，让框也真的分开：
        //   l5(10..210) → l8(210..390) → 保存按钮(370..570)；灰字 500 宽（400..900）避开 l8 的框。
        //   这样既没有截断，也没有任何两个控件的框相交。
        var l5 = new Label(); l5.Text = "主人QQ（只有他能下指令）"; l5.SetBounds(10, 292, 200, 20); t.Controls.Add(l5);
        tbMaster.SetBounds(10, 314, 150, 26); t.Controls.Add(tbMaster);
        var l8 = new Label(); l8.Text = "指令口令锁（可空）"; l8.SetBounds(210, 292, 180, 20); t.Controls.Add(l8);
        tbSecret.SetBounds(210, 314, 150, 26); t.Controls.Add(tbSecret);
        AddBtn(t, "💾 保存主人QQ / 口令锁", 370, 312, 200, 30, (s, e) => ApplyIdentity());
    }

    void ApplyIdentity()
    {
        // 只下发还留在界面上的两项（认主/命令模式口令已从界面移除，这里不再发「设置 开口令/闭口令」）
        if (!string.IsNullOrWhiteSpace(tbMaster.Text)) Send("设置 主人 " + tbMaster.Text.Trim());
        Send("设置 口令 " + tbSecret.Text.Trim());
        MessageBox.Show("已下发主人QQ / 口令锁设置（2 秒内生效）。");
    }

    void BuildLog()
    {
        // 2026-09-27 爸爸：「记忆的功能可以替代日志了，日志的部分删掉吧」→ 独立的「日志」页签整个去掉。
        // 面板日志（data\panel_log.txt）照旧在写（排查问题、面板回执都靠它），
        // 只是不再单独开一页展示 —— 「指令台」页面右侧仍然实时显示最近 60 行。
    }

    // =====================================================================================
    // 页签「B站」 · 页签「皮套」（2026-10-21 新增）
    //
    // 设计口径：
    //   · **不新写后端**：B 站这页的每个动作都只是把现成的脚本/模块拉起来跑一次
    //     （tools\bili_login_scan.mjs、src\bilibili_write.js 的 biliAtFeed() / biliMe()）；
    //     皮套这页只是跟已经在跑的 http://127.0.0.1:8123 说话，不碰 serve.mjs 本身。
    //   · **按钮统一样式**：全部走 AddBtn（内部就是 skin.cs 的 Skin.RoundButton 圆角幽灵按钮），
    //     勾选框走 Skin.RoundCheck —— 跟「总览」「设置」等页面完全同一套语言，悬停有反馈。
    //   · **配置写回只动目标键**：见下面 WriteCfgScalar 开头那段注释（本页最容易踩的坑）。
    //   · **网络一律不占 UI 线程**：HTTP 与 node 都丢到后台线程（超时 2 秒 / 25 秒），
    //     皮套没开、node 卡住的时候，控制台照样能点别的地方，也绝不会崩。
    // =====================================================================================

    // ---------- 路径 / 常量 ----------
    static string BiliCookieFile { get { return Path.Combine(Data, "bili_cookie.json"); } }
    static string BiliStateFile { get { return Path.Combine(Data, "bili_write_state.json"); } }
    static string BiliLoginLogFile { get { return Path.Combine(Data, "tmp", "bili_login.log"); } }
    static string BiliNodeLogFile { get { return Path.Combine(Data, "tmp", "bili_node.log"); } }
    static string CfgCheckLogFile { get { return Path.Combine(Data, "tmp", "cfg_check.log"); } }
    static string PetStateFile { get { return Path.Combine(Data, "pet_state.json"); } }
    const string PetBase = "http://127.0.0.1:8123";                 // 皮套（鲸鱼娘悬浮壳）的控制队列，只读它不启停它
    const string PetShellExe = "C:\\Users\\Administrator\\Desktop\\桌面整理_2026-10-11\\项目\\DS_Whale\\鲸鱼娘悬浮壳.exe";
    const int HttpTimeoutMs = 2000;                                 // 本机 HTTP 超时：2 秒，够快也不至于把界面拖住

    // ---------- 控件 ----------
    TabPage tabBili = null, tabPet = null;
    Label lblBiliStat = null, lblBiliHint = null, lblPetStat = null, lblPetHint = null;
    TextBox tbBiliOut = null, tbPetOut = null;
    CheckBox chkBiliWrite = null, chkBiliDry = null, chkPetOn = null, chkPetAuto = null;
    ComboBox cmbPetExpr = null;
    System.Windows.Forms.Timer petTimer = null;
    bool cfgToggleFill = false;          // 程序回填复选框时置 true（否则"打开控制台"就等于替爸爸按了一次开关）
    bool biliWriteShown = false, biliDryShown = false;   // 面板上那两个闸门开关"上次显示的值"，用来判断到底哪个真变了
    int petBusy = 0, biliBusy = 0;       // 后台任务重入闸：上一轮没回来就不许再发（不然点十下就发十次）
    string petExprSig = "";              // 表情下拉的签名：列表没变就不重建（不抢用户当前选中）
    string petStatusLine = "（还没查）", petInfoNote = "";

    // ---------- 后台线程小工具 ----------
    /// 把活儿丢到后台线程（HTTP 2 秒超时、node 25 秒超时都在这儿跑）。
    /// 为什么不直接在按钮里同步调：皮套没开时 GetResponse 会一直等到超时，
    /// 那 2 秒整个窗口是僵的（"点了没反应"），而且 node 那边可能要几十秒。
    void Bg(System.Threading.WaitCallback inner)
    {
        try
        {
            System.Threading.ThreadPool.QueueUserWorkItem(delegate(object st)
            {
                try { inner(st); }
                catch (Exception e) { try { LogLine("[控制台] 后台任务异常：" + e.Message); } catch { } }
            });
        }
        catch (Exception e) { try { LogLine("[控制台] 后台任务排队失败：" + e.Message); } catch { } }
    }
    /// 后台线程把结果送回到 UI 线程。返回 false = 没送到（窗体已关 / 句柄还没建出来），
    /// 调用方必须据此把"重入闸"放开 —— 否则那个闸会永远卡在 1，这一页就再也不刷新了。
    /// 🩸 2026-10-21 现场踩到的坑：BuildPet 里首次 RefreshPetPage 时窗口句柄还没建，
    ///   后台拿到的状态送不回 UI → petBusy 一直是 1 → 之后每次刷新都被"上一轮还没回来"挡掉，
    ///   皮套页永远停在"正在查…"、表情下拉框永远空的。所以这里必须回一个 bool。
    bool Ui(MethodInvoker a)
    {
        try
        {
            if (IsDisposed || !IsHandleCreated) return false;
            BeginInvoke(a);
            return true;
        }
        catch { return false; }
    }

    // ---------- 本机 HTTP（带超时、不用代理）----------
    /// GET 一个本机 URL。失败**抛异常**，调用方必须 try/catch（皮套没开就是这个路径）
    static string HttpGet(string url, int timeoutMs)
    {
        var req = (System.Net.HttpWebRequest)System.Net.WebRequest.Create(url);
        req.Method = "GET";
        req.Timeout = timeoutMs;
        req.ReadWriteTimeout = timeoutMs;
        req.Proxy = null;           // 127.0.0.1 走系统代理会莫名超时（这类坑项目里踩过）
        req.KeepAlive = false;
        using (var resp = req.GetResponse())
        using (var sr = new StreamReader(resp.GetResponseStream(), Encoding.UTF8))
            return sr.ReadToEnd();
    }
    /// POST 一段 JSON 到本机 URL。同样失败抛异常
    static string HttpPostJson(string url, string json, int timeoutMs)
    {
        var req = (System.Net.HttpWebRequest)System.Net.WebRequest.Create(url);
        req.Method = "POST";
        req.ContentType = "application/json";
        req.Timeout = timeoutMs;
        req.ReadWriteTimeout = timeoutMs;
        req.Proxy = null;
        req.KeepAlive = false;
        byte[] body = Encoding.UTF8.GetBytes(json == null ? "" : json);
        req.ContentLength = body.Length;
        using (var s = req.GetRequestStream()) s.Write(body, 0, body.Length);
        using (var resp = req.GetResponse())
        using (var sr = new StreamReader(resp.GetResponseStream(), Encoding.UTF8))
            return sr.ReadToEnd();
    }

    // ---------- 跑 node（输出重定向到文件再读，不走管道）----------
    /// 起一个隐藏窗口的 cmd 跑 node，stdout+stderr 全部重定向到 logFile。
    /// 为什么不用管道：跟项目里 NodeExe() 的既有做法保持一致（历史上管道在某些环境下会把父进程拖住），
    /// 而且重定向到文件的好处是——进程被杀了，日志还在，能事后看它到底跑到了哪一步。
    static Process StartNodeToLog(string nodeArgs, string logFile)
    {
        try
        {
            string d = Path.GetDirectoryName(logFile);
            if (!string.IsNullOrEmpty(d) && !Directory.Exists(d)) Directory.CreateDirectory(d);
        }
        catch { }
        try { if (File.Exists(logFile)) File.Delete(logFile); } catch { }
        string node = NodeExe();
        if (string.IsNullOrEmpty(node)) node = "node.exe";     // 找不到就用 PATH 里的
        // 整条命令再套一层引号，cmd /c 才会把内部的引号和 > 正确当成"一个参数 + 一次重定向"
        string inner = "\"" + node + "\" " + nodeArgs + " > \"" + logFile + "\" 2>&1";
        var psi = new ProcessStartInfo("cmd.exe", "/c \"" + inner + "\"");
        psi.WorkingDirectory = Root;
        psi.UseShellExecute = false;
        psi.CreateNoWindow = true;
        psi.WindowStyle = ProcessWindowStyle.Hidden;
        return Process.Start(psi);
    }
    /// 跑 node 并等它结束（最多 timeoutMs），返回日志全文。
    /// ⚠ 只能在后台线程里调（会阻塞）；超时就杀掉，并把已经写进日志的部分照样返回。
    static string RunNodeToLog(string nodeArgs, string logFile, int timeoutMs, out int exitCode)
    {
        exitCode = -1;
        Process p = null;
        try { p = StartNodeToLog(nodeArgs, logFile); }
        catch (Exception e) { return "启动 node 失败：" + e.Message; }
        if (p == null) return "启动 node 失败：Process.Start 返回 null";
        bool done;
        try { done = p.WaitForExit(timeoutMs); } catch { done = false; }
        if (!done)
        {
            try { p.Kill(); } catch { }
            try { p.WaitForExit(1500); } catch { }
            string part = SafeRead(logFile);
            return part + "\r\n（超过 " + (timeoutMs / 1000) + " 秒还没结束，已经中止；日志：" + logFile + "）";
        }
        try { exitCode = p.ExitCode; } catch { }
        string outp = SafeRead(logFile);
        try { p.Dispose(); } catch { }
        return outp;
    }

    // ---------- 只读输出框追加（不弹模态框、也不写进聊天记录）----------
    /// 往指定只读框追加带时间戳的一段话。ReadOnly 只挡用户输入，程序往里写没问题。
    void SayTo(TextBox tb, string s)
    {
        if (tb == null) return;
        try
        {
            string body = (s == null ? "" : s).Replace("\r\n", "\n").Replace("\n", "\r\n");
            tb.AppendText("[" + DateTime.Now.ToString("HH:mm:ss") + "] " + body + "\r\n");
            if (tb.TextLength > 60000) tb.Text = tb.Text.Substring(tb.TextLength - 30000);   // 太长就裁掉前半，免得越用越卡
            tb.SelectionStart = tb.TextLength;
            tb.ScrollToCaret();
        }
        catch { }
    }
    void BiliSay(string s) { SayTo(tbBiliOut, s); }
    void PetSay(string s) { SayTo(tbPetOut, s); }

    // ---------- 小工具 ----------
    static long ToLong(string s) { long r; return long.TryParse((s ?? "").Trim(), out r) ? r : 0; }
    /// 秒 → "18 小时 12 分"
    static string FmtDur(long sec)
    {
        if (sec < 0) sec = 0;
        long h = sec / 3600, m = (sec % 3600) / 60;
        if (h > 0) return h + " 小时 " + m + " 分";
        if (m > 0) return m + " 分 " + (sec % 60) + " 秒";
        return sec + " 秒";
    }
    /// 毫秒时间戳 → "3 分钟前"
    static string FmtAgo(long ms)
    {
        if (ms <= 0) return "（没记过时间）";
        long ago = NowMs() - ms;
        if (ago < 0) ago = 0;
        if (ago < 60000) return Math.Max(1, ago / 1000) + " 秒前";
        if (ago < 3600000) return (ago / 60000) + " 分钟前";
        return (ago / 3600000) + " 小时前";
    }
    /// ISO8601（如 2026-10-21T10:16:20.871Z）→ 本地时间文本；解析不了就原样返回
    static string FmtWhen(string iso)
    {
        string s = (iso ?? "").Trim();
        if (s.Length == 0) return "（没记）";
        try
        {
            DateTime dt;
            if (DateTime.TryParse(s, null, System.Globalization.DateTimeStyles.RoundtripKind, out dt))
            {
                if (dt.Kind == DateTimeKind.Local) return dt.ToString("yyyy-MM-dd HH:mm");
                return dt.ToLocalTime().ToString("yyyy-MM-dd HH:mm");
            }
        }
        catch { }
        return s;
    }

    // =====================================================================================
    // config.json 的"最小改写"工具
    // -------------------------------------------------------------------------------------
    // ⚠ 这是这两页最需要小心的地方。config.json 有 79KB / 2000 多行，里面全是 _note 长注释、
    //   有讲究的键顺序、不带 BOM 的 LF 换行。如果按常规做法"读成对象 → 改字段 → 重新序列化写回"，
    //   整份文件的格式/顺序/转义/换行会被**全部重写**（等于其它键都被动过了）——
    //   而爸爸的要求是"只改这几个键，别的键一个字节都不许动"。
    // 所以这里走**下标级最小替换**：
    //   ① 用 SkipString + 极简递归下降，在原文里定位「键路径」（如 bilibili.write.enabled）对应**值**的起止下标；
    //   ② 只把那一小段字面量换成新值，其余字符原样拼回去（注释、缩进、换行、键顺序一个不动）；
    //   ③ 键不存在（例如第一次写 pet.scale）→ 当成父对象的**最后一个成员**插进去，缩进照抄上一个成员；
    //   ④ 落盘前用 JavaScriptSerializer 全量解析 + 回读目标键自检，任何一步不对就**原样放弃**（不写盘）；
    //   ⑤ 原子落盘：先写 X.paneltmp 再 File.Replace，盘上永远不会出现"写了一半的 config.json"。
    //   （另外每次写完还会用 node 再自检一遍 require('./config.json')，见 VerifyCfgWithNode。）
    // =====================================================================================
    static int CfgSkipWs(string s, int i) { while (i < s.Length && char.IsWhiteSpace(s[i])) i++; return i; }

    /// 跳过 s[i] 开头的一个 JSON 值，返回它结束后的下标
    static int CfgSkipValue(string s, int i)
    {
        i = CfgSkipWs(s, i);
        if (i >= s.Length) return s.Length;
        char c = s[i];
        if (c == '"') { int e = SkipString(s, i); return e < 0 ? s.Length : e + 1; }
        if (c == '{' || c == '[')
        {
            int depth = 0;
            while (i < s.Length)
            {
                char d = s[i];
                if (d == '"') { int e = SkipString(s, i); if (e < 0) return s.Length; i = e + 1; continue; }
                if (d == '{' || d == '[') depth++;
                else if (d == '}' || d == ']') { depth--; if (depth == 0) return i + 1; }
                i++;
            }
            return s.Length;
        }
        while (i < s.Length && s[i] != ',' && s[i] != '}' && s[i] != ']' && s[i] != '\n' && s[i] != '\r') i++;
        return i;
    }

    /// 在 s[objStart]=='{' 这个对象里找成员 key，返回它**值**的起止下标（不含值的尾随空白）
    static bool CfgMember(string s, int objStart, string key, out int valStart, out int valEnd)
    {
        valStart = -1; valEnd = -1;
        if (s == null || objStart < 0 || objStart >= s.Length || s[objStart] != '{') return false;
        int i = objStart + 1;
        while (true)
        {
            i = CfgSkipWs(s, i);
            if (i >= s.Length || s[i] == '}') return false;
            if (s[i] == ',') { i++; continue; }
            if (s[i] != '"') return false;                      // 结构性异常 → 交给调用方放弃
            int ke = SkipString(s, i);
            if (ke < 0) return false;
            string k = UnescapeJson(s.Substring(i + 1, ke - i - 1));
            int colon = s.IndexOf(':', ke + 1);
            if (colon < 0) return false;
            int vs = CfgSkipWs(s, colon + 1);
            int ve = CfgSkipValue(s, vs);
            if (k == key)
            {
                int ve2 = ve;
                while (ve2 > vs && char.IsWhiteSpace(s[ve2 - 1])) ve2--;   // 别把 , 前面的空格一起吃掉
                valStart = vs; valEnd = ve2;
                return true;
            }
            i = ve;
        }
    }

    /// 定位「键路径」指向的那个值。找不到返回 false
    static bool CfgSpan(string s, string[] path, out int valStart, out int valEnd)
    {
        valStart = -1; valEnd = -1;
        if (s == null || path == null || path.Length == 0) return false;
        int obj = CfgSkipWs(s, 0);
        if (obj >= s.Length || s[obj] != '{') return false;
        for (int i = 0; i < path.Length; i++)
        {
            int a, b;
            if (!CfgMember(s, obj, path[i], out a, out b)) return false;
            if (i == path.Length - 1) { valStart = a; valEnd = b; return true; }
            if (s[a] != '{') return false;
            obj = a;
        }
        return false;
    }

    /// 定位「键路径」指向的那个**对象**（path 指向对象本身），返回它的 '{' 下标
    static bool CfgObjAt(string s, string[] path, out int objStart)
    {
        objStart = -1;
        int cur = CfgSkipWs(s, 0);
        if (cur >= s.Length || s[cur] != '{') return false;
        if (path != null)
        {
            for (int i = 0; i < path.Length; i++)
            {
                int a, b;
                if (!CfgMember(s, cur, path[i], out a, out b)) return false;
                if (a >= s.Length || s[a] != '{') return false;
                cur = a;
            }
        }
        objStart = cur;
        return true;
    }

    /// 找对象"最后一个成员"的值结束位置（用来插入新键）。空对象时返回 '{'+1 且 needComma=false
    static bool CfgObjTail(string s, string[] path, out int insertAt, out bool needComma, out string indent)
    {
        insertAt = -1; needComma = false; indent = "    ";
        int obj;
        if (!CfgObjAt(s, path, out obj)) return false;
        int i = CfgSkipWs(s, obj + 1);
        if (i >= s.Length) return false;
        if (s[i] == '}') { insertAt = obj + 1; needComma = false; return true; }     // 空对象 {}
        int lastKey = -1, lastValEnd = -1;
        while (true)
        {
            i = CfgSkipWs(s, i);
            if (i >= s.Length || s[i] == '}') break;
            if (s[i] == ',') { i++; continue; }
            if (s[i] != '"') return false;
            int ke = SkipString(s, i);
            if (ke < 0) return false;
            int colon = s.IndexOf(':', ke + 1);
            if (colon < 0) return false;
            int vs = CfgSkipWs(s, colon + 1);
            int ve = CfgSkipValue(s, vs);
            lastKey = i; lastValEnd = ve;
            i = ve;
        }
        if (lastValEnd < 0) return false;
        insertAt = lastValEnd; needComma = true;
        // 缩进照抄最后一个成员那一行（这样插进去的键跟邻居对齐，不破坏文件观感）
        int nl = lastKey - 1;
        while (nl >= 0 && s[nl] != '\n') nl--;
        var ws = new StringBuilder();
        for (int k = nl + 1; k < lastKey; k++)
        {
            if (s[k] == ' ' || s[k] == '\t') ws.Append(s[k]); else break;
        }
        if (ws.Length > 0) indent = ws.ToString();
        return true;
    }

    static string CfgJoin(string[] path) { return path == null ? "" : string.Join(".", path); }

    /// 读「键路径」的字面量（字符串去掉引号、对象原样返回原文）
    static bool CfgText(string s, string[] path, out string val)
    {
        val = "";
        int a, b;
        if (!CfgSpan(s, path, out a, out b)) return false;
        string raw = s.Substring(a, b - a);
        if (raw.Length >= 2 && raw[0] == '"') val = UnescapeJson(raw.Substring(1, raw.Length - 2));
        else val = raw.Trim();
        return true;
    }
    static bool CfgBool(string s, string[] path, bool dft)
    {
        string v;
        if (!CfgText(s, path, out v)) return dft;
        return v == "true";
    }
    static long CfgLong(string s, string[] path, long dft)
    {
        string v;
        if (!CfgText(s, path, out v)) return dft;
        long r;
        return long.TryParse(v.Trim(), out r) ? r : dft;
    }
    static double CfgDouble(string s, string[] path, double dft)
    {
        string v;
        if (!CfgText(s, path, out v)) return dft;
        double r;
        return double.TryParse(v.Trim(), System.Globalization.NumberStyles.Float,
            System.Globalization.CultureInfo.InvariantCulture, out r) ? r : dft;
    }

    /// 只改 config.json 里 path 指向的**那一个标量值**，其余字节一个不动（原理解释见上面那段注释）
    static bool WriteCfgScalar(string[] path, string literal, out string err)
    {
        return WriteCfgScalarAt(CfgFile, path, literal, out err);
    }
    /// 同上，但文件可指定（--cfgsmoke 自检要在 config.json 的**副本**上跑，绝不碰真文件）
    static bool WriteCfgScalarAt(string file, string[] path, string literal, out string err)
    {
        err = "";
        if (path == null || path.Length == 0) { err = "内部错误：键路径为空"; return false; }
        string oldText;
        try { oldText = File.ReadAllText(file, Encoding.UTF8); }
        catch (Exception e) { err = "读 " + Path.GetFileName(file) + " 失败：" + e.Message; return false; }
        if (oldText.Trim().Length == 0) { err = Path.GetFileName(file) + " 是空的，不敢写"; return false; }

        string newText;
        int vs, ve;
        if (CfgSpan(oldText, path, out vs, out ve) && ve > vs)
        {
            // ① 键已存在 → 只换这一个值的字面量
            if (oldText.Substring(vs, ve - vs) == literal) return true;      // 一模一样就不写盘（少动一次文件）
            newText = oldText.Substring(0, vs) + literal + oldText.Substring(ve);
        }
        else
        {
            // ② 键不存在（比如第一次写 pet.scale）→ 当父对象的最后一个成员插进去
            var parent = new string[path.Length - 1];
            for (int i = 0; i < parent.Length; i++) parent[i] = path[i];
            int insertAt; bool needComma; string indent;
            if (!CfgObjTail(oldText, parent, out insertAt, out needComma, out indent))
            {
                err = "config.json 里找不到父对象 " + CfgJoin(parent) + "，不敢乱插";
                return false;
            }
            string add = "\"" + JsonEscape(path[path.Length - 1]) + "\": " + literal;
            // 跟着文件本身的换行风格走（这份文件是 LF，不用硬编码 CRLF）
            string nl = oldText.IndexOf("\r\n", StringComparison.Ordinal) >= 0 ? "\r\n" : "\n";
            string piece = needComma ? ("," + nl + indent + add) : add;
            newText = oldText.Substring(0, insertAt) + piece + oldText.Substring(insertAt);
        }

        // ③ 自检一：整份 JSON 能不能解析（JavaScriptSerializer 跟 skin.cs 读主题用的是同一个解析器）
        try
        {
            var ser = new System.Web.Script.Serialization.JavaScriptSerializer();
            ser.MaxJsonLength = 16 * 1024 * 1024;
            var d = ser.Deserialize<Dictionary<string, object>>(newText.TrimStart('\uFEFF'));
            if (d == null) throw new Exception("解析结果是 null");
        }
        catch (Exception e)
        {
            err = "改完的 JSON 解析不了，已放弃写入（config.json 一个字节没动）：" + e.Message;
            return false;
        }
        // ④ 自检二：目标键读回来必须正好是新值（防止下标算错、写到了别的键上）
        string back;
        if (!CfgText(newText, path, out back) || back != literal)
        {
            err = "写回自检失败：读回来是「" + back + "」不是「" + literal + "」，已放弃写入";
            return false;
        }
        // ⑤ 原子落盘：临时文件 + File.Replace，盘上只可能是"旧内容"或"新内容"，不会半截
        try
        {
            string tmp = file + ".paneltmp";
            File.WriteAllText(tmp, newText, new UTF8Encoding(false));       // 原文件就没有 BOM，这里也不加
            try { File.Replace(tmp, file, null); }
            catch
            {
                File.WriteAllText(file, newText, new UTF8Encoding(false));   // Replace 不被支持时退回直接写
                try { File.Delete(tmp); } catch { }
            }
            return true;
        }
        catch (Exception e)
        {
            err = "写 " + Path.GetFileName(file) + " 失败（可能被别的进程占着）：" + e.Message;
            return false;
        }
    }

    /// 写完 config 再用 node 自检一遍：require('./config.json') 解析不了会非 0 退出。
    /// 放后台线程跑（绝不阻塞界面），结果只记到面板日志 + 本页输出框里。
    void VerifyCfgWithNode(string tag)
    {
        Bg(delegate(object st)
        {
            int code;
            string outp = RunNodeToLog("-e \"require('./config.json')\"", CfgCheckLogFile, 20000, out code);
            string msg = "[自检] config.json 能被 node 解析 = " + (code == 0 ? "是" : "否（exit=" + code + "）") + (tag == null ? "" : "，来自：" + tag);
            try { LogLine("[控制台] " + msg + (code == 0 ? "" : "；node 输出：" + (outp ?? "").Trim())); } catch { }
            Ui(delegate
            {
                if (tabPet != null && tabs.SelectedTab == tabPet) PetSay(msg);
                else BiliSay(msg);
            });
        });
    }

    // =====================================================================================
    // --cfgsmoke 自检：证明"配置写回只动目标键"
    //   在 config.json 的**副本**（data\tmp\_cfgsmoke.json）上跑四条路径，逐字符比对差异。
    //   为什么非要这个：配置写回是这两页最容易把爸爸 config 写坏的地方，
    //   "点下去没报错"完全不算证据 —— 必须能证明除目标值以外的每个字符都没变。
    // =====================================================================================
    /// 逐字符比较两份文本：返回"第一处不同在哪 + 两边各是什么 + 是否完全一致"
    static string DiffText(string a, string b)
    {
        if (a == b) return "完全一致（0 处差异）";
        int i = 0;
        int n = Math.Min(a.Length, b.Length);
        while (i < n && a[i] == b[i]) i++;
        int ea = a.Length, eb = b.Length;
        while (ea > i && eb > i && a[ea - 1] == b[eb - 1]) { ea--; eb--; }
        string segA = a.Substring(i, Math.Max(0, ea - i));
        string segB = b.Substring(i, Math.Max(0, eb - i));
        if (segA.Length > 160) segA = segA.Substring(0, 160) + "…(" + (ea - i) + " 字符)";
        if (segB.Length > 160) segB = segB.Substring(0, 160) + "…(" + (eb - i) + " 字符)";
        return "第 " + i + " 个字符起不同：原文「" + segA + "」→ 新文「" + segB + "」（前后缀全部相同）";
    }

    static void RunCfgSmoke(string outPath)
    {
        var sb = new StringBuilder();
        sb.AppendLine("=== config 最小改写自检（--cfgsmoke）" + DateTime.Now.ToString("yyyy-MM-dd HH:mm:ss") + " ===");
        string copy = Path.Combine(Data, "tmp", "_cfgsmoke.json");
        try
        {
            Directory.CreateDirectory(Path.Combine(Data, "tmp"));
            File.Copy(CfgFile, copy, true);
            string orig = File.ReadAllText(copy, Encoding.UTF8);
            sb.AppendLine("真文件：" + CfgFile + "（**不碰**）");
            sb.AppendLine("副本　：" + copy + "  " + new FileInfo(copy).Length + " 字节");
            sb.AppendLine();

            string err, t1, t2, t3, t4;
            bool ok;

            // ① bilibili.write.enabled: true → false
            ok = WriteCfgScalarAt(copy, new string[] { "bilibili", "write", "enabled" }, "false", out err);
            t1 = File.ReadAllText(copy, Encoding.UTF8);
            sb.AppendLine("① enabled → false：" + (ok ? "写入成功" : "失败：" + err));
            string v1;
            CfgText(t1, new string[] { "bilibili", "write", "enabled" }, out v1);
            sb.AppendLine("   读回 bilibili.write.enabled=" + v1 + "（期望 false）");
            sb.AppendLine("   跟原文的差异：" + DiffText(orig, t1));
            sb.AppendLine("   长度：原文 " + orig.Length + " → 新文 " + t1.Length);
            sb.AppendLine();

            // ② 再改回 true：必须跟原文件逐字符完全一致
            ok = WriteCfgScalarAt(copy, new string[] { "bilibili", "write", "enabled" }, "true", out err);
            t2 = File.ReadAllText(copy, Encoding.UTF8);
            sb.AppendLine("② enabled 改回 true：" + (ok ? "写入成功" : "失败：" + err));
            sb.AppendLine("   跟原文件是否逐字符完全一致（= 其它键一个字符都没动）=" + (t2 == orig ? "是 ✔" : "否 ✘  " + DiffText(orig, t2)));
            sb.AppendLine();

            // ③ 插入一个原本不存在的键 pet.scale（走"父对象末尾插入"那条路）
            ok = WriteCfgScalarAt(copy, new string[] { "pet", "scale" }, "0.46", out err);
            t3 = File.ReadAllText(copy, Encoding.UTF8);
            string v3;
            CfgText(t3, new string[] { "pet", "scale" }, out v3);
            sb.AppendLine("③ 插入 pet.scale = 0.46：" + (ok ? "写入成功" : "失败：" + err));
            sb.AppendLine("   读回 pet.scale=" + (v3 == null ? "" : v3) + "（期望 0.46）");
            sb.AppendLine("   跟②的差异：" + DiffText(t2, t3));
            // 再写一次同名键：必须走"已存在 → 只换值"的路，而且值相同时**连盘都不写**
            ok = WriteCfgScalarAt(copy, new string[] { "pet", "scale" }, "0.60", out err);
            t4 = File.ReadAllText(copy, Encoding.UTF8);
            string v4; CfgText(t4, new string[] { "pet", "scale" }, out v4);
            sb.AppendLine("   再改成 0.60：" + (ok ? "写入成功" : "失败：" + err) + "  读回=" + (v4 == null ? "" : v4)
                + "  差异：" + DiffText(t3, t4));
            sb.AppendLine();

            // ④ pet.enabled 往返（true → false → true，最后要回到 ③ 之后的原文）
            string baseText = t4;
            ok = WriteCfgScalarAt(copy, new string[] { "pet", "enabled" }, "false", out err);
            string t5 = File.ReadAllText(copy, Encoding.UTF8);
            string v5; CfgText(t5, new string[] { "pet", "enabled" }, out v5);
            sb.AppendLine("④ pet.enabled → false：" + (ok ? "写入成功" : "失败：" + err) + "  读回=" + (v5 == null ? "" : v5)
                + "  差异：" + DiffText(baseText, t5));
            ok = WriteCfgScalarAt(copy, new string[] { "pet", "enabled" }, "true", out err);
            string t6 = File.ReadAllText(copy, Encoding.UTF8);
            sb.AppendLine("   改回 true：" + (ok ? "写入成功" : "失败：" + err)
                + "  跟④之前是否逐字符完全一致=" + (t6 == baseText ? "是 ✔" : "否 ✘  " + DiffText(baseText, t6)));
            sb.AppendLine();

            // ⑤ 真拿 node 解析一遍这个副本（这就是"写完用 node 自检"的证据）
            int code;
            string nodeOut = RunNodeToLog("-e \"require('./data/tmp/_cfgsmoke.json')\"", CfgCheckLogFile, 20000, out code);
            sb.AppendLine("⑤ node -e \"require('./data/tmp/_cfgsmoke.json')\" → exit=" + code
                + (code == 0 ? "（能被 node 正常解析 ✔）" : "（解析失败 ✘：" + (nodeOut == null ? "" : nodeOut.Trim()) + "）"));
            // 顺便确认真文件的 mtime 没被我动过
            sb.AppendLine();
            sb.AppendLine("真 config.json " + new FileInfo(CfgFile).Length + " 字节，最后写入时间 " + File.GetLastWriteTime(CfgFile).ToString("yyyy-MM-dd HH:mm:ss") + "（自检全程没改它）");
        }
        catch (Exception e)
        {
            sb.AppendLine("自检异常：" + e.ToString());
        }
        try { File.WriteAllText(outPath, sb.ToString(), new UTF8Encoding(false)); } catch { }
        Console.WriteLine(sb.ToString());
        Environment.Exit(0);
    }

    // =====================================================================================
    // 页签「B站」
    // =====================================================================================
    void BuildBili()
    {
        tabBili = new TabPage("B站"); tabs.TabPages.Add(tabBili);

        // 顶部状态框：跟「总览」页的 lblStat 一个写法（FixedSingle 边框，配色交给皮肤）
        lblBiliStat = new Label();
        lblBiliStat.SetBounds(10, 8, 870, 84);
        lblBiliStat.BorderStyle = BorderStyle.FixedSingle;
        tabBili.Controls.Add(lblBiliStat);

        // 第一排：四个动作（样式与其它页完全一致：AddBtn → Skin.RoundButton 圆角幽灵按钮）
        AddBtn(tabBili, "📱 扫码登录", 10, 100, 150, 34, delegate { StartBiliScanLogin(); });
        AddBtn(tabBili, "👀 看谁 @ 了我", 170, 100, 170, 34, delegate { FetchBiliAtFeed(); });
        AddBtn(tabBili, "🔑 测试登录", 350, 100, 140, 34, delegate { TestBiliLogin(); });
        AddBtn(tabBili, "🔄 刷新", 500, 100, 110, 34, delegate { FillBiliPage(true); });

        // 扫码按钮正下方的提示（爸爸要求的原话）
        lblBiliHint = new Label();
        lblBiliHint.AutoSize = false;
        lblBiliHint.Text = "手机 B 站 App 扫码后会自动存好（登录过程写进 data\\tmp\\bili_login.log）";
        lblBiliHint.SetBounds(10, 140, 620, 20);
        tabBili.Controls.Add(lblBiliHint);

        // 两个闸门开关：勾一下**立刻**写回 config.json 的 bilibili.write.enabled / dry_run（只动这两个键）
        chkBiliWrite = new Skin.RoundCheck();
        chkBiliWrite.Text = "允许她动手：回评论/点赞/收藏";
        chkBiliWrite.SetBounds(10, 168, 330, 24);
        tabBili.Controls.Add(chkBiliWrite);
        chkBiliDry = new Skin.RoundCheck();
        chkBiliDry.Text = "只演练不真发";
        chkBiliDry.SetBounds(350, 168, 200, 24);
        tabBili.Controls.Add(chkBiliDry);
        chkBiliWrite.CheckedChanged += delegate { OnBiliToggleChanged(); };
        chkBiliDry.CheckedChanged += delegate { OnBiliToggleChanged(); };

        var lb = new Label();
        lb.Text = "输出（只读：「看谁 @ 了我」「测试登录」的结果写在这里，不弹框、也不进聊天记录）";
        lb.SetBounds(10, 198, 870, 20);
        tabBili.Controls.Add(lb);

        tbBiliOut = new TextBox();
        tbBiliOut.SetBounds(10, 220, 870, 300);
        SetupMono(tbBiliOut, false);            // 等宽、只读、可滚动、可复制（跟记忆页那几块一个样式）
        tabBili.Controls.Add(tbBiliOut);

        FillBiliPage(false);
    }

    /// 刷「B站」页：登录态 + 今日用量 + 两个闸门开关。纯读文件，几十毫秒，UI 线程直接干
    void FillBiliPage(bool loud)
    {
        try
        {
            var sb = new StringBuilder();
            string cfg = SafeRead(CfgFile);

            // ① 登录态（data\bili_cookie.json）
            string cookieTxt = SafeRead(BiliCookieFile);
            if (cookieTxt.Trim().Length == 0)
            {
                sb.AppendLine("登录态：**未登录**（没有 data\\bili_cookie.json）→ 点「📱 扫码登录」");
            }
            else
            {
                string uname = ObjRaw(cookieTxt, "uname");
                string uid = ObjRaw(cookieTxt, "uid");
                string saved = ObjRaw(cookieTxt, "saved_at");
                bool hasSess = ObjRaw(cookieTxt, "SESSDATA").Length > 0;
                sb.Append("登录态：");
                sb.Append(hasSess ? "已登录  " : "文件在，但没有 SESSDATA（等于没登录）  ");
                sb.Append("昵称=").Append(uname.Length == 0 ? "(空)" : uname);
                sb.Append("  UID=").Append(uid.Length == 0 ? "(空)" : uid);
                sb.Append("  保存于=").Append(FmtWhen(saved));
                sb.AppendLine();
            }

            // ② 今日用量（上限从 config 读，绝不写死）
            long capReply = CfgLong(cfg, new string[] { "bilibili", "write", "daily", "reply" }, 6);
            long capLike = CfgLong(cfg, new string[] { "bilibili", "write", "daily", "like" }, 20);
            long capFav = CfgLong(cfg, new string[] { "bilibili", "write", "daily", "fav" }, 10);
            string stTxt = SafeRead(BiliStateFile);
            string stDate = "";
            long r = 0, l = 0, f = 0, lastAt = 0;
            bool hasState = stTxt.Trim().Length > 0;
            if (hasState)
            {
                stDate = ObjRaw(stTxt, "date");
                r = ToLong(ObjRaw(stTxt, "reply"));
                l = ToLong(ObjRaw(stTxt, "like"));
                f = ToLong(ObjRaw(stTxt, "fav"));
                lastAt = ToLong(ObjRaw(stTxt, "lastAt"));
            }
            string today = DateTime.Now.ToString("yyyy-MM-dd");
            bool stale = stDate.Length > 0 && stDate != today;
            if (stale) { r = 0; l = 0; f = 0; }     // 换天了 → 计数按 0 算（跟 src\bilibili_write.js 的口径一致）
            sb.Append("今天：回评论 ").Append(r).Append("/").Append(capReply)
              .Append("、点赞 ").Append(l).Append("/").Append(capLike)
              .Append("、收藏 ").Append(f).Append("/").Append(capFav);
            if (!hasState) sb.Append("（还没动过手：data\\bili_write_state.json 不存在）");
            else if (stale) sb.Append("（state 文件记的是 ").Append(stDate).Append("，已换天 → 按 0 算）");
            else if (lastAt > 0) sb.Append("，上次动手 ").Append(FmtAgo(lastAt));
            sb.AppendLine();

            // ③ 两个闸门开关的真值
            bool en = CfgBool(cfg, new string[] { "bilibili", "write", "enabled" }, false);
            bool dry = CfgBool(cfg, new string[] { "bilibili", "write", "dry_run" }, true);
            long gap = CfgLong(cfg, new string[] { "bilibili", "write", "min_gap_s" }, 90);
            sb.Append("闸门：允许她动手=").Append(en ? "开" : "关")
              .Append("  只演练不真发=").Append(dry ? "是" : "否")
              .Append("  两次动手间隔≥").Append(gap).Append(" 秒");

            lblBiliStat.Text = sb.ToString();

            // 回填复选框（这个回填**绝对不能**触发写盘，否则一开控制台就等于替爸爸按了两次开关）
            cfgToggleFill = true;
            try
            {
                chkBiliWrite.Checked = en;
                chkBiliDry.Checked = dry;
                biliWriteShown = en;
                biliDryShown = dry;
            }
            finally { cfgToggleFill = false; }

            if (loud) BiliSay("已刷新：登录态 / 今日用量 / 闸门开关 都是刚从文件里读的。");
        }
        catch (Exception e)
        {
            try { lblBiliStat.Text = "读取 B 站状态失败：" + e.Message; } catch { }
        }
    }

    /// 勾选变化 → 立刻写回 config.json（**只改真正变了的那一个键**）
    void OnBiliToggleChanged()
    {
        if (cfgToggleFill) return;                  // 程序回填中：不写盘
        try
        {
            string err = "";
            bool changed = false;
            if (chkBiliWrite.Checked != biliWriteShown)
            {
                if (WriteCfgScalar(new string[] { "bilibili", "write", "enabled" }, chkBiliWrite.Checked ? "true" : "false", out err))
                {
                    biliWriteShown = chkBiliWrite.Checked; changed = true;
                    BiliSay("已写回 config.json：bilibili.write.enabled = " + (chkBiliWrite.Checked ? "true（她可以动手了）" : "false（她一条真请求都不发）"));
                    LogLine("[控制台] B站闸门 bilibili.write.enabled → " + (chkBiliWrite.Checked ? "true" : "false"));
                }
                else BiliSay("写回 bilibili.write.enabled 失败：" + err);
            }
            if (chkBiliDry.Checked != biliDryShown)
            {
                if (WriteCfgScalar(new string[] { "bilibili", "write", "dry_run" }, chkBiliDry.Checked ? "true" : "false", out err))
                {
                    biliDryShown = chkBiliDry.Checked; changed = true;
                    BiliSay("已写回 config.json：bilibili.write.dry_run = " + (chkBiliDry.Checked ? "true（只演练）" : "false（会真发）"));
                    LogLine("[控制台] B站闸门 bilibili.write.dry_run → " + (chkBiliDry.Checked ? "true" : "false"));
                }
                else BiliSay("写回 bilibili.write.dry_run 失败：" + err);
            }
            if (changed)
            {
                VerifyCfgWithNode("B站闸门开关");
                FillBiliPage(false);
            }
        }
        catch (Exception e) { try { BiliSay("写回 config.json 异常：" + e.Message); } catch { } }
    }

    /// 「📱 扫码登录」：把现成的 tools\bili_login_scan.mjs 拉起来（工作目录=项目根，隐藏窗口，stdout 落到 data\tmp\bili_login.log）
    void StartBiliScanLogin()
    {
        try
        {
            Process p = StartNodeToLog("tools\\bili_login_scan.mjs", BiliLoginLogFile);
            BiliSay("已启动 node tools\\bili_login_scan.mjs（PID=" + (p == null ? "?" : p.Id.ToString()) + "）\r\n"
                + "  · 它会用独立临时配置目录开一个 B 站登录窗（不碰你平时的 Edge）\r\n"
                + "  · 手机 B 站 App 扫码后会自动把 cookie 存进 data\\bili_cookie.json\r\n"
                + "  · 全过程输出：data\\tmp\\bili_login.log；扫完点上面「🔄 刷新」就能看到登录态");
            LogLine("[控制台] B站扫码登录已启动（node tools\\bili_login_scan.mjs → 日志 data\\tmp\\bili_login.log）");
        }
        catch (Exception e)
        {
            BiliSay("启动扫码登录失败：" + e.Message);
            LogLine("[控制台] B站扫码登录启动失败：" + e.Message);
        }
    }

    /// 「👀 看谁 @ 了我」：跑一次现成的 biliAtFeed(limit:10)，结果显示在本页只读框里
    void FetchBiliAtFeed()
    {
        if (System.Threading.Interlocked.Exchange(ref biliBusy, 1) == 1)
        {
            BiliSay("上一个 B 站动作还没跑完（最多 25 秒），等它回来再点。");
            return;
        }
        BiliSay("正在跑 biliAtFeed({limit:10}) …");
        Bg(delegate(object st)
        {
            int code;
            string outp = RunNodeToLog(
                "-e \"import('./src/bilibili_write.js').then(async m=>{const r=await m.biliAtFeed({limit:10});console.log(m.describeAtFeed(r))})\"",
                BiliNodeLogFile, 25000, out code);
            bool posted = Ui(delegate
            {
                try { BiliSay("看谁 @ 了我（exit=" + code + "）：\r\n" + (string.IsNullOrEmpty(outp) ? "(没有任何输出)" : outp.Trim())); }
                finally { System.Threading.Interlocked.Exchange(ref biliBusy, 0); }
            });
            // 结果送不回 UI（窗口关了/句柄没建）也要把闸放开，不然这个按钮就"永远在忙"了
            if (!posted) System.Threading.Interlocked.Exchange(ref biliBusy, 0);
        });
    }

    /// 「🔑 测试登录」：跑一次现成的 biliMe()，把昵称 / UID / 等级显示出来
    void TestBiliLogin()
    {
        if (System.Threading.Interlocked.Exchange(ref biliBusy, 1) == 1)
        {
            BiliSay("上一个 B 站动作还没跑完（最多 25 秒），等它回来再点。");
            return;
        }
        BiliSay("正在跑 biliMe()（拿 nav 接口验 cookie 有没有过期）…");
        Bg(delegate(object st)
        {
            int code;
            string outp = RunNodeToLog(
                "-e \"import('./src/bilibili_write.js').then(async m=>{const r=await m.biliMe();console.log(JSON.stringify(r))})\"",
                BiliNodeLogFile, 20000, out code);
            string show = (outp == null ? "" : outp.Trim());
            // node 那边只打印一行 JSON；把最后一行里以 { 开头的挑出来解析，显示成人看得懂的三行
            string jsonLine = "";
            if (show.Length > 0)
            {
                string[] lines = show.Replace("\r\n", "\n").Split('\n');
                for (int i = lines.Length - 1; i >= 0; i--)
                {
                    string s = lines[i].Trim();
                    if (s.StartsWith("{")) { jsonLine = s; break; }
                }
            }
            string pretty = "";
            if (jsonLine.Length > 0)
            {
                bool ok = ObjRaw(jsonLine, "ok") == "true";
                if (ok)
                {
                    pretty = "登录有效 ✔\r\n  昵称：" + ObjRaw(jsonLine, "uname")
                        + "\r\n  UID：" + ObjRaw(jsonLine, "uid")
                        + "\r\n  等级：Lv" + ObjRaw(jsonLine, "level")
                        + "\r\n  大会员：" + (ObjRaw(jsonLine, "vip") == "true" ? "是" : "否");
                }
                else
                {
                    pretty = "登录无效 ✘\r\n  原因：" + ObjRaw(jsonLine, "error")
                        + "\r\n  （cookie 过期就重新点「📱 扫码登录」）";
                }
            }
            bool posted = Ui(delegate
            {
                try
                {
                    BiliSay("测试登录（exit=" + code + "）：\r\n" + (pretty.Length > 0 ? pretty : (string.IsNullOrEmpty(show) ? "(没有任何输出)" : show)));
                }
                finally { System.Threading.Interlocked.Exchange(ref biliBusy, 0); }
            });
            if (!posted) System.Threading.Interlocked.Exchange(ref biliBusy, 0);
        });
    }

    // =====================================================================================
    // 页签「皮套」
    // =====================================================================================
    void BuildPet()
    {
        tabPet = new TabPage("皮套"); tabs.TabPages.Add(tabPet);

        lblPetStat = new Label();
        lblPetStat.SetBounds(10, 8, 870, 84);
        lblPetStat.BorderStyle = BorderStyle.FixedSingle;
        lblPetStat.Text = "正在查 http://127.0.0.1:8123 …";
        tabPet.Controls.Add(lblPetStat);

        // 第一排动作 + 自动刷新开关
        AddBtn(tabPet, "🔄 刷新", 10, 100, 110, 34, delegate { RefreshPetPage(true); });
        AddBtn(tabPet, "▶ 应用表情", 130, 100, 140, 34, delegate { PetApplyExpr(); });
        AddBtn(tabPet, "↩ 复原", 280, 100, 100, 34, delegate { PetReset(); });
        AddBtn(tabPet, "🪟 重开悬浮壳", 390, 100, 170, 34, delegate { PetRestartShell(); });
        chkPetAuto = new Skin.RoundCheck();
        chkPetAuto.Text = "每 3 秒自动刷新（只在本页可见时）";
        chkPetAuto.Checked = true;                 // 默认开：这一页就是用来盯状态的；不可见时一次请求都不发（见 PetTimerTick）
        chkPetAuto.SetBounds(575, 105, 320, 24);
        tabPet.Controls.Add(chkPetAuto);

        // 表情下拉框（内容来自 /api/info 的 expressions 数组，中文名）
        var lExpr = new Label();
        lExpr.Text = "表情（来自 /api/info 的 expressions 数组，中文名）：";
        lExpr.SetBounds(10, 144, 460, 20);
        tabPet.Controls.Add(lExpr);
        cmbPetExpr = new ComboBox();
        cmbPetExpr.SetBounds(10, 166, 280, 26);
        cmbPetExpr.DropDownStyle = ComboBoxStyle.DropDownList;
        tabPet.Controls.Add(cmbPetExpr);

        // 大小三档（写 config.pet.scale，并顺手发一次 fit）
        var lSize = new Label();
        lSize.Text = "大小：";
        lSize.SetBounds(10, 200, 50, 20);
        tabPet.Controls.Add(lSize);
        AddBtn(tabPet, "小", 60, 196, 70, 32, delegate { PetSize(0.35, "小"); });
        AddBtn(tabPet, "中", 140, 196, 70, 32, delegate { PetSize(0.46, "中"); });
        AddBtn(tabPet, "大", 220, 196, 70, 32, delegate { PetSize(0.60, "大"); });

        // 「皮套随情绪」总开关（config.pet.enabled，只改这一个键）
        chkPetOn = new Skin.RoundCheck();
        chkPetOn.Text = "皮套随情绪";
        chkPetOn.SetBounds(320, 200, 130, 24);
        tabPet.Controls.Add(chkPetOn);
        chkPetOn.CheckedChanged += delegate { OnPetToggleChanged(); };

        // 提示分两行写（一行放不下会被截断 —— 皮肤会把字号放大，870px 塞不进这么长一句）
        lblPetHint = new Label();
        lblPetHint.AutoSize = false;
        lblPetHint.Text = "「大小」写进 config.pet.scale（小=0.35 / 中=0.46 / 大=0.6），写完顺手发一次 {\"type\":\"fit\"}。\r\n"
            + "所有请求 2 秒超时：皮套没开只会在这里报一句，不会卡住控制台。";
        lblPetHint.SetBounds(10, 232, 870, 40);
        tabPet.Controls.Add(lblPetHint);

        var lb = new Label();
        lb.Text = "输出（只读：每次点的结果写在这里）";
        lb.SetBounds(10, 274, 870, 20);
        tabPet.Controls.Add(lb);

        tbPetOut = new TextBox();
        tbPetOut.SetBounds(10, 296, 870, 226);
        SetupMono(tbPetOut, false);
        tabPet.Controls.Add(tbPetOut);
        // 注意：这里**不**在构造期就发 HTTP —— 那时窗口句柄还没建，结果送不回 UI。
        // 首次刷新交给 Shown（见 InitBiliPetTimers）和切页事件。
    }

    /// 皮套页的定时器与页签切换挂钩（3 秒自动刷新，**只在本页可见时**才发请求）
    void InitBiliPetTimers()
    {
        petTimer = new System.Windows.Forms.Timer();
        petTimer.Interval = 3000;
        petTimer.Tick += delegate { PetTimerTick(); };
        petTimer.Start();

        // 窗口真正显示出来后再刷第一遍（构造期句柄还没建，那时发请求是白跑）
        this.Shown += delegate { try { RefreshPetPage(false); FillBiliPage(false); } catch { } };

        // 切到本页就立刻刷一次（切走不刷；隐藏/收成球也不刷）
        tabs.SelectedIndexChanged += delegate
        {
            try
            {
                if (tabs.SelectedTab == tabPet) RefreshPetPage(false);
                else if (tabs.SelectedTab == tabBili) FillBiliPage(false);
            }
            catch { }
        };
    }

    /// 3 秒一次的自动刷新：不是一个"定时狂刷"，三道闸门保证它只在人看着这一页的时候跑
    void PetTimerTick()
    {
        try
        {
            if (petTimer == null || chkPetAuto == null || !chkPetAuto.Checked) return;
            if (tabPet == null || tabs.SelectedTab != tabPet) return;   // ① 当前不在「皮套」页 → 一次请求都不发
            if (!Visible || WindowState == FormWindowState.Minimized) return;  // ② 收成悬浮球 / 最小化 → 停
            if (!tabPet.Visible) return;                                // ③ 页签本身不可见（被盖住）→ 停
            RefreshPetPage(false);
        }
        catch { }
    }

    /// 刷皮套页：文件部分（pet_state.json + config.pet.*）在 UI 线程读，
    /// 网络部分（/api/status、/api/info）丢到后台线程 —— 皮套没开时那 2 秒超时绝对不能冻住界面。
    void RefreshPetPage(bool loud)
    {
        // ---- ① 本地文件：现在挂着什么 + 配置里的开关/大小（纯读，很便宜）----
        string petState = SafeRead(PetStateFile);
        string curKey = "", curExpr = "", lastOk = "";
        long lastAt = 0;
        if (petState.Trim().Length > 0)
        {
            curKey = ObjRaw(petState, "lastKey");
            curExpr = ObjRaw(petState, "lastExpr");
            lastAt = ToLong(ObjRaw(petState, "lastAt"));
            lastOk = ObjRaw(petState, "lastOk");
        }
        string cfg = SafeRead(CfgFile);
        bool petOn = CfgBool(cfg, new string[] { "pet", "enabled" }, false);
        double scale = CfgDouble(cfg, new string[] { "pet", "scale" }, 0.46);
        string scaleName = Math.Abs(scale - 0.35) < 0.001 ? "小" : (Math.Abs(scale - 0.60) < 0.001 || Math.Abs(scale - 0.6) < 0.001 ? "大" : (Math.Abs(scale - 0.46) < 0.001 ? "中" : "自定义"));

        cfgToggleFill = true;
        try { chkPetOn.Checked = petOn; }
        finally { cfgToggleFill = false; }

        // ---- ② 网络：/api/status 与 /api/info（后台线程 + 2 秒超时）----
        if (System.Threading.Interlocked.Exchange(ref petBusy, 1) == 1) return;   // 上一轮没回来，别叠着发
        if (loud) PetSay("正在查 " + PetBase + "/api/status …");
        Bg(delegate(object st)
        {
            string statusTxt = "", infoTxt = "", errTxt = "";
            try { statusTxt = HttpGet(PetBase + "/api/status", HttpTimeoutMs); }
            catch (Exception e) { errTxt = e.Message; }
            if (errTxt.Length == 0)
            {
                try { infoTxt = HttpGet(PetBase + "/api/info", HttpTimeoutMs); }
                catch (Exception e2) { errTxt = "info 接口：" + e2.Message; }
            }
            // 抓到的字符串先在这里算好，UI 线程只负责贴到控件上
            string line;
            if (errTxt.Length == 0 && statusTxt.Trim().Length > 0)
            {
                long queued = ObjLong(statusTxt, "queued");
                long up = ObjLong(statusTxt, "uptimeSec");
                long ctrlAt = ObjLong(statusTxt, "lastCtrlAt");
                line = "皮套服务：在线  ·  queued=" + queued + "  ·  已运行 " + FmtDur(up)
                    + (ctrlAt > 0 ? "  ·  上次下发 " + FmtAgo(ctrlAt) : "");
            }
            else
            {
                line = "皮套服务：离线（" + PetBase + " 连不上：" + (errTxt.Length == 0 ? "空响应" : errTxt) + "）"
                    + "→ 点「🪟 重开悬浮壳」";
            }
            string nowHang = (curExpr.Length == 0 && curKey.Length == 0)
                ? "现在挂着：（data\\pet_state.json 里还没有记录，说明她还没同步过表情）"
                : "现在挂着：" + (curExpr.Length == 0 ? "(空表情)" : curExpr)
                    + "（lastKey=" + (curKey.Length == 0 ? "-" : curKey)
                    + "，" + (lastOk == "true" ? "成功" : (lastOk == "false" ? "失败" : "未知"))
                    + "，" + FmtAgo(lastAt) + "）";
            bool posted = Ui(delegate
            {
                try
                {
                    petStatusLine = line;
                    ApplyPetInfo(infoTxt);
                    lblPetStat.Text = line + "\r\n" + nowHang + "\r\n"
                        + "配置：皮套随情绪=" + (petOn ? "开" : "关") + "  ·  大小=" + scale + "（" + scaleName + "）"
                        + "  ·  表情数=" + (cmbPetExpr == null ? 0 : cmbPetExpr.Items.Count)
                        + "  ·  上次刷新 " + DateTime.Now.ToString("HH:mm:ss");
                    if (loud) PetSay(line + "\r\n" + petInfoNote);
                }
                catch (Exception e3) { PetSay("刷新皮套页出错：" + e3.Message); }
                finally { System.Threading.Interlocked.Exchange(ref petBusy, 0); }
            });
            // 送不回 UI（窗口还没显示出来）→ 立刻把闸放开，等下一次刷新（切页/定时器/Shown）再来
            if (!posted) System.Threading.Interlocked.Exchange(ref petBusy, 0);
        });
    }

    /// /api/info 里的 expressions 数组 → 下拉框（列表没变就不重建，免得每 3 秒抢一次用户选中）
    void ApplyPetInfo(string infoTxt)
    {
        if (cmbPetExpr == null) return;
        if (string.IsNullOrEmpty(infoTxt) || infoTxt.Trim().Length == 0)
        {
            petInfoNote = "（/api/info 没返回内容，下拉框保持原样）";
            return;
        }
        var items = JsonArrayItems(infoTxt, "expressions");     // 现成的 JSON 小工具，元素是 "\"开心兴奋\""
        var names = new List<string>();
        for (int i = 0; i < items.Count; i++)
        {
            string s = ItemStr(items[i]);
            if (!string.IsNullOrEmpty(s) && !names.Contains(s)) names.Add(s);
        }
        string sig = string.Join("|", names.ToArray());
        petInfoNote = "表情下拉已更新：" + names.Count + " 个（来自 /api/info）";
        if (sig == petExprSig) return;                          // 一模一样 → 不碰控件
        petExprSig = sig;
        try
        {
            string keep = cmbPetExpr.SelectedItem == null ? "" : cmbPetExpr.SelectedItem.ToString();
            cmbPetExpr.BeginUpdate();
            try
            {
                cmbPetExpr.Items.Clear();
                for (int i = 0; i < names.Count; i++) cmbPetExpr.Items.Add(names[i]);
                if (keep.Length > 0 && cmbPetExpr.Items.Contains(keep)) cmbPetExpr.SelectedItem = keep;
                else if (cmbPetExpr.Items.Count > 0) cmbPetExpr.SelectedIndex = 0;
            }
            finally { cmbPetExpr.EndUpdate(); }
        }
        catch { }
    }

    /// 「▶ 应用表情」= POST {"type":"expr","name":"<选中>"}
    void PetApplyExpr()
    {
        string name = (cmbPetExpr == null || cmbPetExpr.SelectedItem == null) ? "" : cmbPetExpr.SelectedItem.ToString();
        if (name.Length == 0)
        {
            PetSay("下拉框是空的：先确认皮套开着（8123 有响应），再点「🔄 刷新」把表情列表拉回来。");
            return;
        }
        string body = "{\"type\":\"expr\",\"name\":\"" + JsonEscape(name) + "\"}";
        PetPost(body, "应用表情「" + name + "」");
    }

    /// 「↩ 复原」= POST [{"type":"reset"}]
    void PetReset()
    {
        PetPost("[{\"type\":\"reset\"}]", "复原（reset）");
    }

    /// 三档大小：写 config.pet.scale，然后顺手 POST 一个 {"type":"fit"}
    void PetSize(double scale, string name)
    {
        string err;
        string lit = scale.ToString("0.00", System.Globalization.CultureInfo.InvariantCulture);
        if (WriteCfgScalar(new string[] { "pet", "scale" }, lit, out err))
        {
            PetSay("已写回 config.json：pet.scale = " + lit + "（" + name + "）");
            LogLine("[控制台] 皮套大小 config.pet.scale → " + lit + "（" + name + "）");
            VerifyCfgWithNode("皮套大小");
        }
        else
        {
            PetSay("写回 pet.scale 失败：" + err);
        }
        PetPost("{\"type\":\"fit\"}", "重新贴合尺寸（fit）");
    }

    /// 「皮套随情绪」开关 → config.pet.enabled（只改这一个键）
    void OnPetToggleChanged()
    {
        if (cfgToggleFill) return;
        string err;
        if (WriteCfgScalar(new string[] { "pet", "enabled" }, chkPetOn.Checked ? "true" : "false", out err))
        {
            PetSay("已写回 config.json：pet.enabled = " + (chkPetOn.Checked ? "true（随情绪）" : "false（皮套不动了）"));
            LogLine("[控制台] 皮套随情绪 config.pet.enabled → " + (chkPetOn.Checked ? "true" : "false"));
            VerifyCfgWithNode("皮套随情绪");
            RefreshPetPage(false);
        }
        else
        {
            PetSay("写回 pet.enabled 失败：" + err);
        }
    }

    /// 往 8123 的 /api/ctrl 丢一条命令（后台线程 + 2 秒超时，皮套没开只在这里报一句）
    void PetPost(string body, string what)
    {
        PetSay("发送 " + what + "：" + body);
        Bg(delegate(object st)
        {
            string okTxt, errTxt = "";
            try { okTxt = HttpPostJson(PetBase + "/api/ctrl", body, HttpTimeoutMs); }
            catch (Exception e)
            {
                okTxt = "";
                errTxt = e.Message;
            }
            Ui(delegate
            {
                if (errTxt.Length > 0) PetSay(what + " 失败：" + errTxt + "（皮套没开？→ 点「🪟 重开悬浮壳」）");
                else PetSay(what + " 已下发，皮套回：" + (okTxt == null ? "" : okTxt.Trim()));
            });
        });
    }

    /// 「🪟 重开悬浮壳」：已经在跑就只提示，绝不启第二个；只起壳，不碰 8123 的 serve.mjs
    void PetRestartShell()
    {
        try
        {
            string procName = Path.GetFileNameWithoutExtension(PetShellExe);      // 鲸鱼娘悬浮壳
            Process[] running = null;
            try { running = Process.GetProcessesByName(procName); } catch { }
            if (running != null && running.Length > 0)
            {
                var ids = new StringBuilder();
                for (int i = 0; i < running.Length; i++)
                {
                    if (i > 0) ids.Append(", ");
                    try { ids.Append(running[i].Id); } catch { }
                }
                PetSay("已经在跑了（" + procName + " PID=" + ids + "），不再起第二个。");
                return;
            }
            if (!File.Exists(PetShellExe))
            {
                PetSay("找不到悬浮壳：" + PetShellExe);
                return;
            }
            var psi = new ProcessStartInfo(PetShellExe);
            psi.WorkingDirectory = Path.GetDirectoryName(PetShellExe);
            psi.UseShellExecute = true;
            Process p = Process.Start(psi);
            PetSay("已启动悬浮壳：" + PetShellExe + "（PID=" + (p == null ? "?" : p.Id.ToString()) + "）\r\n"
                + "  · 只起壳，没有动 http://127.0.0.1:8123 那个 serve.mjs");
            LogLine("[控制台] 已启动皮套悬浮壳：" + PetShellExe);
        }
        catch (Exception e)
        {
            PetSay("启动悬浮壳失败：" + e.Message);
            LogLine("[控制台] 启动皮套悬浮壳失败：" + e.Message);
        }
    }

    // ---------- 页签 8：openCodex ----------
    void BuildOcx()
    {
        tabOcx = new TabPage("openCodex"); tabs.TabPages.Add(tabOcx);

        lblOcxStat.SetBounds(10, 8, 870, 66); lblOcxStat.BorderStyle = BorderStyle.FixedSingle; tabOcx.Controls.Add(lblOcxStat);

        AddBtn(tabOcx, "▶ 启动代理", 10, 80, 120, 32, (s, e) => OcxCmd("start"));
        AddBtn(tabOcx, "⏹ 停止代理", 140, 80, 120, 32, (s, e) => OcxCmd("stop"));
        AddBtn(tabOcx, "🔄 刷新", 270, 80, 100, 32, (s, e) => { CollectOcx(true); RefreshOcx(true); });
        AddBtn(tabOcx, "🌐 打开网页面板", 380, 80, 170, 32, (s, e) => OpenOcxPanel());
        AddBtn(tabOcx, "打开 ocx 配置目录", 560, 80, 180, 32, (s, e) => OpenFolder(Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.UserProfile), ".opencodex")));

        // 中间：内嵌 openCodex 自己的网页面板
        wbOcx.SetBounds(10, 118, 870, 292);
        wbOcx.ScriptErrorsSuppressed = true;
        wbOcx.AllowWebBrowserDrop = false;
        tabOcx.Controls.Add(wbOcx);

        // 代理没跑时盖在上面的提示（不留空白）
        pnlOcxHint.SetBounds(10, 118, 870, 292); pnlOcxHint.BorderStyle = BorderStyle.FixedSingle;
        lblOcxHint.SetBounds(18, 18, 830, 130);
        lblOcxHint.Text = "openCodex 代理没有在运行，内嵌网页面板暂时无法显示。";
        pnlOcxHint.Controls.Add(lblOcxHint);
        // 🧹 2026-10-14：这三个跟上面工具栏那排**完全重复**（同一批动作），删掉 —— 提示文字留着，
        //   要动就在上面那排点（启动代理 / 刷新 / 打开网页面板）。
        tabOcx.Controls.Add(pnlOcxHint);

        // 初始：先显示提示（没跑），代理跑起来后 RefreshOcx 再切成内嵌面板
        wbOcx.Visible = false; pnlOcxHint.Visible = true; ocxShowBrowser = false;

        var lg = new Label();
        lg.Text = "ocx logs（最近调用日志，最近 30 行）";
        lg.SetBounds(10, 416, 500, 20); tabOcx.Controls.Add(lg);
        tbOcxLogs.SetBounds(10, 438, 870, 110);
        tbOcxLogs.Multiline = true; tbOcxLogs.ReadOnly = true; tbOcxLogs.WordWrap = false;
        tbOcxLogs.ScrollBars = ScrollBars.Both; tbOcxLogs.Font = new Font("Consolas", 9f);
        tabOcx.Controls.Add(tbOcxLogs);

        RefreshOcx(true);
    }

    // ---------- 页签 9：自我迭代 ----------
    void BuildSelfUpgrade()
    {
        tabSu = new TabPage("自我迭代"); tabs.TabPages.Add(tabSu);

        var l1 = new Label(); l1.Text = "升级/调参历史（data\\persona\\improvements.md，最新在前）";
        l1.SetBounds(10, 8, 600, 20); tabSu.Controls.Add(l1);
        SetupGrid(dgvSuHist); dgvSuHist.SetBounds(10, 30, 870, 170);
        dgvSuHist.Columns.Add("time", "时间"); dgvSuHist.Columns.Add("type", "类型"); dgvSuHist.Columns.Add("digest", "摘要");
        dgvSuHist.Columns["time"].FillWeight = 22; dgvSuHist.Columns["type"].FillWeight = 14; dgvSuHist.Columns["digest"].FillWeight = 64;
        tabSu.Controls.Add(dgvSuHist);

        var l2 = new Label(); l2.Text = "升级前自动备份（data\\selfupgrade\\backup，最多 20 个）";
        l2.SetBounds(10, 206, 600, 20); tabSu.Controls.Add(l2);
        SetupGrid(dgvSuBak); dgvSuBak.SetBounds(10, 228, 620, 142);
        dgvSuBak.Columns.Add("name", "名称"); dgvSuBak.Columns.Add("btime", "时间"); dgvSuBak.Columns.Add("size", "大小");
        dgvSuBak.Columns["name"].FillWeight = 34; dgvSuBak.Columns["btime"].FillWeight = 42; dgvSuBak.Columns["size"].FillWeight = 24;
        tabSu.Controls.Add(dgvSuBak);

        AddBtn(tabSu, "↩ 回滚到这个备份", 640, 228, 200, 34, (s, e) => RollbackBackup());
        AddBtn(tabSu, "📂 打开备份文件夹", 640, 268, 200, 32, (s, e) => OpenFolder(Path.Combine(Data, "selfupgrade\\backup")));
        AddBtn(tabSu, "🔄 重新采集", 640, 306, 200, 32, (s, e) => { CollectSu(true); RefreshSu(); });
        AddBtn(tabSu, "📄 打开升级历史", 640, 344, 200, 30, (s, e) => Process.Start("notepad.exe", Path.Combine(Data, "persona\\improvements.md")));

        tbSuTask.SetBounds(10, 380, 560, 28); tabSu.Controls.Add(tbSuTask);
        AddBtn(tabSu, "🤖 让它给自己加功能", 580, 378, 200, 32, (s, e) => SendUpgradeTask());
        // 🧹 2026-10-14：「看当前参数」在这里删了 —— 跟「参数」页那个重复（留那一页的，那边还挨着参数输入框）
        AddBtn(tabSu, "🔄 立即重启霄", 220, 420, 160, 34, (s, e) =>
        {
            if (MessageBox.Show("确定让霄立刻重启吗？", "确认", MessageBoxButtons.YesNo, MessageBoxIcon.Question) != DialogResult.Yes) return;
            // 🩸 2026-10-17：发「重启」这两个字 —— 新旧两版后端都认（新版还额外认「重启霄」「重启剑灵」）。
            //   控制台和后端是两个进程，谁先更新都可能，指令用最短的那个才不会出现"按了没反应"。
            Send("重启");
            MessageBox.Show("已发送：重启");
        });

        lblSuStat.SetBounds(10, 464, 870, 84); lblSuStat.BorderStyle = BorderStyle.FixedSingle; tabSu.Controls.Add(lblSuStat);

        RefreshSu();
    }

    void SetupGrid(DataGridView g)
    {
        g.ReadOnly = true; g.AllowUserToAddRows = false; g.AllowUserToDeleteRows = false;
        g.AllowUserToResizeRows = false; g.RowHeadersVisible = false;
        g.SelectionMode = DataGridViewSelectionMode.FullRowSelect;
        g.MultiSelect = false; g.AutoSizeColumnsMode = DataGridViewAutoSizeColumnsMode.Fill;
        // 先给一套深色默认值，避免首帧白底刺眼（之后由 skin.cs 按主题接管）
        g.BackgroundColor = Color.FromArgb(34, 37, 46);
        g.GridColor = Color.FromArgb(52, 57, 70);
        g.EnableHeadersVisualStyles = false;
        g.ColumnHeadersDefaultCellStyle.BackColor = Color.FromArgb(52, 57, 70);
        g.ColumnHeadersDefaultCellStyle.ForeColor = Color.Gainsboro;
        g.DefaultCellStyle.BackColor = Color.FromArgb(34, 37, 46);
        g.DefaultCellStyle.ForeColor = Color.FromArgb(232, 236, 244);
        g.DefaultCellStyle.SelectionBackColor = Color.FromArgb(0, 190, 166);
        g.DefaultCellStyle.SelectionForeColor = Color.FromArgb(24, 26, 32);
    }

    // 注意：容器类型放宽到 Control（TabPage 也是 Control），老调用点行为完全不变
    // 🎨 2026-10-14：返回的是**圆角幽灵按钮**（skin.cs 的 Skin.RoundButton）——
    //   平时几乎不显形，鼠标悬停才浮出圆角底/描边（爸爸："像 dsh 的按键，鼠标停留才显示，而且有圆角"）。
    //   ⚠ 全站统一成这一种：**没有**实底主按钮了（爸爸 13:4x："所有都照着第一页下半排整改"）。
    Button AddBtn(Control t, string text, int x, int y, int w, int h, EventHandler h2)
    {
        var b = new Skin.RoundButton(); b.Text = text; b.SetBounds(x, y, w, h); b.Font = Font; b.Click += h2; t.Controls.Add(b);
        return b;
    }
    void AddNum(TabPage t, string label, ref NumericUpDown num, int x)
    {
        var l = new Label(); l.Text = label; l.SetBounds(x, 10, 130, 20); t.Controls.Add(l);
        num = new NumericUpDown(); num.SetBounds(x, 32, 110, 26); num.Maximum = 100000; num.Minimum = 0; t.Controls.Add(num);
    }

    /// <summary>「设置」页的一行开关（复选框）。返回复选框数组，调用方自己挂 CheckedChanged。</summary>
    CheckBox[] AddToggleRow(TabPage t, int x, int y, string[] labels, CheckBox[] boxes)
    {
        // 🩸 2026-10-16 加固：labels 为空、boxes 为 null / 比 labels 短都不许抛
        //   （抛出点原来在 boxes[i]=cb，NullReference 会被外面 try 吞掉 → 复选框静默少一个）
        if (labels == null) labels = new string[0];
        if (boxes == null || boxes.Length < labels.Length)
        {
            var grown = new CheckBox[labels.Length];
            if (boxes != null) for (int i = 0; i < boxes.Length && i < grown.Length; i++) grown[i] = boxes[i];
            boxes = grown;
        }
        int xx = x;
        for (int i = 0; i < labels.Length; i++)
        {
            CheckBox cb = (boxes[i] != null) ? boxes[i] : new Skin.RoundCheck();
            cb.Text = labels[i];
            cb.AutoSize = true;
            cb.SetBounds(xx, y, 300, 24);
            t.Controls.Add(cb);
            boxes[i] = cb;
            xx += 310;
        }
        return boxes;
    }

    // ================= 业务动作 =================
    static string Sel(ComboBox c) { if (c.SelectedItem == null) return null; return c.SelectedItem.ToString().Split('|')[0]; }

    void Send(string cmd)
    {
        if (string.IsNullOrWhiteSpace(cmd)) return;
        string one = cmd.Replace("\r", " ").Replace("\n", " ").Trim();
        try
        {
            File.AppendAllText(CmdFile, one + "\n", new UTF8Encoding(false));
            // 立刻给个反馈：她 2 秒内会把「▶ 面板指令」+ 回执写进面板日志；
            // 要是她根本没在跑，就直说（指令会排队，等她上线执行）
            try
            {
                SampleAvatarState();
                if (!avRunning && !ProbablyRunningNow())
                {
                    LogLine("[控制台] 指令已排队（" + SpiritTag() + "没在跑）：" + one);
                    Warn("指令已排队：" + one + "（" + SpiritTag() + "现在没在跑，等她上线后会执行）");
                }
            }
            catch { }
        }
        catch (Exception e) { MessageBox.Show("写入指令失败：" + e.Message); }
    }
    void SetAvatar(bool on)
    {
        try { File.WriteAllText(ControlFile, on ? "{\"avatar_active\":true}" : "{\"avatar_active\":false}", new UTF8Encoding(false)); }
        catch (Exception e) { MessageBox.Show("切换失败：" + e.Message); return; }
        Send(on ? "接管" : "回归");
    }
    void StartNapcat()
    {
        // 2026-10-12：不再拉「Windows 原生 NapCat」（注入 QQ.exe 那条，和容器抢 3001/同号互踢），
        // 只拉容器线：data\tmp\wsl_napcat_start.bat → tools\napcat_container_up.ps1（内部用新版 wsl.exe）。
        // 不需要管理员、没有 UAC；容器里的号若掉登录，仍要扫码。
        string bat = Path.Combine(Root, "data\\tmp\\wsl_napcat_start.bat");
        if (!File.Exists(bat)) { MessageBox.Show("找不到 data\\tmp\\wsl_napcat_start.bat"); return; }
        try
        {
            var psi = new ProcessStartInfo("cmd.exe", "/c \"" + bat + "\"");
            psi.UseShellExecute = true;
            psi.WindowStyle = ProcessWindowStyle.Hidden;
            Process.Start(psi);
            MessageBox.Show("已请求拉起 NapCat 容器线路（WSL→dockerd→napcat 容器，后台执行）。\r\n若容器里的号掉登录，需要扫码（控制台开发者页旁边有二维码窗口脚本）。");
        }
        catch (Exception e) { MessageBox.Show("启动失败：" + e.Message); }
    }
    void RefreshStyle()
    {
        // 只刷她的说话风格档案（tools\refresh_style.ps1：解析导出 → 重建 style.md）。
        // 2026-10-01 起这个脚本里**不再有** Qwen 训练包 / 本地模型那两步（爸爸要求本地模型跟我无关）。
        // ⚠ 2026-10-16：界面上已经没有按钮调它了（爸爸："这个功能不用放在明面上"）。
        //    这个方法**故意保留**：它是"后端调用链"的一环，别顺手删掉 —— 保留后端、只摘 UI 入口。
        var psi = new ProcessStartInfo("powershell.exe", "-NoProfile -ExecutionPolicy Bypass -File \"" + Path.Combine(Root, "tools\\refresh_style.ps1") + "\"");
        psi.UseShellExecute = true;
        try { Process.Start(psi); } catch (Exception e) { MessageBox.Show("失败：" + e.Message); }
    }
    void OpenFolder(string p) { try { Process.Start("explorer.exe", p); } catch { } }

    // ================= 设置页：回填 / 下发（2026-10-01 重写，治"伪调参"） =================
    /// <summary>把 config.json 里的真值回填到控件。force=true 时连"正在输入的"那栏也覆盖（点「重新读取」用）。</summary>
    void FillSettings(bool force)
    {
        try
        {
            string cfg = SafeRead(CfgFile);
            if (string.IsNullOrEmpty(cfg)) return;
            SetNum(numCap, JsonNum(cfg, "hourly_msg_cap"), force);
            SetNum(numCool, JsonNum(cfg, "group_cooldown_seconds"), force);
            SetNum(numDMin, JsonNum(cfg, "reply_delay_min"), force);
            SetNum(numDMax, JsonNum(cfg, "reply_delay_max"), force);
            SetNum(numPause, JsonNum(cfg, "owner_active_pause_sec"), force);
            SetNum(numRecall, JsonNum(cfg, "recall_window_seconds"), force);
            // 🚫 「主导 AI」/「本地兜底模型」两个控件 2026-10-01 已从界面移除（本地模型只部署、不参与生成），
            //    这里也就不再回填它们；config.json 里残留的字段会被忽略。
            SetText(tbDsModel, JsonStrNth(cfg, "model", 1), force);
            // 🎨 界面主题：把 config.json 里 panel.theme 的当前值显示出来（下拉里没有就原样塞一个，别显示空白）
            try
            {
                string th = JsonStrNth(cfg, "theme", 1);
                if (!string.IsNullOrEmpty(th) && !cmbTheme.Focused)
                {
                    if (!cmbTheme.Items.Contains(th)) cmbTheme.Items.Add(th);
                    if (Convert.ToString(cmbTheme.SelectedItem) != th) cmbTheme.SelectedItem = th;
                }
            }
            catch { }
            SetText(tbMaster, JsonStr(cfg, "master_qq"), force);
            SetText(tbSecret, JsonStr(cfg, "owner_secret"), force);
            // 🐱✂ 两个开关：按 config.json 的真值回填（回填时别触发下发，见 suppressToggleSend）
            try
            {
                if (!chkNyan.Focused && !chkSplit.Focused && (chkFire == null || !chkFire.Focused))
                {
                    suppressToggleSend = true;
                    bool wantNyan = JsonBool(cfg, "nyan_mode");
                    // 断句：config.json 里没写 enabled 字段也算"开"（默认开）；写了 false 才是关
                    string splitToken = Token(cfg, "enabled");
                    bool wantSplit = (splitToken != "false");
                    // 🔥 火力全开：没写这个字段 = 关（默认 false，见 src/fire.js）
                    bool wantFire = JsonBool(cfg, "fire_mode");
                    if (chkNyan.Checked != wantNyan) chkNyan.Checked = wantNyan;
                    if (chkSplit.Checked != wantSplit) chkSplit.Checked = wantSplit;
                    // 🔥 控件可能是 null（万一 AddToggleRow 没建起来就绝不许直接点它 → NullReference）
                    if (chkFire != null && chkFire.Checked != wantFire) chkFire.Checked = wantFire;
                }
            }
            catch { }
            // 🛠🔁🔓 权限开关：按 config.json 的真值回填。字段没写 = 开
            //   （src/selfupgrade.js 的判定是 `=== false` 才算关），所以"没写"要显示成勾上。
            try
            {
                if (!chkCode.Focused && !chkRestart.Focused && !chkAdvanced.Focused)
                {
                    suppressToggleSend = true;
                    bool wantCode = (Token(cfg, "allow_code") != "false");
                    bool wantRestart = (Token(cfg, "allow_restart") != "false");
                    bool wantAdvanced = (Token(cfg, "allow_any_config") != "false");
                    if (chkCode.Checked != wantCode) chkCode.Checked = wantCode;
                    if (chkRestart.Checked != wantRestart) chkRestart.Checked = wantRestart;
                    if (chkAdvanced.Checked != wantAdvanced) chkAdvanced.Checked = wantAdvanced;
                }
            }
            catch { }
            suppressToggleSend = false;
            settingsLoaded = true;
        }
        catch { }
        if (btnApplySettings != null)
        {
            try { btnApplySettings.Enabled = settingsLoaded; } catch { }
        }
    }

    void SetNum(NumericUpDown n, long v, bool force)
    {
        if (n == null) return;
        if (!force && n.Focused) return;               // 你正在输入这栏 → 别动它
        decimal d = Clamp(v, n);
        if (n.Value != d) n.Value = d;
    }
    void SetText(TextBox tb, string v, bool force)
    {
        if (tb == null) return;
        if (!force && tb.Focused) return;
        string s = v ?? "";
        if (tb.Text != s) tb.Text = s;
    }

    /// <summary>
    /// 「应用设置」要下发的命令：**只算"和 config.json 当前值不一样"的项**。
    /// 这样就不会出现"你没碰的参数被面板上的旧数字覆盖回去"（旧版就是一次性全发，等于伪调参）。
    /// </summary>
    System.Collections.Generic.List<string> ComputeSettingsDiff()
    {
        var sent = new System.Collections.Generic.List<string>();
        string cfg = SafeRead(CfgFile);
        long cap = JsonNum(cfg, "hourly_msg_cap");
        long cool = JsonNum(cfg, "group_cooldown_seconds");
        long dmin = JsonNum(cfg, "reply_delay_min");
        long dmax = JsonNum(cfg, "reply_delay_max");
        long pause = JsonNum(cfg, "owner_active_pause_sec");
        long recall = JsonNum(cfg, "recall_window_seconds");
        if ((long)numCap.Value != cap) sent.Add("设置 上限 " + (long)numCap.Value);
        if ((long)numCool.Value != cool) sent.Add("设置 冷却 " + (long)numCool.Value);
        if ((long)numDMin.Value != dmin || (long)numDMax.Value != dmax) sent.Add("设置 延迟 " + (long)numDMin.Value + " " + (long)numDMax.Value);
        if ((long)numPause.Value != pause) sent.Add("设置 暂停 " + (long)numPause.Value);
        if ((long)numRecall.Value != recall) sent.Add("设置 撤回 " + (long)numRecall.Value);
        // 🎨 界面主题：下拉选的和 config.json 里 panel.theme 不一样才发（SelectedIndexChanged 已经会立刻发一次，
        //    这里再兜一次底：万一下拉是代码改的、没触发事件，点「应用设置」也不会漏）
        try
        {
            string wantTh = Convert.ToString(cmbTheme.SelectedItem);
            string curTh = JsonStrNth(cfg, "theme", 1);
            if (!string.IsNullOrEmpty(wantTh) && wantTh != curTh) sent.Add("设置 主题 " + wantTh);
        }
        catch { }
        string ds = JsonStrNth(cfg, "model", 1);
        string dsBox = tbDsModel.Text.Trim();
        if (dsBox != "" && dsBox != ds) sent.Add("设置 模型 " + dsBox);
        // 🐱✂ 两个开关：勾选状态和 config.json 不一样才发（勾一下本来就会立刻发一次，这里兜底）
        try
        {
            bool curNyan = JsonBool(cfg, "nyan_mode");
            if (chkNyan.Checked != curNyan) sent.Add("设置 猫娘模式 " + (chkNyan.Checked ? "开" : "关"));
            string splitToken = Token(cfg, "enabled");
            bool curSplit = (splitToken != "false");
            if (chkSplit.Checked != curSplit) sent.Add("设置 断句 " + (chkSplit.Checked ? "开" : "关"));
            // 🔥 火力全开：兜底（勾选本来就立刻发一次；这里保证"点应用设置"也不会漏）
            bool curFire = JsonBool(cfg, "fire_mode");
            if (chkFire != null && chkFire.Checked != curFire) sent.Add("设置 火力全开 " + (chkFire.Checked ? "开" : "关"));
            // 🛠🔁🔓 三个权限开关：同样兜底（勾选时已经立刻发过，这里防"点应用设置"漏项）
            bool curCode = (Token(cfg, "allow_code") != "false");
            bool curRestart = (Token(cfg, "allow_restart") != "false");
            bool curAdvanced = (Token(cfg, "allow_any_config") != "false");
            if (chkCode != null && chkCode.Checked != curCode) sent.Add("设置 改代码 " + (chkCode.Checked ? "开" : "关"));
            if (chkRestart != null && chkRestart.Checked != curRestart) sent.Add("设置 自重启 " + (chkRestart.Checked ? "开" : "关"));
            if (chkAdvanced != null && chkAdvanced.Checked != curAdvanced) sent.Add("设置 高级指令 " + (chkAdvanced.Checked ? "开" : "关"));
        }
        catch { }
        return sent;
    }

    /// <summary>自测用：不下发、只把"会下发哪几条"返回出来</summary>
    internal string ApplySettingsForTest() { return string.Join(" | ", ComputeSettingsDiff().ToArray()); }
    /// <summary>自测用：面板上现在显示的值（跟 config.json 对得上才算没"伪调参"）</summary>
    internal string SettingsBoxForTest()
    {
        return "上限=" + (long)numCap.Value + " 冷却=" + (long)numCool.Value + " 延迟=" + (long)numDMin.Value + "-" + (long)numDMax.Value
            + " 暂停=" + (long)numPause.Value + " 撤回=" + (long)numRecall.Value + " 模型=" + tbDsModel.Text.Trim()
            + " 猫娘模式=" + (chkNyan.Checked ? "开" : "关") + " 断句=" + (chkSplit.Checked ? "开" : "关")
            + " 火力全开=" + (chkFire != null && chkFire.Checked ? "开" : "关")
            + " 改代码=" + (chkCode != null && chkCode.Checked ? "开" : "关")
            + " 自重启=" + (chkRestart != null && chkRestart.Checked ? "开" : "关")
            + " 高级指令=" + (chkAdvanced != null && chkAdvanced.Checked ? "开" : "关");
    }
    /// 老的判据：只看 data\bot.pid 里的 PID 活不活（文件可能是残留，所以界面不再用它显示状态）
    static bool BotRunning()
    {
        try
        {
            if (!File.Exists(PidFile)) return false;
            int pid = int.Parse(File.ReadAllText(PidFile).Trim());
            Process.GetProcessById(pid); return true;
        }
        catch { return false; }
    }
    void ApplySettings()
    {
        // 🩸 2026-10-01：旧版这里无条件把 6 个数字全发一遍 —— 面板上的数字要是过期（或者刚启动还没回填 = 全 0），
        //   一点就等于"把参数改回旧值/清零"，看着就是伪调参。现在只下发**和 config.json 不一样**的项。
        if (!settingsLoaded)
        {
            MessageBox.Show("还没从 config.json 读到当前设置（控制台刚起来 1~2 秒内会读一次）。稍等一下再点，免得把参数写错。");
            return;
        }
        var sent = ComputeSettingsDiff();
        if (sent.Count == 0)
        {
            MessageBox.Show("没有改动：面板上的值已经和 config.json 里的一样了，什么都没下发。\n"
                + "（想确认她现在的参数，看「原始日志」里她回的「✔ 已设置 …（已生效）」。）");
            return;
        }
        foreach (var c in sent) Send(c);
        MessageBox.Show("已下发 " + sent.Count + " 条（只发你改过的）：\n" + string.Join("\n", sent.ToArray()) +
            "\n\n2 秒后在「对话」页能看到她逐条回执「✔ 已设置 X = N（已生效）」；"
            + "想核对最终值，点旁边「📋 看当前参数」。\n若对话页没动静，说明她没在运行（指令会排队，等她上线执行）。");
    }

    // ================= 刷新 =================
    void RefreshUI()
    {
        if (refreshing) return;          // 防止“选中变化→刷新→再选中”无限递归（会导致栈溢出崩溃）
        refreshing = true;
        try { RefreshUIInner(); } catch { /* 界面刷新异常不影响程序存活 */ }
        finally { refreshing = false; }
    }

    void RefreshUIInner()
    {
        SyncSidebarSkin();      // 主题变了才重绘侧边栏（选中色/底色/文字跟随皮肤）
        string st = "";
        try { if (File.Exists(StatusFile)) st = File.ReadAllText(StatusFile, Encoding.UTF8); } catch { }
        string lower = st.ToLowerInvariant();

        // 与顶部「霄控制」条同一套判据（status.json 新鲜 + uptimeSec 在涨 + PID 活着），
        // 避免显示“残留的假运行中”。
        // 霄的名字取自 config.json 的 spirit_name（现在是「霄」），界面上直接显示「霄」
        try { SpiritName = JsonStr(SafeRead(CfgFile), "spirit_name"); } catch { }
        SampleAvatarState();
        string nap = avRunning ? (avNapcat ? "已连接 ✔" : "未连接 ✘") : (TcpOpen("127.0.0.1", 3001) ? "已连接（霄没在跑）" : "未连接 ✘");
        string botTxt = avBusy
            ? ("忙碌中（自我升级进行中" + (avRunning ? "，PID=" + avStatusPid : "") + "）")
            : (avRunning
                ? ("运行中 PID=" + avStatusPid + (avProvisional ? "（待确认）" : ""))
                : ("未运行" + ResidueNote(avStatusPid, avPidAlive, avStatusAge, avStatusAge >= 0)));

        // 🚫 2026-10-01：面板上不留任何跟兜底模型有关的东西 —— 总览只报生成引擎（DeepSeek）。
        // ⚠ 占位符必须跟下面实参一一对应（曾经写成 {11} 而只给 10 个参数 → FormatException →
        //   RefreshUI 从这里中断、后面「群管理」那行就再也不刷新了，自测 4 个断言当场翻红）。
        string engNow = JsonStr(st, "engine");
        string lastEngine = string.IsNullOrEmpty(engNow) ? "deepseek" : (engNow == "local" ? "local（异常，不该出现）" : engNow);
        // 🔥 2026-10-16：总览上加一格「火力全开 开/关」——优先看 status.json 里的 fireMode
        //   （她正在跑时最准）；她没跑就退回直接读 config.json 的 behavior.fire_mode。
        bool fireNow = JsonBool(st, "fireMode");
        if (!avRunning)
        {
            try { fireNow = JsonBool(SafeRead(CfgFile), "fire_mode"); } catch { }
        }
        // 🧮 2026-10-16 追加：把"当前额度 x/20、冷却到几点"也显示出来（爸爸要的"面板上也能看出来"）。
        //   status.json 的 fire 段：{count, remaining, max, cooling, cooldownUntil, windowMinutes, cooldownMinutes}
        string fireTxt;
        {
            long fMax = JsonNum(st, "max");
            long fCount = JsonNum(st, "count");
            long fRemain = JsonNum(st, "remaining");
            long fWin = JsonNum(st, "windowMinutes");
            long fCool = JsonNum(st, "cooldownMinutes");
            bool fCooling = JsonBool(st, "cooling");
            string fUntil = JsonStr(st, "cooldownUntil");
            long fLeftSec = JsonNum(st, "cooldownLeftSec");
            if (fMax <= 0) { fMax = 20; fWin = 30; fCool = 30; }      // 她没跑时给默认值
            string quota = "额度 " + fCount + "/" + fMax;
            if (fCooling)
            {
                long mins = (fLeftSec + 59) / 60;
                fireTxt = "🔥 火力全开：关（额度用完自动关，冷却中：还要等 " + mins + " 分钟"
                    + (string.IsNullOrEmpty(fUntil) ? "" : "，到 " + fUntil)
                    + "；额度 " + fCount + "/" + fMax + "）";
            }
            else if (fireNow || JsonBool(st, "on"))
            {
                // ⚠ 她没在跑时 fireNow 会退回读 config.json（可能是旧值），所以这里也认 status.json 里的 fire.on
                fireTxt = "🔥 火力全开：开（" + quota + "，还剩 " + fRemain + " 次，窗口 " + fWin + " 分钟）";
            }
            else
            {
                fireTxt = "火力全开：关（" + quota + "，窗口 " + fWin + " 分钟；用完自动关 + 冷却 " + fCool + " 分钟）";
            }
        }
        lblStat.Text = string.Format(
            "说话开关：{0}      {9}进程：{1}      NapCat：{2}      {10}\r\n学腔调对象（大号）：{3}      遥控（小号）：{4}\r\n生成引擎：DeepSeek（上次实际用了：{8}）\r\n风格档案：{5}      运行时长：{6} 分钟      最近事件：{7}",
            JsonBool(st, "avatarActive") ? "🟢 接管中" : "⚪ 待命（不会说话）",
            botTxt, nap,
            JsonStr(st, "targetQQ"), JsonStr(st, "ownerQQ"),
            JsonBool(st, "styleProfile") ? "已生成 ✔" : "未生成 ✘",
            JsonNum(st, "uptimeSec") / 60, JsonStr(st, "lastEvent"),
            lastEngine, SpiritTag(), fireTxt);

        // 群列表（霄没在跑时，退回读 config.json 里已配置的群）
        var groups = ParseGroups(st);
        if (groups.Count == 0)
        {
            try { if (File.Exists(CfgFile)) groups = ParseGroupsFromConfig(File.ReadAllText(CfgFile, Encoding.UTF8)); } catch { }
        }
        string keep = cmbGroups.SelectedItem == null ? "" : cmbGroups.SelectedItem.ToString();
        string keepMsg = cmbMsg.SelectedItem == null ? "" : cmbMsg.SelectedItem.ToString();
        string keepMem = cmbMem.SelectedItem == null ? "" : cmbMem.SelectedItem.ToString();
        cmbGroups.Items.Clear(); cmbMsg.Items.Clear(); cmbMem.Items.Clear(); lvGroups.Items.Clear();
        foreach (var g in groups)
        {
            string item = g.id + "|" + g.name;
            cmbGroups.Items.Add(item); cmbMsg.Items.Add(item); cmbMem.Items.Add(item);
            var it = new ListViewItem(g.name);
            it.SubItems.Add(g.id);
            it.SubItems.Add(g.allowed ? "已允许" : "未允许");
            it.SubItems.Add(string.IsNullOrEmpty(g.nick) ? "（空 → 只用自动群名片）" : g.nick);
            it.SubItems.Add(g.selfNick);
            it.SubItems.Add(g.rules ? "有" : "无");
            lvGroups.Items.Add(it);
        }
        if (keep != "" && cmbGroups.Items.Contains(keep)) cmbGroups.SelectedItem = keep;
        if (keepMsg != "" && cmbMsg.Items.Contains(keepMsg)) cmbMsg.SelectedItem = keepMsg;
        if (keepMem != "" && cmbMem.Items.Contains(keepMem)) cmbMem.SelectedItem = keepMem;
        // 下拉框自动选中第一个，避免“没选群→点了没反应”
        if (cmbGroups.SelectedIndex < 0 && cmbGroups.Items.Count > 0) cmbGroups.SelectedIndex = 0;
        if (cmbMsg.SelectedIndex < 0 && cmbMsg.Items.Count > 0) cmbMsg.SelectedIndex = 0;
        RefreshNickAutoLabel();     // 「群管理」页那行只读说明跟着当前选中的群走
        if (cmbMem.SelectedIndex < 0 && cmbMem.Items.Count > 0) cmbMem.SelectedIndex = 0;

        if (string.IsNullOrEmpty(curGid)) curGid = groups.Count > 0 ? groups[0].id : "";

        // 设置回填：**每次刷新都跟着 config.json 走**（爸爸 2026-10-01："疑似伪调参"就是这个引起的）
        //   · 只有你**正在输入**的那一栏（有焦点）才不覆盖，其余一律显示 config.json 里的真值；
        //   · 第一次读到之前「应用设置」是禁用的（不可能再"一键把参数清零"）。
        FillSettings(false);

        // 对话页（2026-09-29 改版）：三个视图在同一页里切换 —— chat 消息卡片 / tasks 任务记录 / raw 原始日志
        // （渲染代码在 tools\panel\chat.cs，partial 类；toolbox 控件 rtCmd 已经不用了）
        try
        {
            if (chatView == "chat") RenderChatMessages();
            else if (chatView == "raw") RefreshChatRaw();
        }
        catch { }

        // 🔧 开发者模式页签：只在这一页可见时刷新（别的页不动它，省事也不打扰）
        try
        {
            if (tabDev != null && tabs.SelectedTab == tabDev) { RefreshDev(false); RefreshDevTools(false); RefreshDevStat(); }
        }
        catch { }

        // 消息流（2026-10-08 重写：增量追加，别每 2 秒清空重填）
        if (!string.IsNullOrEmpty(curGid))
        {
            string f = Path.Combine(Data, "logs\\" + curGid + ".jsonl");
            var lines = TailLines(f, 60);
            // 每行 → 一条显示文本 + 一个 key（key 用来判断"这条是不是已经加过了"）
            var texts = new List<string>(); var keys = new List<string>();
            foreach (var ln in lines)
            {
                string who = JsonBool(ln, "self") ? "霄/我" : JsonStr(ln, "name");
                long t = JsonLong(ln, "t");
                string tm = t > 0 ? DateTimeOffset.FromUnixTimeMilliseconds(t).LocalDateTime.ToString("HH:mm:ss") : "";
                string body = JsonStr(ln, "text");
                texts.Add("[" + tm + "] " + who + "：" + body);
                keys.Add(curGid + "|" + t + "|" + who + "|" + body);
            }
            bool full = (msgStreamGid != curGid) || (keys.Count == 0) || (msgStreamLastKey == "");
            int startAt = 0;
            if (!full)
            {
                // 从后往前找"已经渲染过的那条"：找到就只追加它后面的（新消息）
                startAt = -1;
                for (int i = keys.Count - 1; i >= 0; i--) { if (keys[i] == msgStreamLastKey) { startAt = i + 1; break; } }
                if (startAt < 0) full = true;      // 一条都没对上（换了群、或日志被清）→ 整填
            }
            if (full)
            {
                lbMsg.BeginUpdate(); lbMsg.Items.Clear();
                for (int i = 0; i < texts.Count; i++) lbMsg.Items.Add(texts[i]);
                lbMsg.EndUpdate();
                msgStreamGid = curGid;
                msgStreamStick = true;
            }
            else if (startAt < texts.Count)
            {
                // 真有新消息才动列表（没新消息时一个控件都不碰 → 你正在看历史就绝对不会被拽走）
                bool wasStick = msgStreamStick || MsgStreamAtBottom();
                lbMsg.BeginUpdate();
                for (int i = startAt; i < texts.Count; i++) lbMsg.Items.Add(texts[i]);
                // 条数护栏：别无限长（跟 Tail 的 60 条一个量级）
                while (lbMsg.Items.Count > 240) lbMsg.Items.RemoveAt(0);
                lbMsg.EndUpdate();
                if (wasStick)
                {
                    // 滚到最后一条（主流聊天的行为：贴底时自动跟、翻上去就不动）
                    try { lbMsg.TopIndex = Math.Max(0, lbMsg.Items.Count - 1); } catch { }
                    msgStreamStick = true;
                }
                else msgStreamStick = false;
            }
            if (keys.Count > 0) msgStreamLastKey = keys[keys.Count - 1];
        }

        // 记忆（🧠 这两框里的内容都是「霄」自己写的；人工追加按钮照旧保留，只是会标上 [人工]）
        // 2026-09-26 起记忆只有一套结构：全局 global.md / 本群 groups\<群号>\group.md
        // （还没迁移过的话退回读老文件 memory.md / memory_<群号>.md，绝不显示成空白）
        try
        {
            string gf = Path.Combine(Data, "persona\\global.md");
            if (!File.Exists(gf)) gf = Path.Combine(Data, "persona\\memory.md");
            string gtxt = File.Exists(gf) ? File.ReadAllText(gf, Encoding.UTF8) : "";
            // 内容没变就不赋值：主人正在看/拖滚动条时，别每 2 秒把他顶回顶部
            if (gtxt != memGlobalShown) { memGlobalShown = gtxt; tbGlobalMem.Text = gtxt; }
        }
        catch { }
        string mg = Sel(cmbMem) ?? curGid;
        if (!string.IsNullOrEmpty(mg))
        {
            string f = Path.Combine(Data, "persona\\groups\\" + mg + "\\group.md");
            if (!File.Exists(f)) f = Path.Combine(Data, "persona\\memory_" + mg + ".md");
            try
            {
                string ltxt = File.Exists(f)
                    ? File.ReadAllText(f, Encoding.UTF8)
                    : ("（这个群还没有记忆文件：data\\persona\\groups\\" + mg + "\\group.md —— 霄会在夜间记忆归档里慢慢攒；" +
                       "爸爸也可以直接在下面「追加到本群」里手写一条）");
                if (ltxt != memGroupShown) { memGroupShown = ltxt; tbGroupMem.Text = ltxt; }
            }
            catch { }
        }

        // 小号号
        string q = JsonStr(File.Exists(CfgFile) ? SafeRead(CfgFile) : "", "owner_qq");
        if (!string.IsNullOrEmpty(q)) QQ = q;
    }

    // ================= 新页签刷新逻辑 =================
    static List<Process> reportProcs = new List<Process>();
    DateTime reportCooldownUntil = DateTime.MinValue;   // 采集脚本超时后的冷却（别反复拉起卡住的 node）

    static bool AnyReportRunning()
    {
        lock (reportProcs)
        {
            for (int i = 0; i < reportProcs.Count; i++)
            {
                try { if (!reportProcs[i].HasExited) return true; }
                catch { }
            }
        }
        return false;
    }
    void LogLine(string msg)
    {
        try
        {
            File.AppendAllText(Path.Combine(Data, "panel_log.txt"),
                "[" + DateTime.Now.ToString("HH:mm:ss") + "] " + msg + Environment.NewLine, new UTF8Encoding(false));
        }
        catch { }
    }

    /// 后台跑采集脚本（node，无窗口、不给管道）。采集结果由脚本自己写进 data\panel_log.txt。
    /// 带看门狗：30 秒还没结束就结束它，避免留下卡住的进程；超时后自动进入 10 分钟冷却。
    void RunReport(string script, bool force)
    {
        try
        {
            if (!force && DateTime.Now < reportCooldownUntil) return;
            if (AnyReportRunning()) return;
            string f = Path.Combine(Root, "tools\\" + script);
            if (!File.Exists(f)) return;
            var psi = new ProcessStartInfo("node", "\"" + f + "\"");
            psi.WorkingDirectory = Root;
            psi.UseShellExecute = false;
            psi.CreateNoWindow = true;
            var p = Process.Start(psi);
            if (p == null) return;
            lock (reportProcs) reportProcs.Add(p);

            var wd = new System.Windows.Forms.Timer();
            wd.Interval = 30000;
            wd.Tick += delegate
            {
                try { wd.Stop(); wd.Dispose(); } catch { }
                bool alive = false;
                try { alive = !p.HasExited; } catch { }
                if (alive)
                {
                    try { p.Kill(); } catch { }
                    reportCooldownUntil = DateTime.Now.AddMinutes(10);
                    LogLine("采集 " + script + " 超过 30 秒仍未结束，已结束它（10 分钟内不再自动采集，可点「刷新」重试）");
                }
                try { lock (reportProcs) reportProcs.Remove(p); } catch { }
            };
            wd.Start();
        }
        catch (Exception e)
        {
            LogLine("采集 " + script + " 启动失败：" + e.Message);
        }
    }

    /// 页签可见时才采集；自动采集 60 秒最多一次（手动点「刷新」则立刻采集）
    void CollectOcx(bool force)
    {
        try
        {
            if (!force)
            {
                if (tabs.SelectedTab != tabOcx) return;
                if ((DateTime.Now - ocxCollectedAt).TotalSeconds < 60) return;
            }
            ocxCollectedAt = DateTime.Now;
            RunReport("ocx_report.mjs", force);
        }
        catch { }
    }
    void CollectSu(bool force)
    {
        try
        {
            if (!force)
            {
                if (tabs.SelectedTab != tabSu) return;
                if ((DateTime.Now - suCollectedAt).TotalSeconds < 60) return;
            }
            suCollectedAt = DateTime.Now;
            RunReport("selfupgrade_report.mjs", force);
        }
        catch { }
    }
    /// 延时再刷一次（等采集脚本写完 json）
    void RefreshLater(int ms, bool ocx)
    {
        try
        {
            var once = new System.Windows.Forms.Timer();
            once.Interval = ms;
            once.Tick += delegate
            {
                once.Stop(); once.Dispose();
                if (ocx) RefreshOcx(true); else RefreshSu();
            };
            once.Start();
        }
        catch { }
    }

    /// 需要的话把内嵌面板导航到 ocx 网页面板（页签真显示出来之后才做，避免句柄没创建时白跳一次）
    void TryNavigateOcx()
    {
        if (!ocxNavPending || ocxNavUrl == "") return;
        try
        {
            if (!wbOcx.IsHandleCreated && tabs.SelectedTab != tabOcx) return;   // 页签还没露过面，等下一次
            wbOcx.Navigate(ocxNavUrl);
            ocxNavPending = false;
        }
        catch { /* 下面 5 秒一次的刷新会再试 */ }
    }

    /// 重读 data\opencodex.json（5 秒一次；不重启 WebBrowser，只在“未运行→运行中”时导航一次）
    void RefreshOcx(bool force)
    {
        try
        {
            string js = SafeRead(OcxFile);
            bool changed = (js != ocxRaw) || force;
            ocxRaw = js;

            bool have = js.Trim() != "";
            bool installed = ObjBool(js, "installed");
            bool up = ObjBool(js, "proxyRunning");
            bool healthOk = ObjBool(js, "healthOk");
            long pid = ObjLong(js, "proxyPid");
            long port = ObjLong(js, "port");
            if (port > 0) ocxPort = (int)port;
            string ver = ObjStr(js, "version");
            string prov = ObjStr(js, "provider");
            string mdl = ObjStr(js, "model");
            string gen = ObjStr(js, "generatedAt");
            string err = ObjStr(js, "error");
            string health = ObjStr(js, "healthInfo");
            string stErr = ObjStr(js, "statusError");

            string inst = !have ? "尚无数据（点「刷新」采集）"
                : (installed ? ("已安装 " + (ver == "" ? "" : ver)).Trim() : "未安装");
            string prox = up ? ("运行中（端口 " + ocxPort + (pid > 0 ? "，PID " + pid : "") + "）") : "未运行";
            string extra = "";
            if (err != "") extra = "\r\n错误：" + err;
            else if (stErr != "") extra = "\r\n采集提示：" + stErr;

            string stat = string.Format(
                "ocx：{0}      代理：{1}      默认供应商：{2}\r\n" +
                "默认模型：{3}      健康检查：{4}      网页面板：{5}\r\n" +
                "数据：data\\opencodex.json（生成于 {6}）{7}",
                inst, prox, prov == "" ? "（未取到）" : prov,
                mdl == "" ? "（未取到）" : mdl,
                !have ? "-" : (healthOk ? "正常" : "不通"),
                "http://localhost:" + ocxPort + "/",
                gen == "" ? "-" : gen, extra);
            if (lblOcxStat.Text != stat) lblOcxStat.Text = stat;

            // 内嵌面板：只在“没跑 → 跑起来”时导航一次，之后不再打扰（URL 没变就不重导航）
            // 注意：页签从没显示过时 WebBrowser 还没有窗口句柄，这时 Navigate 可能无效，
            //      所以用 ocxNavPending 记着“还没加载成功”，等页签真显示出来再补导航一次。
            string url = "http://localhost:" + ocxPort + "/";
            if (!up) { ocxNavUrl = ""; ocxNavPending = false; }
            else if (ocxNavUrl != url) { ocxNavUrl = url; ocxNavPending = true; }
            TryNavigateOcx();
            if (ocxShowBrowser != up)
            {
                ocxShowBrowser = up;
                wbOcx.Visible = up;
                pnlOcxHint.Visible = !up;
            }

            if (changed)
            {
                string hint = up
                    ? "代理运行中，面板已内嵌在上面。"
                    : (!have
                        ? "还没有 data\\opencodex.json。\r\n点「重新采集状态」会运行 tools\\ocx_report.mjs（纯 Node，只读探测），采完自动刷新。"
                        : (!installed
                            ? "没找到 ocx 命令（未安装或不在 PATH 里）。\r\n装好后再点「重新采集状态」；也可以点「一键启动代理」试试。"
                            : "openCodex 代理没有在运行，内嵌网页面板暂时无法显示。\r\n点「一键启动代理」执行 ocx start，启动后本页会自动加载 http://localhost:" + ocxPort + " 面板。"));
                if (err != "") hint = hint + "\r\n\r\n采集报错：" + err;
                if (health != "" && !up) hint = hint + "\r\n健康检查：" + health;
                if (lblOcxHint.Text != hint) lblOcxHint.Text = hint;
            }

            // ocx logs
            var logs = JsonArrayItems(js, "logs");
            var sb = new StringBuilder();
            if (logs.Count == 0)
            {
                string le = ObjStr(js, "logsError");
                sb.Append(le != "" ? ("（ocx logs 取不到：" + le + "）") : "（ocx logs 最近没有输出 —— 代理还没处理过请求）");
            }
            else
            {
                foreach (var ln in logs)
                {
                    string s = ItemStr(ln);
                    sb.Append(s);
                    if (!s.EndsWith("\n")) sb.Append("\r\n");
                }
            }
            string ltxt = sb.ToString();
            if (tbOcxLogs.Text != ltxt) { tbOcxLogs.Text = ltxt; }
        }
        catch { /* 界面刷新异常不影响程序存活 */ }
    }

    /// 重读 data\selfupgrade.json
    void RefreshSu()
    {
        try
        {
            string js = SafeRead(SuFile);
            if (js == suRaw && !(dgvSuHist.Rows.Count == 0 && dgvSuBak.Rows.Count == 0)) return;
            suRaw = js;

            var hist = JsonArrayItems(js, "history");
            dgvSuHist.SuspendLayout();
            dgvSuHist.Rows.Clear();
            foreach (var it in hist)
                dgvSuHist.Rows.Add(ObjStr(it, "time"), ObjStr(it, "type"), ObjStr(it, "summary"));
            dgvSuHist.ResumeLayout();

            string keep = "";
            try { if (dgvSuBak.CurrentRow != null) keep = Convert.ToString(dgvSuBak.CurrentRow.Cells[0].Value); } catch { }
            var baks = JsonArrayItems(js, "backups");
            dgvSuBak.SuspendLayout();
            dgvSuBak.Rows.Clear();
            int selIdx = -1;
            foreach (var it in baks)
            {
                string nm = ObjStr(it, "name");
                int i = dgvSuBak.Rows.Add(nm, ObjStr(it, "time"), ObjStr(it, "size"));
                if (keep != "" && nm == keep) selIdx = i;
            }
            if (selIdx >= 0 && selIdx < dgvSuBak.Rows.Count)
            {
                dgvSuBak.ClearSelection();
                dgvSuBak.Rows[selIdx].Selected = true;
                try { dgvSuBak.CurrentCell = dgvSuBak.Rows[selIdx].Cells[0]; } catch { }
            }
            dgvSuBak.ResumeLayout();

            string newest = hist.Count > 0 ? (ObjStr(hist[0], "time") + " / " + ObjStr(hist[0], "type")) : "（还没有记录）";
            string err = ObjStr(js, "error");
            string hErr = ObjStr(js, "historyError");
            string bErr = ObjStr(js, "backupError");
            string notes = "";
            if (hErr != "") notes = notes + "\r\n历史提示：" + hErr;
            if (bErr != "") notes = notes + "\r\n备份提示：" + bErr;
            if (err != "") notes = notes + "\r\n采集报错：" + err;
            // 「疑似正在升级」跟顶部状态条用同一套判定（UpgradeBusy），别出现两个说法
            string bWhy2, bStale2;
            bool busyNow = UpgradeBusy(out bWhy2, out bStale2);
            string busyTxt = busyNow
                ? ("是（" + bWhy2 + "）")
                : (bStale2 == "" ? "否" : ("否 —— 原报告写的是 ongoing=true，但" + bStale2));
            lblSuStat.Text = string.Format(
                "历史 {0} 条（最新：{1}）      备份 {2} 个      疑似正在升级：{3}\r\n" +
                "生成时间：{4}      数据源：data\\selfupgrade.json（tools\\selfupgrade_report.mjs）\r\n" +
                "按钮动作只会往 data\\panel_cmd.jsonl 追加一行文字，霄 2 秒内读取执行；刷新按钮会先跑一次采集脚本。{5}",
                hist.Count, newest, baks.Count, busyTxt,
                ObjStr(js, "generatedAt") == "" ? "-" : ObjStr(js, "generatedAt"), notes);
        }
        catch { /* 界面刷新异常不影响程序存活 */ }
    }

    // ---------- openCodex 动作 ----------
    /// 找 ocx 命令（npm 全局装的 shim）
    static string OcxExePath()
    {
        try
        {
            string p = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData), "npm\\ocx.cmd");
            if (File.Exists(p)) return p;
            string p2 = Path.Combine(Root, "node_modules\\.bin\\ocx.cmd");
            if (File.Exists(p2)) return p2;
        }
        catch { }
        return "";
    }
    /// 启停代理：分离进程执行 ocx start / ocx stop（不阻塞界面）
    void OcxCmd(string sub)
    {
        string ocx = OcxExePath();
        if (ocx == "") { MessageBox.Show("没找到 ocx 命令（%APPDATA%\\npm\\ocx.cmd）。\n\n先装：npm i -g @bitkyc08/opencodex"); return; }
        try
        {
            var psi = new ProcessStartInfo(ocx, sub);
            psi.WorkingDirectory = Root;
            psi.UseShellExecute = true;                       // .cmd 需要交给 shell 启动
            psi.WindowStyle = ProcessWindowStyle.Minimized;   // 别弹个大黑窗
            Process.Start(psi);
            MessageBox.Show("已启动：ocx " + sub + "\n\n几秒后本页会自动刷新状态（也可以点「刷新」）。");
            RefreshLater(3000, true);
        }
        catch (Exception e) { MessageBox.Show("执行 ocx " + sub + " 失败：" + e.Message); }
    }
    void OpenOcxPanel()
    {
        try { Process.Start("http://localhost:" + ocxPort + "/"); }
        catch (Exception e) { MessageBox.Show("打开网页面板失败：" + e.Message); }
    }

    // ---------- 自我迭代动作 ----------
    void RollbackBackup()
    {
        try
        {
            if (dgvSuBak.CurrentRow == null) { MessageBox.Show("请先在备份列表里点选一行。"); return; }
            string name = Convert.ToString(dgvSuBak.CurrentRow.Cells[0].Value);
            if (string.IsNullOrEmpty(name)) { MessageBox.Show("请先选中一个备份。"); return; }
            if (MessageBox.Show("确定回滚到备份「" + name + "」吗？\n\n霄会用这份备份覆盖 src\\ 与 config.json（不可撤销）。",
                "确认回滚", MessageBoxButtons.YesNo, MessageBoxIcon.Warning) != DialogResult.Yes) return;
            Send("回滚备份 " + name);
            MessageBox.Show("已发送：回滚备份 " + name + "\n\n2 秒后可在「对话」页看到回执。");
        }
        catch (Exception e) { MessageBox.Show("回滚指令发送失败：" + e.Message); }
    }
    void SendUpgradeTask()
    {
        try
        {
            string t = tbSuTask.Text.Trim();
            if (t == "") { MessageBox.Show("先在上面输入框里写清楚要它加什么功能，例如：加一个查询天气的群指令。"); return; }
            Send("自我升级 " + t);
            tbSuTask.Text = "";
            MessageBox.Show("已发送：自我升级 " + t + "\n\n霄会先自动备份，改完语法自检，失败自动回滚。");
            RefreshLater(4000, false);
        }
        catch (Exception e) { MessageBox.Show("发送失败：" + e.Message); }
    }

    // ================= 霄控制（启动 / 重启 / 停止） =================
    // 设计要点：
    //   · “在不在跑”不看 data\bot.pid（残留文件会骗人），而是看 data\status.json：
    //     文件要新鲜（≤60 秒）+ uptimeSec 在 60 秒窗口内还在增长 + 里面写的 PID 真的活着。
    //     （原来窗口是 12 秒，太敏感：自我升级时霄有几十秒不写 status.json，
    //       会被误判成“没在跑”，于是控制台把正在升级的霄停掉又拉新进程，把升级打断了。）
    //   · 只要确认“正在自我升级”（见 UpgradeBusy：ongoing 新鲜 / panel_log 里最近一次升级没收尾），
    //     就一律当作“忙碌中”：不自动拉起、不显示“未运行”、启动/停止/重启按钮直接拒绝
    //     （提示“霄正在自我升级，先别动她”）。
    //   · 启动改走项目根的「启动分身.bat」——就是主人手动双击那条实测能起的方式：
    //     cmd.exe /c start "" "<项目根>\启动分身.bat"，WorkingDirectory=项目根，窗口最小化；
    //     只有 bat 不存在时才回退到 node src\index.js。
    //     （原来直接 Process.Start 起 node.exe，这台机器上子进程会以 0xC0000142 立刻退出。）
    //   · 启动后 60 秒窗口内每 2 秒轮询一次 data\status.json；失败只写日志 + 状态条上一行红字，绝不弹窗。
    void BuildAvatarBar()
    {
        pnlAvatar.Dock = DockStyle.Top;
        pnlAvatar.Height = 106;
        lblAvatar.SetBounds(10, 4, 880, 40);
        lblAvatar.AutoSize = false;
        lblAvatar.Anchor = AnchorStyles.Top | AnchorStyles.Left | AnchorStyles.Right;
        pnlAvatar.Controls.Add(lblAvatar);

        // 三个按钮直接用字段实例（--uitest2 要 PerformClick 它们，所以不能用 AddBtn 现造）
        btnAvStart.Text = "▶ 启动霄"; btnAvStart.SetBounds(10, 46, 110, 28); btnAvStart.Font = Font;
        btnAvStart.Click += (s, e) => DoStartAvatar(false); pnlAvatar.Controls.Add(btnAvStart);
        btnAvRestart.Text = "🔄 重启霄"; btnAvRestart.SetBounds(128, 46, 110, 28); btnAvRestart.Font = Font;
        btnAvRestart.Click += (s, e) => DoRestartAvatar(); pnlAvatar.Controls.Add(btnAvRestart);
        btnAvStop.Text = "⏹ 停止霄"; btnAvStop.SetBounds(246, 46, 110, 28); btnAvStop.Font = Font;
        btnAvStop.Click += (s, e) => DoStopAvatar(false); pnlAvatar.Controls.Add(btnAvStop);

        chkAvAuto.Text = "控制台启动时自动拉起霄";
        chkAvAuto.Checked = avatarAutoRun;                 // 默认【打开】（走 启动分身.bat 已实测可用）
        chkAvAuto.SetBounds(372, 50, 230, 24);
        chkAvAuto.CheckedChanged += (s, e) =>
        {
            avatarAutoRun = chkAvAuto.Checked;
            SaveUiSettings();
            LogLine("[控制台] 控制台启动时自动拉起霄=" + (avatarAutoRun ? "开" : "关") +
                "（已写回 data\\panel_ui.json 的 " + avatarAutoKey + "）");
            UpdateAvatarLabel();
        };
        pnlAvatar.Controls.Add(chkAvAuto);

        // 「◍ 收起成小球」：主窗口收起来，只留桌面上那个悬浮球（单击球随时展开）
        btnToBall.Text = "◍ 收起成小球";
        btnToBall.SetBounds(612, 50, 130, 24);
        btnToBall.Font = Font;
        btnToBall.Click += delegate { HideToBall(); };
        var tipBall = new ToolTip();
        tipBall.SetToolTip(btnToBall, "把控制台收成一个桌面悬浮球（开机自启就是这么起来的）；单击球展开，右键球有菜单。\r\n点窗口右上角的 × 也是这个效果。");
        pnlAvatar.Controls.Add(btnToBall);

        // 状态条最后一行红字：启动失败、升级中拒绝操作等，都只在这里显示（不弹窗）
        lblAvWarn.SetBounds(10, 78, 880, 24);
        lblAvWarn.AutoSize = false;
        lblAvWarn.Anchor = AnchorStyles.Top | AnchorStyles.Left | AnchorStyles.Right;
        lblAvWarn.ForeColor = Color.Red;
        lblAvWarn.Text = "";
        pnlAvatar.Controls.Add(lblAvWarn);
    }

    /// 控制台启动后：勾了「自动拉起」且确认霄没跑，就安静启动一次（失败只记日志 + 红字，不弹框）
    void AvatarOnShown()
    {
        if (autoStartTried) return;
        autoStartTried = true;
        SampleAvatarState();
        LogLine("[控制台] 启动检查：" + SpiritTag() + (avBusy ? ("忙碌中（" + avBusyWhy + "）")
            : (avRunning ? ("在运行 PID=" + avStatusPid)
                : (ProbablyRunningNow() ? ("在运行 PID=" + avStatusPid + "（首次采样还没观察到 uptimeSec 增长，下一轮 2 秒刷新就会确认）")
                    : "没在运行"))) +
            "；自动拉起=" + (avatarAutoRun ? "开" : "关") + HostTag());
        if (avBusy) return;                    // 升级期间一律不自动拉起
        // ⚠ 2026-09-26：这里原来只认 avRunning。界面的 2 秒刷新可能先采过一次，导致
        //   “首次采样”标记没了、又还没观察到 uptimeSec 增长 → avRunning=false，
        //   于是日志里把正在跑的霄写成「没在运行」，自动拉起还可能去拉第二个。
        //   现在再加一条保守判据：status.json 新鲜 + 里面写的 PID 真的活着 → 一律当作在跑。
        if (!avatarAutoRun || avRunning || ProbablyRunningNow()) return;
        // 等 3.5 秒再确认一次：第一次采样可能只是“残留文件 + PID 刚死”，也避免误判
        var once = new System.Windows.Forms.Timer();
        once.Interval = 3500;
        once.Tick += delegate
        {
            try { once.Stop(); once.Dispose(); } catch { }
            try
            {
                SampleAvatarState();
                if (avBusy) { LogLine("[控制台] 自动拉起检查：" + SpiritTag() + "正在自我升级，跳过自动拉起"); return; }
                if (avRunning || ProbablyRunningNow()) { LogLine("[控制台] 自动拉起检查：" + SpiritTag() + "已在运行 PID=" + avStatusPid + "，无需启动"); return; }
                LogLine("[控制台] 自动拉起：检测到" + SpiritTag() + "没在跑，开始启动…");
                DoStartAvatar(true);
            }
            catch (Exception e) { LogLine("[控制台] 自动拉起失败：" + e.Message); }
        };
        once.Start();
    }

    /// 保守判据（只用来防"误当成没在跑"）：status.json 新鲜 + 心跳在涨，或里面写的 PID 真的活着。
    /// 真正判定"运行中"仍看 SampleAvatarState 的 avRunning（以心跳为准，见上面 2026-10-03 事故注释）。
    bool ProbablyRunningNow()
    {
        if (avHeartbeat) return true;                      // 心跳在涨 → 她一定在跑（哪怕探测不到进程）
        return avStatusPid > 0 && avPidAlive && avStatusAge >= -3.0 && avStatusAge <= AvWindowSec;
    }

    /// 采样一次霄状态（判据见上方注释）；每 2 秒的界面刷新与启动轮询都会调它
    void SampleAvatarState()
    {
        DateTime now = DateTime.Now;
        string st = SafeRead(StatusFile);
        long uptime = JsonNum(st, "uptimeSec");
        int pid = (int)JsonNum(st, "pid");
        DateTime mtime = DateTime.MinValue;
        try { if (File.Exists(StatusFile)) mtime = File.GetLastWriteTime(StatusFile); } catch { }
        double age = mtime == DateTime.MinValue ? -1 : (now - mtime).TotalSeconds;

        bool first = (avLastSampleAt == DateTime.MinValue);
        if (first || pid != avLastStatusPid)
        {
            // 第一次采样 / 换了个 PID（霄自重启）→ 重新建立基线，必须重新观察到 uptimeSec 增长才算数
            avLastStatusPid = pid; avLastUptime = uptime; avLastGrowAt = DateTime.MinValue;
        }
        else if (uptime > avLastUptime) { avLastUptime = uptime; avLastGrowAt = now; }
        else if (uptime < avLastUptime) { avLastUptime = uptime; avLastGrowAt = DateTime.MinValue; }
        avLastSampleAt = now;

        bool fresh = mtime != DateTime.MinValue && age >= -3.0 && age <= AvWindowSec;
        bool grew = avLastGrowAt != DateTime.MinValue && (now - avLastGrowAt).TotalSeconds <= AvWindowSec;
        bool alive = PidAlive(pid);

        // 🩸 2026-10-03：判据改为**以 status.json 心跳为准**，进程探测只当附加证据。
        //   原因：这台机器上 GetProcessById/枚举/WMI 全都会假阴性（看不到活着的 node），
        //   旧逻辑 `fresh && alive && …` 于是把她判成"未运行" → 还会去拉重复实例、删掉 bot.pid。
        bool heartbeat = fresh && grew;
        avHeartbeat = heartbeat;
        avPidProbeBlind = fresh && !alive;   // 新鲜心跳却探测不到进程 → 探测在这台机器不可信

        avStatusPid = pid; avUptime = uptime; avStatusAge = age; avPidAlive = alive;
        avProvisional = fresh && !grew && first;               // 控制台刚起来、还没观察到增长 → 先显示"待确认"
        avRunning = fresh && (grew || avProvisional);          // 心跳在涨 = 她在跑（不再要求 alive）
        avNapcat = avRunning ? JsonBool(st, "napcatConnected") : TcpOpen("127.0.0.1", 3001);
        avAvatarActive = avRunning && JsonBool(st, "avatarActive");
        avEngine = JsonStr(st, "engine");

        // 自我升级：判定见 UpgradeBusy（json 的 ongoing 要新鲜；或 panel_log 里最近一次「自我升级开始」还没收尾）
        // 为 true → 一律按“忙碌中”（不自动拉起、不判定“未运行”、启动/停止/重启全拒绝）
        string bWhy, bStale;
        avBusy = UpgradeBusy(out bWhy, out bStale);
        avBusyWhy = bWhy;
        avBusyStale = avBusy ? "" : bStale;

        var sb = new StringBuilder();
        if (avBusy)
        {
            sb.Append("判据：" + SpiritTag() + (avRunning ? ("（PID " + pid + " 仍在跑）") : "") + "正在自我升级——" + avBusyWhy +
                " → 一律按「忙碌中」处理：不自动拉起、也不显示「未运行」");
        }
        else if (avRunning)
        {
            sb.Append("判据：data\\status.json " + SecText(age) + "前刚写过（在 " + ((int)AvWindowSec) + " 秒窗口内），uptimeSec " + uptime +
                " 在 " + ((int)AvWindowSec) + " 秒窗口内仍在增长，其中 pid=" + pid + " 的进程真的存在 → 判定「运行中」");
        }
        else
        {
            sb.Append("判据：判定「未运行」——");
            if (mtime == DateTime.MinValue) sb.Append("没有 data\\status.json（从来没启动过）");
            else
            {
                sb.Append("data\\status.json " + (fresh ? ("刚写过（" + SecText(age) + "前）") : (SecText(age) + "未更新，超出 " + ((int)AvWindowSec) + " 秒窗口")) +
                    "，其中 pid=" + pid + (pid > 0 && !alive
                        ? (avPidProbeBlind ? "（这台机器上进程探测不可信，本行结论已改为按 status.json 心跳判定）" : " 已退出（残留）")
                        : (alive ? " 还活着但 uptimeSec 没在涨" : "")));
            }
            int pf0 = ReadPidFileInt();
            if (pf0 > 0) sb.Append("；data\\bot.pid=" + pf0 + (PidAlive(pf0) ? "（进程还活着）" : " 已退出（残留）"));
            if (mtime == DateTime.MinValue) sb.Append(" → 未运行");
            else if (!fresh && !alive) sb.Append(" → 两项都不成立，未运行");
            else if (!fresh) sb.Append(" → status.json 已过期，未运行");
            else if (!alive) sb.Append(" → 里面那个 PID 不存在，未运行");
            else sb.Append(" → uptimeSec 在 " + ((int)AvWindowSec) + " 秒窗口内没涨过，未运行");
        }
        if (!avBusy && avBusyStale != "") sb.Append("；注：" + avBusyStale);
        avWhy = sb.ToString();
        UpdateAvatarLabel();
    }

    static string SecText(double sec)
    {
        if (sec < 0) return "未知";
        if (sec < 90) return ((int)sec) + " 秒";
        if (sec < 5400) return ((int)(sec / 60)) + " 分钟";
        return ((int)(sec / 3600)) + " 小时";
    }

    /// 从 "[HH:mm:ss] …" 这行日志里算它距今多少分钟（跨天按 24 小时回绕；解析不出来返回 -1）
    static double LogLineAgeMin(string line)
    {
        try
        {
            var m = Regex.Match(line == null ? "" : line, @"\[(\d{1,2}):(\d{2}):(\d{2})\]");
            if (!m.Success) return -1;
            int h = int.Parse(m.Groups[1].Value), mi = int.Parse(m.Groups[2].Value), s = int.Parse(m.Groups[3].Value);
            DateTime now = DateTime.Now;
            double delta = (now.Hour * 3600 + now.Minute * 60 + now.Second) - (h * 3600 + mi * 60 + s);
            if (delta < 0) delta += 86400;
            return delta / 60.0;
        }
        catch { return -1; }
    }
    static string AgeText(double min)
    {
        if (min < 0) return "未知时间";
        if (min < 90) return ((int)min) + " 分钟";
        if (min < 2880) return ((int)(min / 60)) + " 小时";
        return ((int)(min / 1440)) + " 天";
    }

    /// 自我升级是不是真的正在进行（为 true 时：不自动拉起、不改状态、启动/停止/重启一律拒绝）：
    ///   ① data\selfupgrade.json 的 ongoing=true，且这份报告的生成时间在 BusyFreshMin 分钟内。
    ///      （ongoing 是 tools\selfupgrade_report.mjs 的启发式结论——“10 分钟内出现过新备份目录”，
    ///        只在它自己生成的时刻附近成立；几天前那份报告里的 ongoing=true 是陈年残留，
    ///        不能拿它把控制台永久锁死，否则连正常启动都会被拒。）
    ///   ② 或者 data\panel_log.txt 里最近一次「🧬 自我升级开始」之后还没出现收尾记录
    ///      （收尾＝升级完成 / 自我升级空转 / 已回滚 / 正在自重启 / 没起来），且那一行本身在 BusyFreshMin 分钟内。
    static bool UpgradeBusy(out string why, out string staleNote)
    {
        why = ""; staleNote = "";
        DateTime now = DateTime.Now;

        // ① data\selfupgrade.json 的 ongoing（要求这份报告本身还新鲜）
        try
        {
            if (File.Exists(SuFile))
            {
                string su = SafeRead(SuFile);
                if (ObjBool(su, "ongoing"))
                {
                    double ageMin = -1;
                    long ms = ObjLong(su, "generatedAtMs");
                    if (ms > 0)
                    {
                        try { ageMin = (now - DateTimeOffset.FromUnixTimeMilliseconds(ms).LocalDateTime).TotalMinutes; }
                        catch { ageMin = -1; }
                    }
                    if (ageMin < 0) { try { ageMin = (now - File.GetLastWriteTime(SuFile)).TotalMinutes; } catch { ageMin = -1; } }
                    if (ageMin >= 0 && ageMin <= BusyFreshMin)
                    {
                        why = "data\\selfupgrade.json 的 ongoing=true（" + ObjStr(su, "ongoingNote") + "；这份报告 " + AgeText(ageMin) + "前生成的）";
                        return true;
                    }
                    staleNote = "data\\selfupgrade.json 里写了 ongoing=true，但那份报告是 " + AgeText(ageMin) +
                        "前生成的（超过 " + ((int)BusyFreshMin) + " 分钟，早过期了），所以按「升级没在进行」处理";
                }
            }
        }
        catch { }

        // ② data\panel_log.txt 里最近一次「🧬 自我升级开始」有没有收尾
        try
        {
            if (File.Exists(LogFile))
            {
                string[] lines = File.ReadAllLines(LogFile, Encoding.UTF8);
                int startIdx = -1;
                string startLine = "";
                for (int i = lines.Length - 1; i >= 0; i--)
                {
                    if (lines[i].IndexOf("自我升级开始", StringComparison.Ordinal) >= 0) { startIdx = i; startLine = lines[i]; break; }
                }
                if (startIdx >= 0)
                {
                    bool ended = false;
                    for (int i = startIdx + 1; i < lines.Length; i++)
                    {
                        if (Regex.IsMatch(lines[i], "升级完成|自我升级空转|已回滚|正在自重启|没起来|自我升级失败|改码失败")) { ended = true; break; }
                    }
                    double ageMin = LogLineAgeMin(startLine);
                    if (!ended && ageMin >= 0 && ageMin <= BusyFreshMin)
                    {
                        why = "data\\panel_log.txt 里最近一次「🧬 自我升级开始」是 " + AgeText(ageMin) +
                            "前记下的，之后还没出现完成/空转/回滚这类收尾记录";
                        return true;
                    }
                    if (!ended && ageMin > BusyFreshMin)
                    {
                        string note = "data\\panel_log.txt 里那次「自我升级开始」是 " + AgeText(ageMin) +
                            "前的事（超过 " + ((int)BusyFreshMin) + " 分钟），按「升级没在进行」处理";
                        staleNote = staleNote == "" ? note : (staleNote + "；" + note);
                    }
                }
            }
        }
        catch { }

        return false;
    }

    /// 「未运行」时把判定依据缩成一句话（给总览页那行用）
    static string ResidueNote(int statusPid, bool pidAlive, double statusAge, bool haveStatus)
    {
        var parts = new List<string>();
        int pf = ReadPidFileInt();
        if (pf > 0 && !PidAlive(pf)) parts.Add("data\\bot.pid=" + pf + " 已退出（残留）");
        else if (pf > 0) parts.Add("data\\bot.pid=" + pf + " 的进程还活着但 status.json 没在更新");
        if (!haveStatus) parts.Add("没有 data\\status.json");
        else
        {
            if (statusAge > AvWindowSec) parts.Add("status.json " + SecText(statusAge) + "未更新");
            if (statusPid > 0 && !pidAlive) parts.Add("status.json 里 pid=" + statusPid + " 已退出（残留）");
        }
        if (parts.Count == 0) return "";
        return "（" + string.Join("、", parts.ToArray()) + "）";
    }

    string AvatarLine1()
    {
        string s;
        if (avBusy)
        {
            // 升级期间绝不显示“未运行”（否则会误导用户/自动拉起去动它）
            s = SpiritTag() + " 忙碌中（自我升级进行中）" + (avRunning ? ("  PID=" + avStatusPid) : "");
        }
        else
        {
            s = avRunning
                ? (SpiritTag() + " 运行中 PID=" + avStatusPid + (avProvisional ? "（待确认）" : "") + "   已运行 " + (avUptime / 60) + " 分钟")
                : (SpiritTag() + " 未运行" + ResidueNote(avStatusPid, avPidAlive, avStatusAge, avStatusAge >= 0));
        }
        s += "   NapCat " + (avNapcat ? "✔" : "✘");
        if (avRunning) s += (avNapcat ? " 已连接" : " 未连接");
        s += "   值守 " + (avAvatarActive ? "开" : "关");
        return s;
    }
    void UpdateAvatarLabel()
    {
        if (lblAvatar == null) return;
        string t = avOverride != "" ? avOverride : (AvatarLine1() + "\r\n" + avWhy);
        if (lblAvatar.Text != t) lblAvatar.Text = t;
        // 换肤会重刷 Label 颜色，这里每 2 秒把最后一行颜色补回来（不动 skin.cs 的逻辑）：
        // 失败/拒绝=红字，成功/提示=绿字
        if (lblAvWarn != null && lblAvWarn.Text != "")
        {
            Color want = avNoticeIsError ? Color.Red : Color.LimeGreen;
            if (lblAvWarn.ForeColor != want) lblAvWarn.ForeColor = want;
        }
    }

    /// 失败/拒绝提示：只写日志 + 状态条最后一行红字，绝不弹窗（弹窗是这次用户抱怨的根源）
    void Warn(string msg)
    {
        Notify(msg, true);
    }
    /// 状态条最后一行：isError=true 红字（失败/拒绝），false 绿字（成功/提示）。
    /// 一律只写 data\panel_log.txt + 界面上这一行，绝不弹 MessageBox。
    void Notify(string msg, bool isError)
    {
        LogLine("[控制台] " + msg);
        TLog((isError ? "WARN: " : "OK: ") + msg.Replace("\r\n", " | "));
        avOverride = "";
        avNoticeIsError = isError;
        try
        {
            if (lblAvWarn != null)
            {
                lblAvWarn.ForeColor = isError ? Color.Red : Color.LimeGreen;
                lblAvWarn.Text = (isError ? "❌ " : "✅ ") + msg;
            }
        }
        catch { }
        UpdateAvatarLabel();
    }
    void ClearWarn()
    {
        try { if (lblAvWarn != null && lblAvWarn.Text != "") lblAvWarn.Text = ""; } catch { }
    }

    // ---- bot.pid 读取 ----
    // ⚠ 2026-09-26 两处真事故，逼着这里改：
    //   ① 断电重启后 data\bot.pid 里留着上次的 PID（5284），Windows 把这个 PID 分给了系统进程 WmiPrvSE，
    //      旧判据"PID 还活着"于是以为霄在跑 → 起不来；这里再照着杀，就会去杀 WmiPrvSE。
    //      现在 bot.pid 是 JSON 记录 {"pid":..,"at":..,"boot":..}，boot = 她启动那一刻的"开机时间戳"，
    //      跟本机当前开机时间对不上（差的不是"同一次开机"）→ 判为残留，返回 0，绝不当成她。
    //   ② 光对 boot 还不够，最后再确认"这个 PID 现在真的是 node"（LooksLikeNode）。
    [System.Runtime.InteropServices.DllImport("kernel32.dll")]
    static extern ulong GetTickCount64();
    /// 本机这次开机的 Unix 秒（与 node 端 Math.round(Date.now()/1000 - os.uptime()) 同口径）
    static long BootUnixSec()
    {
        try { return (long)Math.Round(DateTimeOffset.UtcNow.ToUnixTimeSeconds() - GetTickCount64() / 1000.0); }
        catch
        {
            try { return (long)Math.Round(DateTimeOffset.UtcNow.ToUnixTimeSeconds() - Environment.TickCount / 1000.0); }
            catch { return 0; }
        }
    }
    static bool SameBoot(long boot)
    {
        if (boot <= 0) return true;              // 老文件没写 boot → 不拿这条卡（下面还有 LooksLikeNode 兜底）
        long mine = BootUnixSec();
        if (mine <= 0) return true;
        return Math.Abs(boot - mine) <= 60;      // 两份都按"现在-开机时长"算，留 60 秒容差
    }
    static int ReadPidFileInt()
    {
        try
        {
            if (!File.Exists(PidFile)) return 0;
            string raw = File.ReadAllText(PidFile).Trim();
            if (raw.Length == 0) return 0;
            if (raw.StartsWith("{"))
            {
                int pid = (int)JsonNum(raw, "pid");
                if (pid <= 0) return 0;
                if (!SameBoot(JsonNum(raw, "boot"))) return 0;   // 上次开机留下的残留
                return pid;
            }
            int v;
            return int.TryParse(raw, out v) ? v : 0;             // 老格式（纯数字）照样能读
        }
        catch { return 0; }
    }
    /// status.json 里的 pid：**只要它刚刚还在写**就算数（**不查进程存不存在**）——
    /// 专门用来区分"进程看不见（权限/隔离）"和"进程真没了"。（2026-10-08 加）
    static int FreshStatusPid()
    {
        try
        {
            if (!File.Exists(StatusFile)) return 0;
            double ageSec = (DateTime.Now - File.GetLastWriteTime(StatusFile)).TotalSeconds;
            if (ageSec > 90) return 0;                       // 一分半没写过了 → 不算数（她心跳一般几秒一次）
            string raw = File.ReadAllText(StatusFile);
            int pid = (int)JsonNum(raw, "pid");
            return pid > 0 ? pid : 0;
        }
        catch { return 0; }
    }
    static bool PidAlive(int pid)
    {
        if (pid <= 0) return false;
        try { var p = Process.GetProcessById(pid); return !p.HasExited; }
        catch (ArgumentException)
        {
            // 🩸 2026-10-13：这台机器上 ArgumentException（"ID 为 N 的进程当前未运行"）**不一定是真的没有** ——
            //   控制台被带沙箱的工具链拉起时，对活着的她也会抛这个（实测：同一个 PID，我的 shell 看得见，
            //   控制台起的探针看不见）。所以这里也问一次 WMI，问到了就当活着。
            try
            {
                var q = new System.Management.ManagementObjectSearcher("SELECT ProcessId FROM Win32_Process WHERE ProcessId=" + pid);
                foreach (var o in q.Get()) { o.Dispose(); return true; }
            }
            catch { }
            return false;
        }
        catch
        {
            // 🩸 2026-10-02 真事故：她（node）有时候是**提权/别的层级**起的，控制台是普通权限，
            //   Process.GetProcessById 会抛权限异常 → 这里以前直接 return false → 把活着的她判成"已不存在" →
            //   删掉 bot.pid → 面板永远显示"没在运行" → 还不停去拉重复实例（今天就这么乱起来的）。
            //   现在抛权限异常时改用 WMI 再问一次（WMI 能跨权限看到进程）。
            try
            {
                var q = new System.Management.ManagementObjectSearcher("SELECT ProcessId FROM Win32_Process WHERE ProcessId=" + pid);
                foreach (var o in q.Get()) { o.Dispose(); return true; }
            }
            catch { }
            return false;
        }
    }
    /// 这个 PID 现在是 node 吗（防止"PID 被复用"时误杀陌生进程）
    static bool LooksLikeNode(int pid)
    {
        if (pid <= 0) return false;
        try
        {
            var p = Process.GetProcessById(pid);
            if (p.HasExited) return false;
            string n = (p.ProcessName ?? "").ToLowerInvariant();
            if (n == "node" || n == "nodejs") return true;
            return false;                                   // 能读到名字、但不是 node → 确实不是她
        }
        catch (ArgumentException) { return false; }
        catch
        {
            try
            {
                var q = new System.Management.ManagementObjectSearcher("SELECT Name FROM Win32_Process WHERE ProcessId=" + pid);
                foreach (var o in q.Get())
                {
                    string nm = "";
                    try { nm = Convert.ToString(o["Name"]).ToLowerInvariant(); } catch { }
                    o.Dispose();
                    return nm == "node.exe" || nm == "nodejs.exe";
                }
            }
            catch { }
            return false;
        }
    }
    /// status.json 里写的 PID 可不可信：同一次开机 + 现在真的是 node
    static int TrustedStatusPid()
    {
        try
        {
            string s = SafeRead(StatusFile);
            long sp = JsonNum(s, "pid");
            if (sp <= 0) return 0;
            if (!LooksLikeNode((int)sp)) return 0;
            if (SameBoot(JsonNum(s, "boot"))) return (int)sp;
            // 🩸 boot 对不上（休眠/快速启动会让 node 的 os.uptime() 与 C# 的 GetTickCount64() 差出几十分钟）：
            //   只要"这个 PID 现在真的是 node" + status.json 还在刷新，就认她；
            //   以前这里直接 return 0 → 把活着的她当残留 → 删 bot.pid → 面板永远"没在运行"（今天真事故）。
            long upd = JsonNum(s, "updatedAt");
            if (upd > 0 && Math.Abs(DateTimeOffset.UtcNow.ToUnixTimeMilliseconds() - upd) <= 150000) return (int)sp;
            return 0;
        }
        catch { return 0; }
    }
    static bool TcpOpen(string host, int port)
    {
        try
        {
            using (var c = new System.Net.Sockets.TcpClient())
            {
                var ar = c.BeginConnect(host, port, null, null);
                if (ar.AsyncWaitHandle.WaitOne(300)) { c.EndConnect(ar); return c.Connected; }
            }
        }
        catch { }
        return false;
    }

    // ---------- 启动 ----------
    static string nodeExeCache = null;
    /// 找 node.exe：常见安装位置 → where node（输出重定向到文件再读，不用管道）→ 返回 ""（交给 PATH）
    static string NodeExe()
    {
        if (nodeExeCache != null) return nodeExeCache;
        var cands = new List<string>();
        try
        {
            string pf = Environment.GetEnvironmentVariable("ProgramW6432");
            if (string.IsNullOrEmpty(pf)) pf = Environment.GetEnvironmentVariable("ProgramFiles");
            if (!string.IsNullOrEmpty(pf)) cands.Add(Path.Combine(pf, "nodejs\\node.exe"));
            string pf86 = Environment.GetEnvironmentVariable("ProgramFiles(x86)");
            if (!string.IsNullOrEmpty(pf86)) cands.Add(Path.Combine(pf86, "nodejs\\node.exe"));
            string lad = Environment.GetEnvironmentVariable("LocalAppData");
            if (!string.IsNullOrEmpty(lad)) cands.Add(Path.Combine(lad, "Programs\\nodejs\\node.exe"));
            string appdata = Environment.GetEnvironmentVariable("APPDATA");
            if (!string.IsNullOrEmpty(appdata)) cands.Add(Path.Combine(appdata, "npm\\node.exe"));
        }
        catch { }
        foreach (var c in cands)
        {
            try { if (File.Exists(c)) { nodeExeCache = c; return c; } }
            catch { }
        }
        try
        {
            string tmp = Path.Combine(Path.GetTempPath(), "cyber_node_where_" + Process.GetCurrentProcess().Id + ".txt");
            var psi = new ProcessStartInfo("cmd.exe", "/c where node > \"" + tmp + "\" 2>nul");
            psi.UseShellExecute = false; psi.CreateNoWindow = true; psi.WindowStyle = ProcessWindowStyle.Hidden;
            var p = Process.Start(psi);
            if (p != null)
            {
                if (!p.WaitForExit(5000)) { try { p.Kill(); } catch { } }
                if (File.Exists(tmp))
                {
                    string[] lines = File.ReadAllLines(tmp);
                    foreach (var ln in lines)
                    {
                        string s = ln.Trim();
                        if (s.Length > 3 && s.ToLowerInvariant().EndsWith("node.exe") && File.Exists(s)) { nodeExeCache = s; break; }
                    }
                }
            }
            try { File.Delete(tmp); } catch { }
        }
        catch { }
        if (nodeExeCache == null) nodeExeCache = "";
        return nodeExeCache;
    }
    static ProcessStartInfo NodePsi(string fileName)
    {
        var psi = new ProcessStartInfo(fileName, "src\\index.js");
        psi.WorkingDirectory = Root;
        psi.UseShellExecute = true;                        // 交给 shell 起（独立进程、最小化窗口、不开管道）
        psi.WindowStyle = ProcessWindowStyle.Minimized;
        return psi;
    }

    /// 项目根有没有「启动分身.bat」（用户手动双击它就是实测能起的方式）
    static bool BatExists()
    {
        try { return File.Exists(BatFile); } catch { return false; }
    }

    void DoStartAvatar(bool quiet)
    {
        SampleAvatarState();
        if (avBusy)
        {
            // 升级期间一律不拉起（原来这里会把正在升级的霄当成“没在跑”，又去拉新进程打断升级）
            LogLine("[控制台] 启动霄被拒：" + BusyMsg + "（" + avBusyWhy + "）");
            Warn(BusyMsg + "（data\\selfupgrade.json ongoing=true）");
            return;
        }
        if (avRunning || ProbablyRunningNow())
        {
            string m = SpiritTag() + "已经在运行（PID=" + avStatusPid + "，已运行 " + (avUptime / 60) + " 分钟）。";
            LogLine("[控制台] 启动霄：已在运行 PID=" + avStatusPid +
                (avRunning ? "" : "（status.json 新鲜且该 PID 活着 → 不重复启动）"));
            Notify(m, false);
            return;
        }

        string note = "";
        int oldPid = ReadPidFileInt();
        if (oldPid > 0)
        {
            if (!PidAlive(oldPid))
            {
                try { File.Delete(PidFile); note = "；已清掉过期的 data\\bot.pid（旧 PID " + oldPid + " 已不存在）"; }
                catch { note = "；data\\bot.pid 里的旧 PID " + oldPid + " 已不存在，但删不掉这个文件"; }
            }
            else note = "；data\\bot.pid 里的 PID " + oldPid + " 还活着，新进程可能被单实例锁挡下";
        }
        avStartAt = DateTime.Now;
        avStartQuiet = quiet;
        avStartDone = false;
        avStartResult = "";
        avTried = "";
        ClearWarn();
        // 一次点击 = 最多一种方式（bat 在就只用 bat，没有才退到 node）。绝不换第二种、绝不循环重试。
        avOrder = BuildOrder();
        avTimer.Interval = 2000;               // 每 2 秒轮询一次 status.json
        avTimer.Start();
        BeginTry(avOrder[0], note);
        // 这里不再弹「已发起启动」对话框：进度就显示在顶部状态条（⏳ 正在启动…），
        // 成功→绿字、失败→红字，全程只写 data\panel_log.txt，不弹窗、不重试。
    }

    /// 依次尝试的启动方式：0 = 项目根的「启动分身.bat」（默认，用户手动双击就是这条），1 = node 回退
    static readonly string[] AvHowNames = new string[] {
        "启动分身.bat（cmd /c start，最小化窗口）",
        "node src\\index.js（bat 不存在时的回退）"
    };

    /// 本次启动用哪一种方式——只返回一种（一次点击最多尝试一种方式，绝不循环换着试）
    int[] BuildOrder()
    {
        int pick = BatExists() ? 0 : 1;
        return new int[] { pick };
    }

    /// 用第 idx 种方式启动（不做任何管道/异步输出捕获）
    Process TryLaunch(int idx, out string how, out string err)
    {
        how = AvHowNames[idx]; err = "";
        try
        {
            if (idx == 0)
            {
                // 走用户手动双击的那条路：cmd.exe /c start "" "<项目根>\启动分身.bat"
                // （就是 Process.Start + UseShellExecute=true 打开 启动分身.bat，实测这台机器上只有这样才起得来）
                if (!BatExists()) { err = "找不到 " + BatFile; return null; }
                var psi = new ProcessStartInfo("cmd.exe", "/c start \"\" \"" + BatFile + "\"");
                psi.WorkingDirectory = Root;
                psi.UseShellExecute = true;
                psi.WindowStyle = ProcessWindowStyle.Minimized;
                return Process.Start(psi);
            }
            string exe = NodeExe();
            if (exe == "") { err = "没找到 node.exe"; return null; }
            var psi2 = new ProcessStartInfo(exe, "src\\index.js");
            psi2.WorkingDirectory = Root; psi2.UseShellExecute = true; psi2.WindowStyle = ProcessWindowStyle.Minimized;
            return Process.Start(psi2);
        }
        catch (Exception e) { err = e.Message; return null; }
    }

    void BeginTry(int idx, string note)
    {
        string how, err;
        Process p = TryLaunch(idx, out how, out err);
        avTryIdx = idx;
        avTryAt = DateTime.Now;
        if (p == null)
        {
            // 连进程都没起来 → 立刻收工（只写日志 + 红字，绝不重试、绝不弹窗）
            avStartProc = null; avStartPid = 0; avStartHow = how;
            avTried = avTried + "[方式" + (idx + 1) + " " + how + " 启动失败：" + err + "] ";
            LogLine("[控制台] 启动霄：方式 " + (idx + 1) + "（" + how + "）启动失败：" + err + "（只试这一种，不再重试）");
            avTimer.Stop(); avStartDone = true;
            avStartResult = "自动启动不成功，请双击 启动分身.bat";
            string shortWhy = err == null ? "" : err;
            if (shortWhy.Length > 50) shortWhy = shortWhy.Substring(0, 50) + "…";
            Notify(avStartResult + (shortWhy == "" ? "" : "（" + shortWhy + "）"), true);
            return;
        }
        avStartProc = p;
        avStartPid = 0;
        try { avStartPid = p.Id; } catch { }
        avStartHow = how;
        LogLine("[控制台] 正在启动霄：方式 " + (idx + 1) + "/" + AvHowNames.Length + "（" + how + "），新进程 PID " + avStartPid + note +
            "（本次只用这一种方式，不重试）");
        avOverride = "⏳ 正在启动" + SpiritTag() + "…（" + how + "，PID " + avStartPid + "）";
        UpdateAvatarLabel();
    }

    /// 这次尝试有没有“动静”：霄自己写了 bot.pid，或 status.json 被更新过
    bool AttemptProgressed()
    {
        try
        {
            if (File.Exists(PidFile) && File.GetLastWriteTime(PidFile) >= avTryAt) return true;
            if (File.Exists(StatusFile) && File.GetLastWriteTime(StatusFile) >= avTryAt) return true;
        }
        catch { }
        return false;
    }

    void AvStartTick()
    {
        if (avStartDone) { avTimer.Stop(); return; }
        double el = (DateTime.Now - avStartAt).TotalSeconds;
        SampleAvatarState();
        // 启动途中它自己开始升级了 → 立刻停手（别去打断）
        if (avBusy)
        {
            avTimer.Stop(); avStartDone = true;
            avStartResult = "已放弃启动：" + BusyMsg;
            Warn(BusyMsg + "（data\\selfupgrade.json ongoing=true，已停止本次启动轮询）");
            return;
        }
        if (avRunning)
        {
            avTimer.Stop(); avStartDone = true;
            avOverride = "";
            avStartResult = "已启动 PID=" + avStatusPid + "（" + (int)el + " 秒，启动方式：" + avStartHow + "）";
            if (avatarLastMethod != avTryIdx) { avatarLastMethod = avTryIdx; SaveUiSettings(); }
            ClearWarn();
            LogLine("[控制台] 已启动霄 PID=" + avStatusPid + "（" + avStartHow + "）" + (avStartQuiet ? "（自动拉起）" : ""));
            Notify(avStartResult, false);      // 绿字，不弹窗
            return;
        }
        if (el >= AvWindowSec)
        {
            avTimer.Stop(); avStartDone = true;
            avOverride = "";
            string reason = StartFailReason();
            avStartResult = "自动启动不成功，请双击 启动分身.bat";
            // 失败：只写 data\panel_log.txt + 状态条一行红字；本次只用这一种方式，绝不重试、绝不弹窗
            LogLine("[控制台] 启动霄失败（只用了一种方式：" + avStartHow + "，不再重试）：" + reason);
            Notify(avStartResult, true);
            return;
        }
        bool dead = false;
        try { dead = (avStartProc == null) || avStartProc.HasExited; } catch { dead = true; }
        double tryEl = (DateTime.Now - avTryAt).TotalSeconds;
        bool progressed = AttemptProgressed();
        // 方式 0（bat）是“甩出去就不管”的：cmd 起完就退出，不能拿它的退出当失败，所以只等窗口到点。
        // 方式 1（node）起的进程如果几秒就自己死了，那就没必要再空等，直接报红字。
        if (avTryIdx != 0 && dead && tryEl >= 5.0 && !progressed)
        {
            avTimer.Stop(); avStartDone = true;
            avOverride = "";
            string reason = StartFailReason();
            avStartResult = "自动启动不成功，请双击 启动分身.bat";
            LogLine("[控制台] 启动霄失败（" + avStartHow + " 起的进程已退出，不再重试）：" + reason);
            Notify(avStartResult, true);
            return;
        }
        avOverride = "⏳ 正在启动" + SpiritTag() + "…（已等 " + (int)el + "/" + ((int)AvWindowSec) + " 秒，启动方式：" + avStartHow +
            (progressed ? "，看到霄有动静了，继续等" : "，还没看到新的 status.json") + "）";
        UpdateAvatarLabel();
    }

    string StartFailReason()
    {
        var sb = new StringBuilder();
        bool exited = false; int code = 0;
        try { if (avStartProc != null && avStartProc.HasExited) { exited = true; code = avStartProc.ExitCode; } } catch { }
        if (avStartProc == null) sb.Append("这种方式连进程都没起来");
        else if (exited) sb.Append("这种方式起的进程（PID " + avStartPid + "）已退出，退出码 " + code +
            (code == -1073741502 ? "（0xC0000142 STATUS_DLL_INIT_FAILED：子进程一启动就死了，所以改成走 启动分身.bat）" : ""));
        else sb.Append("这种方式起的进程（PID " + avStartPid + "）还活着但没写出新的 status.json");
        sb.Append("；本次只试了这一种方式（绝不自动重试，请双击 启动分身.bat）");
        if (avTried != "") sb.Append("；已试过：" + avTried.Trim());
        string st = SafeRead(StatusFile);
        DateTime mtime = DateTime.MinValue;
        try { if (File.Exists(StatusFile)) mtime = File.GetLastWriteTime(StatusFile); } catch { }
        if (mtime != DateTime.MinValue)
            sb.Append("；data\\status.json 最后更新时间 " + mtime.ToString("yyyy-MM-dd HH:mm:ss") + "（即 " +
                SecText((DateTime.Now - mtime).TotalSeconds) + "前，里面 PID " +
                JsonNum(st, "pid") + "，uptimeSec " + JsonNum(st, "uptimeSec") + "）");
        else sb.Append("；没有 data\\status.json（从未启动过）");
        int pf = ReadPidFileInt();
        if (pf > 0 && pf != avStartPid && PidAlive(pf)) sb.Append("；单实例锁：data\\bot.pid 里的 PID " + pf + " 仍在运行");
        if (!BatExists()) sb.Append("；项目根没有 启动分身.bat（已回退用 node 直接起）");
        else sb.Append("；起始方式是 " + BatFile);
        if (NodeExe() == "") sb.Append("；PATH 里也找不到 node.exe");
        return sb.ToString();
    }

    // ---------- 停止 ----------
    void DoStopAvatar(bool quiet)
    {
        SampleAvatarState();
        if (avBusy)
        {
            // 升级期间它自己会“杀掉自己再重启”，这时候停/重启都会把升级打断
            LogLine("[控制台] 停止霄被拒：" + BusyMsg + "（" + avBusyWhy + "）");
            Warn(BusyMsg + "（data\\selfupgrade.json ongoing=true）");
            Tell(BusyMsg, quiet);
            return;
        }
        int pf = ReadPidFileInt();
        int sp = TrustedStatusPid();       // 2026-09-26：只有"本次开机 + 现在真的是 node"才算数（防 PID 复用误杀）
        int target = PidAlive(pf) ? pf : (PidAlive(sp) ? sp : 0);
        if (target == 0)
        {
            // 🩸 2026-10-08（爸爸："重启霄按钮是坏的"）实测查明的真相：**"看不见"≠"没在跑"**。
            //   控制台如果是在**受限环境**里被拉起来的（比如被某个带沙箱的工具链起），
            //   Process.GetProcessById 会直接抛「ID 为 N 的进程当前未运行」，WMI 也查不到 →
            //   这里就误判成"没在跑"，还把 bot.pid 删了 —— 而其实她活得好好的
            //   （实测：同一个探针，我的 shell 看得见 250 个进程、她起出来的子进程只看得见 13 个）。
            //   现在多问一句 status.json：里面有 pid 而且**刚刚还在写** → 那是"我看不见"，不是"没在跑"，
            //   于是**不动它、也不删 bot.pid**，并且老实说明白（别谎报"没在跑"）。
            int fresh = FreshStatusPid();
            if (fresh > 0)
            {
                string m2 = "我看不见 " + SpiritTag() + " 的进程（PID " + fresh + "，多半是权限/隔离，我这边的进程列表里没有它）；"
                    + "但 data\\status.json 刚刚还在写 → 它**很可能还活着**，所以我没动它、也没清 bot.pid。"
                    + "要停/重启它，请在能看见它的地方点（比如你自己双击起的控制台）。";
                LogLine("[控制台] 停止霄：看不见 PID " + fresh + "（权限/隔离），但 status.json 刚写过 → 不动它");
                Warn(m2);
                Tell(m2, quiet);
                return;
            }
            try { if (File.Exists(PidFile)) File.Delete(PidFile); } catch { }
            string m = SpiritTag() + "本来就没在跑。" + (pf > 0 ? "（data\\bot.pid 里的 PID " + pf + " 已不存在，是残留，已清掉）" : "");
            LogLine("[控制台] 停止霄：本来就没在跑" + (pf > 0 ? "（清掉残留 bot.pid：" + pf + "）" : ""));
            Tell(m, quiet);
            return;
        }
        if (!AskYes("确定要停止霄吗？\r\n\r\nPID " + target + "\r\n（会直接结束这个进程，正在进行的对话会中断）")) return;
        // 最后一道闸：确认这个 PID 现在真的是 node。不是就一律不动它
        //（2026-09-26 教训：重启后旧 PID 会被系统进程复用，照着旧记录杀就会误杀 WmiPrvSE 之类的系统进程）
        if (!LooksLikeNode(target))
        {
            LogLine("[控制台] 停止霄被拒：PID " + target + " 现在不是 node 进程（多半是 PID 被复用），不动它");
            Warn("拒绝结束 PID " + target + "：它现在不是 node 进程（可能是系统进程复用了这个 PID）。data\\bot.pid 已清掉，请点「启动霄」重新拉起。");
            try { if (File.Exists(PidFile)) File.Delete(PidFile); } catch { }
            return;
        }
        string err = "";
        try { Process.GetProcessById(target).Kill(); }
        catch (Exception e) { err = e.Message; }
        try { if (File.Exists(PidFile)) File.Delete(PidFile); } catch { }
        avOverride = "";
        avLastGrowAt = DateTime.MinValue;      // 立刻让判据失效（不等 60 秒窗口过期）
        SampleAvatarState();
        if (err != "")
        {
            // 失败只写日志 + 红字，不弹窗（弹窗是主人抱怨过的老毛病）
            LogLine("[控制台] 停止霄失败（PID " + target + "）：" + err);
            Warn("停止霄失败（PID " + target + "）：" + err);
            return;
        }
        LogLine("[控制台] 已停止霄 PID=" + target);
        Tell("已停止" + SpiritTag() + "（PID " + target + "）。", quiet);
    }

    // ---------- 重启 ----------
    void DoRestartAvatar()
    {
        SampleAvatarState();
        if (avBusy)
        {
            LogLine("[控制台] 重启霄被拒：" + BusyMsg + "（" + avBusyWhy + "）");
            Warn(BusyMsg + "（data\\selfupgrade.json ongoing=true）");
            Tell(BusyMsg, false);
            return;
        }
        if (!AskYes("确定要重启霄吗？\r\n\r\n会先停止当前进程（PID " + (avStatusPid > 0 ? avStatusPid.ToString() : ReadPidFileInt().ToString()) + "），再重新启动一个。")) return;
        LogLine("[控制台] 重启霄：先停止再启动");
        DoStopAvatar(true);                    // 停止逻辑（这里不再弹确认框）
        Pump(800);
        DoStartAvatar(false);                  // 启动逻辑（会反馈“已启动 PID=xxx / 起不来 + 原因”）
    }

    // ---------- 自动拉起开关 + 侧边栏折叠（data\panel_ui.json）----------
    void LoadUiSettings()
    {
        string js = SafeRead(UiFile);
        // 键名兼容：auto_start_bot / autoStartBot / autostart_avatar（旧版控制台用的就是最后这个）；
        // 读的是哪个键，写回就还用哪个键。默认【true = 自动拉起】——现在走 启动分身.bat 已实测可用。
        string v = Token(js, "auto_start_bot");
        if (v != null) avatarAutoKey = "auto_start_bot";
        else
        {
            v = Token(js, "autoStartBot");
            if (v != null) avatarAutoKey = "autoStartBot";
            else
            {
                v = Token(js, "autostart_avatar");
                if (v != null) avatarAutoKey = "autostart_avatar";
                else { avatarAutoKey = "auto_start_bot"; v = null; }
            }
        }
        avatarAutoRun = (v == null) ? true : (v == "true");    // 默认自动拉起（文件里明写 false 才关）
        avatarLastMethod = Token(js, "last_start_method") == null ? -1 : (int)JsonNum(js, "last_start_method");
        if (avatarLastMethod < 0 || avatarLastMethod >= AvHowNames.Length) avatarLastMethod = -1;
        // 侧边栏折叠状态：默认展开
        string sc = Token(js, "sidebar_collapsed");
        sideCollapsed = (sc == "true");
        // 悬浮球（2026-09-29）：默认开；球的位置也存这儿
        string bl = Token(js, "ball");
        ballEnabled = (bl == null) ? true : (bl == "true");
        ballX = (int)JsonNum(js, "ball_x"); if (ballX <= 0) ballX = -1;
        ballY = (int)JsonNum(js, "ball_y"); if (ballY <= 0) ballY = -1;
    }
    void SaveUiSettings()
    {
        try
        {
            string prev = SafeRead(UiFile);
            string theme = JsonStr(prev, "theme"); if (theme == "") theme = "暗色科技";
            long w = JsonNum(prev, "w"); if (w <= 0) w = 1180;
            long h = JsonNum(prev, "h"); if (h <= 0) h = 740;
            // 写回同一个键（用户文件里是 auto_start_bot 就写 auto_start_bot，是 autostart_avatar 就写 autostart_avatar）
            string key = avatarAutoKey;
            string js = "{\"theme\":\"" + theme.Replace("\\", "\\\\").Replace("\"", "\\\"") + "\",\"w\":" + w +
                ",\"h\":" + h + ",\"" + key + "\":" + (avatarAutoRun ? "true" : "false") +
                ",\"last_start_method\":" + avatarLastMethod +
                ",\"sidebar_collapsed\":" + (sideCollapsed ? "true" : "false") +
                ",\"ball\":" + (ballEnabled ? "true" : "false") +
                ",\"ball_x\":" + ballX + ",\"ball_y\":" + ballY + "}";
            File.WriteAllText(UiFile, js, new UTF8Encoding(false));
        }
        catch (Exception e) { LogLine("[控制台] 写 data\\panel_ui.json 失败：" + e.Message); }
    }

    // ---------- 弹框 / 无头（--uitest2）辅助 ----------
    static void Tell(string msg, bool quiet)
    {
        TLog("MSG: " + msg.Replace("\r\n", " | ").Replace("\n", " | "));
        if (quiet || AutoConfirm) return;
        try { MessageBox.Show(msg, "控制台"); } catch { }
    }
    static bool AskYes(string msg)
    {
        TLog("ASK: " + msg.Replace("\r\n", " | ").Replace("\n", " | "));
        if (AutoConfirm) return true;
        try { return MessageBox.Show(msg, "确认", MessageBoxButtons.YesNo, MessageBoxIcon.Warning) == DialogResult.Yes; }
        catch { return false; }
    }
    static void TLog(string s)
    {
        if (UiTestLog == null) return;
        try { File.AppendAllText(UiTestLog, "[" + DateTime.Now.ToString("HH:mm:ss.fff") + "] " + s + Environment.NewLine, new UTF8Encoding(false)); }
        catch { }
    }

    static decimal Clamp(long v, NumericUpDown n) { if (v < 0) v = 0; if (v > (long)n.Maximum) v = (long)n.Maximum; return v; }
    static string SafeRead(string f) { try { return File.ReadAllText(f, Encoding.UTF8); } catch { return ""; } }
    static string Tail(string f, int n)
    {
        try { if (!File.Exists(f)) return ""; var l = File.ReadAllLines(f, Encoding.UTF8); int s = Math.Max(0, l.Length - n); return string.Join("\r\n", l, s, l.Length - s); }
        catch { return ""; }
    }
    static List<string> TailLines(string f, int n)
    {
        var res = new List<string>();
        try
        {
            if (!File.Exists(f)) return res;
            var l = File.ReadAllLines(f, Encoding.UTF8);
            int s = Math.Max(0, l.Length - n);
            for (int i = s; i < l.Length; i++) if (l[i].Trim() != "") res.Add(l[i]);
            res.Reverse();
        }
        catch { }
        return res;
    }

    // ================= 极简 JSON 取值 =================
    // 🩸 2026-10-16「控制台一直掉」加固：config.json(77KB) / status.json / panel_ui.json / fire_mode.json
    //   的每一次取值都从这两个函数走 —— 所以**在这一处兜住**，等于给所有配置读取都加了 try/catch：
    //   正则在大文件上万一抛，也只让这一个字段读不到，绝不许把整个 UI 拖死（见 RefreshUI 的兜底）。
    static string Token(string json, string key)
    {
        try
        {
            if (string.IsNullOrEmpty(json) || string.IsNullOrEmpty(key)) return null;
            var m = Regex.Match(json, "\"" + Regex.Escape(key) + "\"\\s*:\\s*(\"(?:[^\"\\\\]|\\\\.)*\"|true|false|-?[0-9]+(?:\\.[0-9]+)?)");
            if (!m.Success) return null;
            string v = m.Groups[1].Value;
            if (v.StartsWith("\"")) { v = v.Substring(1, v.Length - 2); v = v.Replace("\\\"", "\"").Replace("\\\\", "\\").Replace("\\n", "\n"); }
            return v;
        }
        catch { return null; }
    }
    static string JsonStr(string json, string key) { var v = Token(json, key); return v == null || v == "true" || v == "false" ? "" : v; }
    // 取第 n 次出现的 key（1 起）——用于同名键（如 deepseek.model 与 local_llm.model）
    static string JsonStrNth(string json, string key, int n)
    {
        try
        {
            if (string.IsNullOrEmpty(json)) return "";
            var ms = Regex.Matches(json, "\"" + Regex.Escape(key) + "\"\\s*:\\s*(\"(?:[^\"\\\\]|\\\\.)*\")");
            if (ms.Count < n) return "";
            string v = ms[n - 1].Groups[1].Value;
            return v.Substring(1, v.Length - 2).Replace("\\\"", "\"").Replace("\\\\", "\\");
        }
        catch { return ""; }
    }
    static bool JsonBool(string json, string key) { var v = Token(json, key); return v == "true"; }
    static long JsonLong(string json, string key) { var v = Token(json, key); long r; return long.TryParse(v, out r) ? r : 0; }
    static long JsonNum(string json, string key) { return JsonLong(json, key); }

    // ---- 更稳一点的 JSON 取值（给新页签的 json 用：会正确跳过字符串里的 { } 和转义引号）----
    /// json[i] 必须是引号；返回配对引号的下标（找不到返回 -1）
    static int SkipString(string s, int i)
    {
        if (s == null || i < 0 || i >= s.Length || s[i] != '"') return -1;
        i++;
        while (i < s.Length)
        {
            char c = s[i];
            if (c == '\\') { i += 2; continue; }
            if (c == '"') return i;
            i++;
        }
        return -1;
    }
    static string UnescapeJson(string s)
    {
        if (s == null || s.IndexOf('\\') < 0) return s == null ? "" : s;
        var sb = new StringBuilder(s.Length);
        for (int i = 0; i < s.Length; i++)
        {
            char c = s[i];
            if (c != '\\') { sb.Append(c); continue; }
            i++;
            if (i >= s.Length) break;
            char n = s[i];
            if (n == 'n') sb.Append('\n');
            else if (n == 'r') sb.Append('\r');
            else if (n == 't') sb.Append('\t');
            else if (n == 'b') sb.Append('\b');
            else if (n == 'f') sb.Append('\f');
            else if (n == 'u')
            {
                if (i + 4 < s.Length)
                {
                    int cp;
                    if (int.TryParse(s.Substring(i + 1, 4), System.Globalization.NumberStyles.HexNumber, null, out cp))
                    { sb.Append((char)cp); i += 4; }
                }
            }
            else sb.Append(n);
        }
        return sb.ToString();
    }
    /// 在一段对象文本里取 "key" 的值（字符串已反转义；数字/布尔原样返回文本）
    static string ObjRaw(string obj, string key)
    {
        if (string.IsNullOrEmpty(obj) || string.IsNullOrEmpty(key)) return "";
        string pat = "\"" + key + "\"";
        int from = 0;
        while (true)
        {
            int k = obj.IndexOf(pat, from, StringComparison.Ordinal);
            if (k < 0) return "";
            int bs = 0, j = k - 1;
            while (j >= 0 && obj[j] == '\\') { bs++; j--; }
            if (bs % 2 == 1) { from = k + pat.Length; continue; }   // 这个引号是被转义的，跳过
            int c = obj.IndexOf(':', k + pat.Length);
            if (c < 0) return "";
            int v = c + 1;
            while (v < obj.Length && char.IsWhiteSpace(obj[v])) v++;
            if (v >= obj.Length) return "";
            if (obj[v] == '"')
            {
                int e = SkipString(obj, v);
                if (e < 0) return "";
                return UnescapeJson(obj.Substring(v + 1, e - v - 1));
            }
            int e2 = v;
            while (e2 < obj.Length && obj[e2] != ',' && obj[e2] != '}' && obj[e2] != ']' && obj[e2] != '\r' && obj[e2] != '\n') e2++;
            return obj.Substring(v, e2 - v).Trim();
        }
    }
    static string ObjStr(string obj, string key) { return ObjRaw(obj, key); }
    static bool ObjBool(string obj, string key) { return ObjRaw(obj, key) == "true"; }
    static long ObjLong(string obj, string key) { long r; return long.TryParse(ObjRaw(obj, key), out r) ? r : 0; }

    /// 抽象出 "key": [ ... ] 里的顶层元素（对象原样返回 "{...}"，字符串元素原样返回 "\"...\""）
    static List<string> JsonArrayItems(string json, string key)
    {
        var res = new List<string>();
        if (string.IsNullOrEmpty(json) || string.IsNullOrEmpty(key)) return res;
        int k = json.IndexOf("\"" + key + "\"", StringComparison.Ordinal);
        if (k < 0) return res;
        int a = json.IndexOf('[', k);
        if (a < 0) return res;
        int i = a + 1;
        while (i < json.Length)
        {
            while (i < json.Length && (char.IsWhiteSpace(json[i]) || json[i] == ',')) i++;
            if (i >= json.Length) break;
            char ch = json[i];
            if (ch == ']') break;
            if (ch == '"')
            {
                int e = SkipString(json, i);
                if (e < 0) break;
                res.Add(json.Substring(i, e - i + 1));
                i = e + 1;
            }
            else if (ch == '{')
            {
                int depth = 0, j = i;
                while (j < json.Length)
                {
                    char d = json[j];
                    if (d == '"') { int e = SkipString(json, j); if (e < 0) { j = json.Length; break; } j = e + 1; continue; }
                    if (d == '{') depth++;
                    else if (d == '}') { depth--; if (depth == 0) { j++; break; } }
                    j++;
                }
                res.Add(json.Substring(i, Math.Max(0, j - i)));
                i = j;
            }
            else i++;
        }
        return res;
    }
    /// 数组元素若是字符串则取出内容
    static string ItemStr(string item)
    {
        if (string.IsNullOrEmpty(item)) return "";
        if (item[0] != '"') return item;
        int e = SkipString(item, 0);
        if (e < 0) return item;
        return UnescapeJson(item.Substring(1, e - 1));
    }

    class G { public string id = "", name = "", nick = "", selfNick = ""; public bool allowed, outed, rules; }
    static List<G> ParseGroups(string json)
    {
        var res = new List<G>();
        if (string.IsNullOrEmpty(json)) return res;
        int gi = json.IndexOf("\"groups\"");
        if (gi < 0) return res;
        int a = json.IndexOf('[', gi); if (a < 0) return res;
        int depth = 0, start = -1;
        for (int i = a; i < json.Length; i++)
        {
            char c = json[i];
            if (c == '{') { depth++; if (depth == 1) start = i; }
            else if (c == '}') { if (depth == 1 && start >= 0) { string obj = json.Substring(start, i - start + 1); var g = new G(); g.id = JsonStr(obj, "group_id"); g.name = JsonStr(obj, "name"); g.nick = JsonStr(obj, "nickname"); g.allowed = JsonBool(obj, "allowed"); g.outed = JsonBool(obj, "outed"); g.rules = JsonBool(obj, "has_rules"); res.Add(g); start = -1; } depth--; }
            else if (c == ']' && depth == 0) break;
        }
        return res;
    }

    // config.json 里 groups 是对象：{ "群号": { allowed, nickname, name ... } }
    static List<G> ParseGroupsFromConfig(string json)
    {
        var res = new List<G>();
        if (string.IsNullOrEmpty(json)) return res;
        int gi = json.IndexOf("\"groups\"");
        if (gi < 0) return res;
        int open = json.IndexOf('{', gi);
        if (open < 0) return res;
        int i = open + 1;
        while (i < json.Length)
        {
            while (i < json.Length && (json[i] == ' ' || json[i] == '\r' || json[i] == '\n' || json[i] == '\t' || json[i] == ',')) i++;
            if (i >= json.Length || json[i] == '}') break;
            if (json[i] != '"') break;
            int keyEnd = json.IndexOf('"', i + 1);
            if (keyEnd < 0) break;
            string id = json.Substring(i + 1, keyEnd - i - 1);
            int colon = json.IndexOf(':', keyEnd);
            if (colon < 0) break;
            int objStart = json.IndexOf('{', colon);
            if (objStart < 0) break;
            int depth = 0, objEnd = -1;
            for (int k = objStart; k < json.Length; k++)
            {
                if (json[k] == '{') depth++;
                else if (json[k] == '}') { depth--; if (depth == 0) { objEnd = k; break; } }
            }
            if (objEnd < 0) break;
            string obj = json.Substring(objStart, objEnd - objStart + 1);
            var g = new G();
            g.id = id; g.name = JsonStr(obj, "name"); g.nick = JsonStr(obj, "nickname");
            g.selfNick = JsonStr(obj, "self_nickname");     // NapCat 自动刷新的"她账号在该群的群名片"
            g.allowed = JsonBool(obj, "allowed"); g.outed = JsonBool(obj, "outed");
            g.rules = JsonStr(obj, "rules_digest") != "" || JsonStr(obj, "rules_text") != "";
            res.Add(g);
            i = objEnd + 1;
        }
        return res;
    }

    // 自检辅助：把页签清单与每个页签里的控件列出来（只在 --dumptabs 时调用，不影响正常使用）
    public static string DumpTabsText(Form f)
    {
        var sb = new StringBuilder();
        TabControl tc = null;
        foreach (Control c in f.Controls) { var t = c as TabControl; if (t != null) tc = t; }
        if (tc == null) return "找不到 TabControl";
        var cc = f as CyberConsole;
        if (cc != null)
        {
            // 顶部「霄控制」条的位置/大小（用来确认 Dock 布局没把页签挤坏）
            sb.AppendLine("AVBAR\tBounds=" + cc.pnlAvatar.Bounds + "\tDock=" + cc.pnlAvatar.Dock + "\tVisible=" + cc.pnlAvatar.Visible);
            sb.AppendLine("TABSBOX\tBounds=" + tc.Bounds);
            // 任务A：页签头已经藏起来，改由左侧侧边栏导航 —— 把侧边栏清单也 dump 出来
            sb.AppendLine("TABHEAD\tAppearance=" + tc.Appearance + "\tSizeMode=" + tc.SizeMode + "\tItemSize=" +
                tc.ItemSize.Width + "x" + tc.ItemSize.Height + "\t页签头可见=否（改由左侧侧边栏切换）");
            sb.AppendLine("SIDEBAR\t折叠=" + cc.sideCollapsed + "\t当前宽=" + cc.pnlSide.Width + "\t展开宽=" + SideWide +
                "\t折叠宽=" + SideNarrow + "\t项数=" + cc.lbSide.Items.Count + "\t选中=" + cc.lbSide.SelectedIndex +
                "\t按钮=" + Flat(cc.btnSideToggle.Text) + "\t页签区高=" + tc.Bounds.Height + "\t键=sidebar_collapsed");
            sb.AppendLine("SIDEBARSTATE\tdata\\panel_ui.json=" + SafeRead(UiFile).Replace("\r", "").Replace("\n", ""));
            for (int i = 0; i < cc.lbSide.Items.Count; i++)
                sb.AppendLine("SIDEITEM\t" + i + "\t短=" + cc.SideShortOf(i) + "\t" + Convert.ToString(cc.lbSide.Items[i]) +
                    "\t选中=" + (cc.lbSide.SelectedIndex == i) +
                    "\t与页签名一致=" + (i < tc.TabPages.Count && Convert.ToString(cc.lbSide.Items[i]) == tc.TabPages[i].Text));
            sb.AppendLine("SIDEITEMCOUNT=" + cc.lbSide.Items.Count);
            sb.AppendLine("AVBTNS\t" + cc.btnAvStart.Text + " / " + cc.btnAvRestart.Text + " / " + cc.btnAvStop.Text +
                "\t自动拉起勾选=" + cc.chkAvAuto.Checked + "\tpanel_ui键=" + cc.avatarAutoKey);
            sb.AppendLine("UUIDATA\t" + SafeRead(UiFile).Replace("\r", "").Replace("\n", "") +
                "\t启动脚本(启动分身.bat)存在=" + BatExists() + "\t" + BatFile);
            cc.SampleAvatarState();
            Pump(1300);              // 隔一秒多再采一次：判据要看 uptimeSec 有没有在涨，采一次看不出来
            cc.SampleAvatarState();
            sb.AppendLine("AVSTATE\t运行中=" + cc.avRunning + "\tPID=" + cc.avStatusPid + "\tuptimeSec=" + cc.avUptime +
                "\tNapCat=" + cc.avNapcat + "\t值守=" + cc.avAvatarActive + "\tstatusAgeSec=" + ((int)cc.avStatusAge) +
                "\t忙碌中=" + cc.avBusy + "\t判据窗口=" + ((int)AvWindowSec) + "秒" +
                "\tbot.pid=" + ReadPidFileInt() + "（活着=" + PidAlive(ReadPidFileInt()) + "）" +
                "\tstatusPid活着=" + cc.avPidAlive);
            sb.AppendLine("AVBUSY\t忙碌中=" + cc.avBusy + "\t依据=" + (cc.avBusyWhy == "" ? "（无）" : cc.avBusyWhy) +
                "\t过期说明=" + (cc.avBusyStale == "" ? "（无）" : cc.avBusyStale));
            sb.AppendLine("AVLINE\t" + cc.lblAvatar.Text.Replace("\r\n", " | "));
            sb.AppendLine("AVWARN\t" + cc.lblAvWarn.Text.Replace("\r\n", " | "));
            sb.AppendLine("AVHINT\t" + cc.avWhy.Replace("\r\n", " | "));
            sb.AppendLine("SPIRIT\t名字=" + (SpiritName == "" ? "（config.json 的 spirit_name 为空）" : SpiritName) + "\t界面标签=" + SpiritTag());
        }
        sb.AppendLine("TABCOUNT=" + tc.TabPages.Count);
        var names = new StringBuilder();
        foreach (TabPage pg in tc.TabPages) { if (names.Length > 0) names.Append("、"); names.Append(pg.Text); }
        sb.AppendLine("TABNAMES=" + names.ToString());
        if (cc != null)
        {
            int n = Math.Min(tc.TabPages.Count, cc.lbSide.Items.Count);
            bool same = tc.TabPages.Count == cc.lbSide.Items.Count;
            for (int i = 0; i < n; i++) if (Convert.ToString(cc.lbSide.Items[i]) != tc.TabPages[i].Text) same = false;
            sb.AppendLine("SIDEMATCH\t侧边栏项数=" + cc.lbSide.Items.Count + "\t页签数=" + tc.TabPages.Count + "\t项数与页签数一致=" + same);

            // 🔥 2026-10-16 火力全开：把设置页那几个开关的**控件真值** dump 出来，
            //   跟 config.json 里的 behavior.fire_mode 一对，就能证明"复选框真的回填了、不是摆设"。
            try
            {
                sb.AppendLine("SETBOX\t" + cc.SettingsBoxForTest()
                    + "\tconfig.json里fire_mode=" + (JsonBool(SafeRead(CfgFile), "fire_mode") ? "true" : "false")
                    + "\t一致=" + (cc.chkFire.Checked == JsonBool(SafeRead(CfgFile), "fire_mode"))
                    + "\t额度行=" + Flat(cc.lblStat.Text).Split('|')[0].Trim());
            }
            catch (Exception e) { sb.AppendLine("SETBOX\t(读取失败: " + e.Message + ")"); }

            // 任务D：记忆页里的「每日总结（按群）」——页内子页签 + 群列表 + 三块内容
            cc.RefreshMemSummary(false);
            sb.AppendLine("MEMSUB\t记忆页内子页签数=" + cc.memSub.TabPages.Count + "\t子页签=" + SubTabNames(cc.memSub) +
                "\t顶层页签数=" + tc.TabPages.Count + "（2026-09-27 去掉「日志」后是 8，未新增顶层页签）");
            sb.AppendLine("MEMOLD\t原有记忆控件父容器=" + (cc.tbGlobalMem.Parent == cc.tabMemOld ? "子页签②「记忆（全局 / 本群）」" : "(异常)") +
                "\t该子页签控件数=" + cc.tabMemOld.Controls.Count +
                "\t全局记忆框=" + (cc.tbGlobalMem != null) + "\t本群记忆框=" + (cc.tbGroupMem != null) +
                "\t本群下拉=" + (cc.cmbMem != null) + "\t追加输入框=" + (cc.tbGAdd != null && cc.tbLAdd != null && cc.tbPerson != null));
            sb.AppendLine("MEMGROUPS\t群列表项数=" + cc.lbSumGroups.Items.Count + "\t选中=" + cc.lbSumGroups.SelectedIndex +
                "\t当前键=" + cc.sumSelKey + "\t群数=" + cc.sumGroupCount + "\t日记份数=" + cc.sumDiaryCount);
            for (int i = 0; i < cc.lbSumGroups.Items.Count; i++)
                sb.AppendLine("MEMGROUP\t" + i + "\t" + Convert.ToString(cc.lbSumGroups.Items[i]) +
                    "\t键=" + (i < cc.sumKeys.Count ? cc.sumKeys[i] : "?"));
            sb.AppendLine("MEMDIARY\t长度=" + cc.tbSumDiary.TextLength + "\t只读=" + cc.tbSumDiary.ReadOnly +
                "\t滚动条=" + cc.tbSumDiary.ScrollBars + "\t字体=" + cc.tbSumDiary.Font.FontFamily.Name +
                "\t前100字=" + Head100(cc.tbSumDiary.Text));
            sb.AppendLine("MEMPEOPLE\t长度=" + cc.tbSumPeople.TextLength + "\t前100字=" + Head100(cc.tbSumPeople.Text));
            sb.AppendLine("MEMTASKS\t长度=" + cc.tbSumTasks.TextLength + "\t前100字=" + Head100(cc.tbSumTasks.Text));
            DateTime memRead = cc.sumReadAt;
            sb.AppendLine("MEMSTAT\t" + Flat(cc.lblSumStat.Text));
            sb.AppendLine("MEMTIMER\t自动重读间隔=" + cc.sumTimer.Interval + "ms\t最后读取=" + memRead.ToString("HH:mm:ss") +
                "\t刷新按钮=" + Flat(cc.btnSumRefresh.Text) + "\t右三块=" + SubTabNames(cc.sumTabs));

            // 记忆页 · 子页签①②（爸爸 2026-09-26 的分类口径：① 每日群记忆 → ② 群友记忆）——仍然是页内子页签
            cc.RefreshMemDaily(true);
            cc.RefreshMemMembers(true);
            sb.AppendLine("ARCSUB\t记忆页内子页签数=" + cc.memSub.TabPages.Count + "\t子页签=" + SubTabNames(cc.memSub) +
                "\t顶层页签数=" + tc.TabPages.Count + "（2026-09-27 去掉「日志」后是 8，未新增顶层页签）");
            sb.AppendLine("M1CTL\t① 群列表=" + (cc.lbDayGroups != null) + "\t日期列表=" + (cc.lbDays != null) +
                "\t每日群记忆框=" + (cc.tbDayDaily != null) + "\t群级长期记忆框=" + (cc.tbDayGroup != null) +
                "\t刷新按钮=" + (cc.btnDayRefresh != null) + "\t状态行=" + (cc.lblDayStat != null) +
                "\t只读=" + (cc.tbDayDaily.ReadOnly && cc.tbDayGroup.ReadOnly));
            sb.AppendLine("M1BOX\t群列表=" + cc.lbDayGroups.Bounds + "\t日期列表=" + cc.lbDays.Bounds +
                "\t每日框=" + cc.tbDayDaily.Bounds + "\t群级长期框=" + cc.tbDayGroup.Bounds);
            sb.AppendLine("M1GROUPS\t项数=" + cc.lbDayGroups.Items.Count + "\t当前键=" + cc.daySelGid +
                "\t群数=" + cc.dayGroupCount + "\t天数合计=" + cc.dayDateCount);
            for (int i = 0; i < cc.lbDayGroups.Items.Count; i++)
                sb.AppendLine("M1GROUP\t" + i + "\t" + Convert.ToString(cc.lbDayGroups.Items[i]) +
                    "\t键=" + (i < cc.dayKeys.Count ? cc.dayKeys[i] : "?"));
            sb.AppendLine("M1DAYS\t项数=" + cc.lbDays.Items.Count + "\t选中=" + cc.lbDays.SelectedIndex + "\t当前日期=" + cc.daySelDate);
            sb.AppendLine("M1DAILY\t长度=" + cc.tbDayDaily.TextLength + "\t前100字=" + Head100(cc.tbDayDaily.Text));
            sb.AppendLine("M1GROUPFILE\t长度=" + cc.tbDayGroup.TextLength + "\t前100字=" + Head100(cc.tbDayGroup.Text));
            sb.AppendLine("M1STAT\t" + Flat(cc.lblDayStat.Text));

            sb.AppendLine("M2CTL\t② 群列表=" + (cc.lbArcGroups != null) + "\t群友清单=" + (cc.lbArcMembers != null) +
                "\t档案框=" + (cc.tbArcDetail != null) + "\t刷新按钮=" + (cc.btnArcRefresh != null) +
                "\t状态行=" + (cc.lblArcStat != null) + "\t只读=" + cc.tbArcDetail.ReadOnly);
            sb.AppendLine("M2BOX\t群列表=" + cc.lbArcGroups.Bounds + "\t群友清单=" + cc.lbArcMembers.Bounds +
                "\t档案框=" + cc.tbArcDetail.Bounds);
            sb.AppendLine("M2GROUPS\t项数=" + cc.lbArcGroups.Items.Count + "\t选中=" + cc.lbArcGroups.SelectedIndex +
                "\t当前键=" + cc.arcSelGid + "\t群数=" + cc.arcGroupCount + "\t群友总数=" + cc.arcMemberCount);
            for (int i = 0; i < cc.lbArcGroups.Items.Count; i++)
                sb.AppendLine("M2GROUP\t" + i + "\t" + Convert.ToString(cc.lbArcGroups.Items[i]) +
                    "\t键=" + (i < cc.arcKeys.Count ? cc.arcKeys[i] : "?"));
            sb.AppendLine("M2MEMBERS\t项数=" + cc.lbArcMembers.Items.Count + "\t选中=" + cc.lbArcMembers.SelectedIndex);
            sb.AppendLine("M2DETAIL\t长度=" + cc.tbArcDetail.TextLength + "\t前100字=" + Head100(cc.tbArcDetail.Text));
            sb.AppendLine("M2STAT\t" + Flat(cc.lblArcStat.Text));
            DateTime arcReadDump = cc.arcReadAt;
            DateTime dayReadDump = cc.dayReadAt;
            sb.AppendLine("ARCTIMER\t自动重读间隔=" + cc.sumTimer.Interval + "ms\t① 最后读取=" + dayReadDump.ToString("HH:mm:ss") +
                "\t② 最后读取=" + arcReadDump.ToString("HH:mm:ss"));
            // ② 记忆（全局/本群）现在读的是新结构文件（找不到才退回老文件名）
            sb.AppendLine("MEMOLDFILE\t全局=" + (File.Exists(Path.Combine(Data, "persona\\global.md")) ? "global.md" : (File.Exists(Path.Combine(Data, "persona\\memory.md")) ? "memory.md（还没迁移）" : "(都没有)")) +
                "\t全局框长度=" + cc.tbGlobalMem.TextLength + "\t本群框长度=" + cc.tbGroupMem.TextLength);
        }
        foreach (TabPage pg in tc.TabPages)
        {
            sb.AppendLine("TAB\t" + pg.Text + "\tcontrols=" + pg.Controls.Count);
            foreach (Control c in pg.Controls)
            {
                string txt = c.Text == null ? "" : c.Text.Replace("\r\n", " | ").Replace("\n", " | ");
                if (txt.Length > 200) txt = txt.Substring(0, 200) + "…";
                sb.AppendLine("    " + c.GetType().Name + "\t" + txt);
            }
        }
        return sb.ToString();
    }

    // 自检辅助：真的把窗口显示出来、切到两个新页签，把运行状态写成报告
    // （只在 --uitest 时调用，正常双击运行完全不走这里）
    static void Pump(int ms)
    {
        var end = DateTime.Now.AddMilliseconds(ms);
        while (DateTime.Now < end) { Application.DoEvents(); System.Threading.Thread.Sleep(50); }
    }
    public static void RunUiTest(CyberConsole f, string outPath)
    {
        var sb = new StringBuilder();
        try
        {
            Pump(2000);
            sb.AppendLine("TABS=" + f.tabs.TabPages.Count + " 初始选中=" + f.tabs.SelectedTab.Text);
            f.tabs.SelectedIndex = 6;                 // openCodex（2026-09-27 去掉「日志」页签后，索引整体前移一位）
            Pump(11000);                              // 等 5 秒定时器跑一轮（会自动采集一次）
            sb.AppendLine("选中 openCodex：SelectedTab=" + f.tabs.SelectedTab.Text
                + "  浏览器Visible=" + f.wbOcx.Visible
                + "  句柄已建=" + f.wbOcx.IsHandleCreated
                + "  Url=" + (f.wbOcx.Url == null ? "(null)" : f.wbOcx.Url.ToString())
                + "  提示面板可见=" + f.pnlOcxHint.Visible
                + "  导航待完成=" + f.ocxNavPending);
            sb.AppendLine("  状态条=" + f.lblOcxStat.Text.Replace("\r\n", " | "));
            sb.AppendLine("  提示文字=" + f.lblOcxHint.Text.Replace("\r\n", " | "));
            sb.AppendLine("  logs框=" + f.tbOcxLogs.Text.Replace("\r\n", " | "));
            sb.AppendLine("  启动代理按钮数=" + CountBtns(f.tabOcx, "启动代理"));
            f.tabs.SelectedIndex = 7;                 // 自我迭代（2026-09-27 去掉「日志」页签后：8 → 7）
            Pump(11000);
            sb.AppendLine("选中 自我迭代：SelectedTab=" + f.tabs.SelectedTab.Text
                + "  历史行=" + f.dgvSuHist.Rows.Count + "  备份行=" + f.dgvSuBak.Rows.Count);
            sb.AppendLine("  状态=" + f.lblSuStat.Text.Replace("\r\n", " | "));
            if (f.dgvSuHist.Rows.Count > 0)
                sb.AppendLine("  历史第一行=" + f.dgvSuHist.Rows[0].Cells[0].Value + " / "
                    + f.dgvSuHist.Rows[0].Cells[1].Value + " / " + f.dgvSuHist.Rows[0].Cells[2].Value);
            sb.AppendLine("  回滚按钮数=" + CountBtns(f.tabSu, "回滚"));
            sb.AppendLine("  panel_cmd 指令文件=" + CmdFile);
        }
        catch (Exception e) { sb.AppendLine("UITEST 异常: " + e); }
        try { File.WriteAllText(outPath, sb.ToString(), new UTF8Encoding(false)); } catch { }
    }
    // 自检辅助：真的显示窗口 → 点「停止霄」→ 点「启动霄」→ 点「重启霄」，
    // 把每一步真实检测到的状态变化写进报告文件（只在 --uitest2 时调用）
    public static void RunUiTest2(CyberConsole f, string outPath)
    {
        AutoConfirm = true;                 // 确认框自动 Yes（否则无头跑会卡在对话框上）
        UiTestLog = outPath;
        DateTime t0 = DateTime.Now;
        SetupWatchdog(outPath, 240);        // 兜底：万一卡在 spawn 上，也别把 exe 永远挂在后台

        UW(outPath, "=== UITEST2 开始 " + t0.ToString("yyyy-MM-dd HH:mm:ss") + " ===");
        UW(outPath, "顶部条 Bounds=" + f.pnlAvatar.Bounds + "  Dock=" + f.pnlAvatar.Dock + "  页签区 Bounds=" + f.tabs.Bounds);
        UW(outPath, "页签数=" + f.tabs.TabPages.Count + "  页签=" + TabNames(f));
        UW(outPath, "按钮：" + f.btnAvStart.Text + " / " + f.btnAvRestart.Text + " / " + f.btnAvStop.Text +
            "    自动拉起勾选=" + f.chkAvAuto.Checked + "    panel_ui.json=" + SafeRead(UiFile).Replace("\r", "").Replace("\n", ""));

        // 进程创建能力探针：确认“winexe 能不能起子进程”本身（用来区分是环境限制还是 node 的问题）
        string probe = Path.Combine(Data, "tmp\\spawn_probe.txt");
        try { if (File.Exists(probe)) File.Delete(probe); } catch { }
        string perr = "";
        try
        {
            var psiA = new ProcessStartInfo("cmd.exe", "/c echo probe > \"" + probe + "\"");
            psiA.UseShellExecute = false; psiA.CreateNoWindow = true; psiA.WindowStyle = ProcessWindowStyle.Hidden;
            Process.Start(psiA);
        }
        catch (Exception e) { perr = e.Message; }
        Pump(1500);
        UW(outPath, "探针A（UseShellExecute=false + CreateNoWindow，cmd 写文件）：文件出现=" + File.Exists(probe) + (perr == "" ? "" : " 异常=" + perr));
        try { if (File.Exists(probe)) File.Delete(probe); } catch { }
        perr = "";
        try
        {
            var psiB = new ProcessStartInfo("cmd.exe", "/c echo probe > \"" + probe + "\"");
            psiB.UseShellExecute = true; psiB.WindowStyle = ProcessWindowStyle.Minimized;
            Process.Start(psiB);
        }
        catch (Exception e) { perr = e.Message; }
        Pump(1500);
        UW(outPath, "探针B（UseShellExecute=true + 最小化窗口，cmd 写文件）：文件出现=" + File.Exists(probe) + (perr == "" ? "" : " 异常=" + perr));
        try { if (File.Exists(probe)) File.Delete(probe); } catch { }

        Pump(1500);
        f.SampleAvatarState();
        UW(outPath, "[t=2.5s] 状态行=" + Flat(f.lblAvatar.Text));
        UW(outPath, "[t=2.5s] 采样：运行中=" + f.avRunning + " PID=" + f.avStatusPid + " uptimeSec=" + f.avUptime +
            " status.json年龄=" + (int)f.avStatusAge + "s NapCat=" + f.avNapcat + " 值守=" + f.avAvatarActive);
        UW(outPath, "[t=2.5s] 总览页 lblStat=" + Flat(f.lblStat.Text));

        // ---- ① 等“控制台启动时自动拉起”这一轮跑完（如果触发了）----
        DateTime wEnd = DateTime.Now.AddSeconds(45);
        while (!f.avStartDone && DateTime.Now < wEnd) Pump(1000);
        UW(outPath, "自动拉起：autoStartTried=" + f.autoStartTried + " 结束=" + f.avStartDone + " 结果=" + f.avStartResult);
        f.SampleAvatarState();
        UW(outPath, "自动拉起后：运行中=" + f.avRunning + " PID=" + f.avStatusPid);

        // ---- ② 停止 ----
        UW(outPath, "=== 点击「停止霄」===");
        UW(outPath, "点击前：bot.pid=" + ReadPidFileInt() + "（活着=" + PidAlive(ReadPidFileInt()) + "） status.json PID=" +
            (int)JsonNum(SafeRead(StatusFile), "pid") + " mtime=" + MtimeText() + " 运行判据=" + f.avRunning);
        f.btnAvStop.PerformClick();
        Pump(1500);
        f.SampleAvatarState();
        int stPid = (int)JsonNum(SafeRead(StatusFile), "pid");
        UW(outPath, "停止后：bot.pid存在=" + File.Exists(PidFile) + " status.json PID=" + stPid +
            "（活着=" + PidAlive(stPid) + "） 运行判据=" + f.avRunning + " 状态行=" + Flat(f.lblAvatar.Text));
        string mt1 = MtimeText();
        Pump(6000);
        string mt2 = MtimeText();
        f.SampleAvatarState();
        UW(outPath, "停止后静置 6 秒：status.json mtime " + mt1 + " → " + mt2 +
            "（应相同＝确实停了） 运行判据=" + f.avRunning + " 状态行=" + Flat(f.lblAvatar.Text));

        // ---- ③ 启动 ----
        UW(outPath, "=== 点击「启动霄」===");
        f.btnAvStart.PerformClick();
        Pump(500);
        UW(outPath, "点击后 0.5s：状态行=" + Flat(f.lblAvatar.Text));
        DateTime sEnd = DateTime.Now.AddSeconds(40);
        while (!f.avStartDone && DateTime.Now < sEnd)
        {
            Pump(1000);
            UW(outPath, "  轮询中 t=" + (int)(DateTime.Now - t0).TotalSeconds + "s: " + Flat(f.lblAvatar.Text));
        }
        f.SampleAvatarState();
        int newPid = (int)JsonNum(SafeRead(StatusFile), "pid");
        UW(outPath, "启动结果=" + f.avStartResult);
        UW(outPath, "启动后：运行判据=" + f.avRunning + " status.json PID=" + newPid + " uptimeSec=" + f.avUptime +
            " status.json mtime=" + MtimeText() + " bot.pid=" + ReadPidFileInt());
        UW(outPath, "启动后状态行=" + Flat(f.lblAvatar.Text));
        UW(outPath, "总览页 lblStat=" + Flat(f.lblStat.Text));

        // ---- ④ 重启 ----
        UW(outPath, "=== 点击「重启霄」===");
        f.btnAvRestart.PerformClick();
        DateTime rEnd = DateTime.Now.AddSeconds(45);
        while (!f.avStartDone && DateTime.Now < rEnd)
        {
            Pump(1000);
            UW(outPath, "  重启轮询 t=" + (int)(DateTime.Now - t0).TotalSeconds + "s: " + Flat(f.lblAvatar.Text));
        }
        f.SampleAvatarState();
        UW(outPath, "重启结果=" + f.avStartResult + " 运行判据=" + f.avRunning + " 新 PID=" + f.avStatusPid +
            " uptimeSec=" + f.avUptime + " bot.pid=" + ReadPidFileInt());

        UW(outPath, "panel_log.txt 末尾：" + Environment.NewLine + Tail(LogFile, 8));
        UW(outPath, "=== UITEST2 结束 " + DateTime.Now.ToString("HH:mm:ss") + "，用时 " + (int)(DateTime.Now - t0).TotalSeconds + " 秒 ===");
        UiTestDone = true;
    }

    // 自检辅助：非破坏性检查（不动霄）——页签/顶部条/自动拉起开关写盘/当前状态
    public static void RunUiTest3(CyberConsole f, string outPath)
    {
        AutoConfirm = true;
        UiTestLog = outPath;
        UW(outPath, "=== UITEST3（非破坏性自检）开始 " + DateTime.Now.ToString("yyyy-MM-dd HH:mm:ss") + " ===");
        UW(outPath, "页签数=" + f.tabs.TabPages.Count + "  页签=" + TabNames(f));
        UW(outPath, "顶部条 Bounds=" + f.pnlAvatar.Bounds + "  页签区 Bounds=" + f.tabs.Bounds);
        UW(outPath, "按钮=" + f.btnAvStart.Text + " / " + f.btnAvRestart.Text + " / " + f.btnAvStop.Text);

        bool before = f.chkAvAuto.Checked;
        f.chkAvAuto.Checked = !before; Pump(500);
        UW(outPath, "自动拉起开关写盘：设为 " + (!before) + " → data\\panel_ui.json=" + Flat(SafeRead(UiFile)));
        f.chkAvAuto.Checked = before; Pump(500);
        UW(outPath, "自动拉起开关还原：设为 " + before + " → data\\panel_ui.json=" + Flat(SafeRead(UiFile)));

        Pump(2500);
        f.SampleAvatarState();
        UW(outPath, "状态行=" + Flat(f.lblAvatar.Text));
        UW(outPath, "采样：运行中=" + f.avRunning + " PID=" + f.avStatusPid + " uptimeSec=" + f.avUptime +
            " NapCat=" + f.avNapcat + " 值守=" + f.avAvatarActive);
        UW(outPath, "总览页 lblStat=" + Flat(f.lblStat.Text));
        UW(outPath, "panel_log.txt 末尾：" + Environment.NewLine + Tail(LogFile, 5));
        UW(outPath, "=== UITEST3 结束 " + DateTime.Now.ToString("HH:mm:ss") + " ===");
    }

    // 自检辅助：只验证「启动霄」的 3~30 秒轮询与成功回报
    // （霄由外部进程在轮询窗口内启动；用来验证“起来了 PID=xxx”这条路径）
    public static void RunUiTest4(CyberConsole f, string outPath)
    {
        AutoConfirm = true;
        UiTestLog = outPath;
        SetupWatchdog(outPath, 150);
        UW(outPath, "=== UITEST4（验证启动轮询/成功回报）开始 " + DateTime.Now.ToString("yyyy-MM-dd HH:mm:ss") + " ===");
        Pump(4000);
        f.SampleAvatarState();
        UW(outPath, "点击前：运行中=" + f.avRunning + " PID=" + f.avStatusPid + " bot.pid=" + ReadPidFileInt() +
            " 自动拉起勾选=" + f.chkAvAuto.Checked);
        UW(outPath, "=== 点击「启动霄」===");
        f.btnAvStart.PerformClick();
        DateTime end = DateTime.Now.AddSeconds(40);
        while (!f.avStartDone && DateTime.Now < end)
        {
            Pump(1000);
            UW(outPath, "  轮询: " + Flat(f.lblAvatar.Text));
        }
        f.SampleAvatarState();
        UW(outPath, "启动结果=" + f.avStartResult);
        UW(outPath, "启动后：运行判据=" + f.avRunning + " PID=" + f.avStatusPid + " uptimeSec=" + f.avUptime +
            " bot.pid=" + ReadPidFileInt() + " status.json mtime=" + MtimeText());
        UW(outPath, "总览页 lblStat=" + Flat(f.lblStat.Text));
        UW(outPath, "panel_log.txt 末尾：" + Environment.NewLine + Tail(LogFile, 6));
        UW(outPath, "=== UITEST4 结束 " + DateTime.Now.ToString("HH:mm:ss") + " ===");
        UiTestDone = true;
    }

    // 自检辅助：任务D —— 「记忆」页的「每日总结（按群）」验证。
    // 非破坏性：只读 data\persona\ 的文本文件，不碰霄、不弹窗、不写任何数据文件（只写报告文件）。
    public static void RunUiTest6(CyberConsole f, string outPath)
    {
        AutoConfirm = true;
        UiTestLog = outPath;
        SetupWatchdog(outPath, 180);
        var sb = new StringBuilder();
        try
        {
            Pump(2500);
            sb.AppendLine("=== UITEST6（记忆页 · 每日总结（按群），非破坏性只读）开始 " + DateTime.Now.ToString("yyyy-MM-dd HH:mm:ss") + " ===");

            // ① 顶层页签必须还是 9 个，且名称与原来一致
            string[] want = new string[] { "总览", "群管理", "对话", "消息流", "记忆", "设置", "openCodex", "自我迭代" };
            var got = new List<string>();
            foreach (TabPage p in f.tabs.TabPages) got.Add(p.Text);
            bool same = got.Count == want.Length;
            for (int i = 0; i < got.Count && i < want.Length; i++) if (got[i] != want[i]) same = false;
            sb.AppendLine("TABCOUNT=" + f.tabs.TabPages.Count + "（期望 8：指令台换成「对话」，任务记录合进对话页）");
            sb.AppendLine("TABNAMES=" + string.Join("、", got.ToArray()));
            sb.AppendLine("TABNAMES_MATCH=" + same + "（与期望的 8 个页签名完全一致）");
            sb.AppendLine("SIDEBAR_ITEMS=" + f.lbSide.Items.Count + "（期望 8）  侧边栏第 5 项=" +
                (f.lbSide.Items.Count > 4 ? Convert.ToString(f.lbSide.Items[4]) : "(无)"));

            // ② 记忆页结构：页内子页签 + 原有控件一个不少
            sb.AppendLine("MEM_SUBTABS=" + SubTabNames(f.memSub) + "（页内子页签，不是顶层页签）");
            sb.AppendLine("MEM_OLD_PAGE\t控件数=" + f.tabMemOld.Controls.Count +
                "\t全局记忆框父容器在子页签②=" + (f.tbGlobalMem.Parent == f.tabMemOld) +
                "\t本群记忆框父容器在子页签②=" + (f.tbGroupMem.Parent == f.tabMemOld) +
                "\t本群下拉父容器在子页签②=" + (f.cmbMem.Parent == f.tabMemOld));
            sb.AppendLine("MEM_NEW_PAGE\t页内直接子控件数=" + f.tabMemSum.Controls.Count +
                "（底栏 Panel + 主体 Panel）\t群列表在页内=" + IsInPage(f.lbSumGroups, f.tabMemSum) +
                "\t刷新按钮在页内=" + IsInPage(f.btnSumRefresh, f.tabMemSum) +
                "\t状态行在页内=" + IsInPage(f.lblSumStat, f.tabMemSum) +
                "\t三块在页内=" + IsInPage(f.sumTabs, f.tabMemSum) +
                "\t三个文本框在页内=" + (IsInPage(f.tbSumDiary, f.tabMemSum) && IsInPage(f.tbSumPeople, f.tabMemSum) && IsInPage(f.tbSumTasks, f.tabMemSum)) +
                "\t定时器=" + f.sumTimer.Interval + "ms");

            // 进到「记忆」页、停在「③ 每日总结（按群）」子页签（① 每日群记忆 / ② 群友记忆 在 ⑤b 单独验）
            f.tabs.SelectedIndex = 4;
            f.memSub.SelectedIndex = 2;
            Pump(1200);

            // ②b 真实布局几何（沙箱里看不到窗口，只好把每一层的真实 Bounds 写出来核对）
            sb.AppendLine("--- 布局几何（母容器内 Bounds）---");
            sb.AppendLine("  窗体 ClientSize=" + f.ClientSize + "  侧边栏宽=" + f.pnlSide.Width + "  页签区=" + f.tabs.Bounds);
            sb.AppendLine("  记忆页=" + f.tabs.TabPages[4].Bounds + "  子页签控件=" + f.memSub.Bounds);
            sb.AppendLine("  子页签①每日总结=" + f.tabMemSum.Bounds + "  子页签②记忆=" + f.tabMemOld.Bounds);
            sb.AppendLine("  群列表=" + f.lbSumGroups.Bounds + "  🔄刷新=" + f.btnSumRefresh.Bounds + "  状态行=" + f.lblSumStat.Bounds);
            sb.AppendLine("  右三块=" + f.sumTabs.Bounds + "  三个页=" + f.sumTabs.TabPages[0].Bounds + " / " +
                f.sumTabs.TabPages[1].Bounds + " / " + f.sumTabs.TabPages[2].Bounds);
            sb.AppendLine("  日记框 Bounds=" + f.tbSumDiary.Bounds + "（ClientSize " + f.tbSumDiary.ClientSize + "）" +
                "  熟人备忘框 Bounds=" + f.tbSumPeople.Bounds + "（ClientSize " + f.tbSumPeople.ClientSize + "）" +
                "  任务履历框 Bounds=" + f.tbSumTasks.Bounds + "（ClientSize " + f.tbSumTasks.ClientSize + "）");
            sb.AppendLine("  子页签②里的原有控件（坐标应与原来一字不差）：");
            foreach (Control c in f.tabMemOld.Controls)
                sb.AppendLine("    " + c.GetType().Name + "\t" + c.Bounds + "\t" + Flat(c.Text));

            // ③ 群列表：项数 = 期望群数 + 1（「全部 / 概览」）
            var expect = ExpectPersonaGroups();
            var items = new List<string>();
            for (int i = 0; i < f.lbSumGroups.Items.Count; i++) items.Add(Convert.ToString(f.lbSumGroups.Items[i]));
            sb.AppendLine("MEM_LIST_COUNT=" + items.Count + "  期望群号数=" + expect.Count + "  +1（全部 / 概览）= " + (expect.Count + 1) +
                "  → 一致=" + (items.Count == expect.Count + 1));
            sb.AppendLine("  期望群号（独立复算：文件名 + 日记正文）=" + string.Join("、", expect.ToArray()));
            for (int i = 0; i < items.Count; i++)
                sb.AppendLine("  列表项" + i + "：" + items[i] + "   键=" + (i < f.sumKeys.Count ? f.sumKeys[i] : "?"));

            // ④ 「全部 / 概览」：最近 7 天日记、按日期倒序
            SelectSumGroup(f, SumAllKey);
            Pump(900);
            sb.AppendLine("--- 全部 / 概览（键 " + f.sumSelKey + "）---");
            sb.AppendLine("  日记框前100字=" + Head100(f.tbSumDiary.Text));
            var seenDates = DatesInText(f.tbSumDiary.Text);
            bool desc = true;
            for (int i = 1; i < seenDates.Count; i++) if (string.CompareOrdinal(seenDates[i - 1], seenDates[i]) <= 0) desc = false;
            sb.AppendLine("  概览里出现的日期（按出现顺序）=" + string.Join("、", seenDates.ToArray()) +
                "  份数=" + seenDates.Count + "（期望 ≤7）  按日期倒序=" + desc);
            sb.AppendLine("  熟人备忘前100字=" + Head100(f.tbSumPeople.Text));
            sb.AppendLine("  任务履历前100字=" + Head100(f.tbSumTasks.Text));

            // ⑤ 逐个群：切群后三块内容必须真的是那个群对应文件的内容
            sb.AppendLine("--- 逐个群：切群 → 三块内容比对 ---");
            foreach (string gid in expect)
            {
                int idx = f.sumKeys.IndexOf(gid);
                if (idx < 0)
                {
                    sb.AppendLine("群 " + gid + "：群列表里找不到 ✘");
                    continue;
                }
                f.lbSumGroups.SelectedIndex = idx;
                Pump(700);
                string d = f.tbSumDiary.Text, p = f.tbSumPeople.Text, t = f.tbSumTasks.Text;
                // 2026-09-26：熟人备忘搬到 groups\<群号>\people.md（老文件名也认）
                string pf = Path.Combine(GroupDirOf(gid), "people.md");
                if (!File.Exists(pf)) pf = Path.Combine(PersonaDir(), "people_" + gid + ".md");
                string tf = Path.Combine(PersonaDir(), "tasks_" + gid + ".md");
                string wantP = SafeRead(pf), wantT = SafeRead(tf);
                bool pOk = wantP.Trim() == "" ? (p.IndexOf(Path.GetFileName(pf), StringComparison.Ordinal) >= 0)
                                              : (Norm(p).IndexOf(Norm(wantP), StringComparison.Ordinal) >= 0);
                bool tOk = wantT.Trim() == "" ? (t.IndexOf(Path.GetFileName(tf), StringComparison.Ordinal) >= 0)
                                              : (Norm(t).IndexOf(Norm(wantT), StringComparison.Ordinal) >= 0);
                string dHit = DiaryHitForGroup(gid);
                bool dOk = dHit == "" ? (d.IndexOf("群 " + gid, StringComparison.Ordinal) >= 0 || d.IndexOf("整篇日记", StringComparison.Ordinal) >= 0)
                                      : (Norm(d).IndexOf(Norm(dHit), StringComparison.Ordinal) >= 0);
                sb.AppendLine("群 " + gid + "（列表项" + idx + "：" + Convert.ToString(f.lbSumGroups.Items[idx]) + "）  当前键=" + f.sumSelKey);
                sb.AppendLine("  每日总结前100字=" + Head100(d));
                sb.AppendLine("     ← 判据：diary_*.md 里本群专属行=" + (dHit == "" ? "(没有，走整篇回退)" : Head100(dHit)) + "  命中=" + dOk);
                sb.AppendLine("  熟人备忘前100字=" + Head100(p));
                sb.AppendLine("     ← 文件 " + pf + " 存在=" + File.Exists(pf) + "  内容字数=" + wantP.Length + "  内容命中=" + pOk);
                sb.AppendLine("  任务履历前100字=" + Head100(t));
                sb.AppendLine("     ← 文件 " + tf + " 存在=" + File.Exists(tf) + "  内容字数=" + wantT.Length + "  内容命中=" + tOk);
            }

            // ⑤b 记忆页 · 子页签①②（爸爸 2026-09-26 的分类口径：① 每日群记忆 → ② 群友记忆）
            sb.AppendLine("");
            sb.AppendLine("--- 子页签①「每日群记忆」/ ②「群友记忆」（爸爸 2026-09-26 的分类口径）---");
            sb.AppendLine("MEM_SUBTABNAMES=" + SubTabNames(f.memSub) + "（页内 " + f.memSub.TabPages.Count + " 个子页签；顶层仍是 " + f.tabs.TabPages.Count + " 个）");
            sb.AppendLine("子页签①名称=" + f.memSub.TabPages[0].Text + "（必须是「① 每日群记忆」）  子页签②名称=" + f.memSub.TabPages[1].Text + "（必须是「② 群友记忆」）");

            // ---- ① 每日群记忆 ----
            f.memSub.SelectedIndex = 0;
            Pump(500);
            f.RefreshMemDaily(true);
            Pump(600);
            sb.AppendLine("① 控件：群列表=" + (f.lbDayGroups != null) + " 日期列表=" + (f.lbDays != null) +
                " 每日群记忆框=" + (f.tbDayDaily != null) + " 群级长期记忆框=" + (f.tbDayGroup != null) +
                " 刷新=" + Flat(f.btnDayRefresh.Text));
            sb.AppendLine("① 只读性：每日框=" + f.tbDayDaily.ReadOnly + " 群级长期框=" + f.tbDayGroup.ReadOnly);
            sb.AppendLine("① 布局：群列表=" + f.lbDayGroups.Bounds + " 日期列表=" + f.lbDays.Bounds +
                " 每日框=" + f.tbDayDaily.Bounds + " 群级长期框=" + f.tbDayGroup.Bounds);
            sb.AppendLine("① 群列表项数=" + f.lbDayGroups.Items.Count + "  当前=" + f.daySelGid);
            for (int i = 0; i < f.lbDayGroups.Items.Count; i++)
                sb.AppendLine("  M1群项" + i + "：" + Convert.ToString(f.lbDayGroups.Items[i]) + "   键=" + (i < f.dayKeys.Count ? f.dayKeys[i] : "?"));
            sb.AppendLine("① 日期列表项数=" + f.lbDays.Items.Count + "  当前日期=" + f.daySelDate);
            sb.AppendLine("① 每日群记忆框前100字=" + Head100(f.tbDayDaily.Text));
            sb.AppendLine("① 群级长期记忆框前100字=" + Head100(f.tbDayGroup.Text));
            sb.AppendLine("① 状态行=" + Flat(f.lblDayStat.Text));

            // 选测试假群 999900001（临时数据）→ ① 必须看到那一天的 daily_<日期>.md
            const string FakeGid = "999900001";
            int di = f.dayKeys.IndexOf(FakeGid);
            if (di < 0)
            {
                sb.AppendLine("⚠ ① 群列表里没有测试假群 " + FakeGid + "（data\\persona\\groups\\" + FakeGid + "\\ 不存在？）");
            }
            else
            {
                f.lbDayGroups.SelectedIndex = di;
                Pump(800);
                sb.AppendLine("① 选中假群 " + FakeGid + " 后：当前键=" + f.daySelGid +
                    "  日期列表项数=" + f.lbDays.Items.Count + "  当前日期=" + f.daySelDate +
                    "  每日群记忆框长度=" + f.tbDayDaily.TextLength);
                for (int i = 0; i < f.lbDays.Items.Count; i++)
                    sb.AppendLine("  M1日期" + i + "：" + Convert.ToString(f.lbDays.Items[i]));
                if (f.daySelDate != "")
                {
                    string df = DailyPathOf(FakeGid, f.daySelDate);
                    string wantD = SafeRead(df);
                    sb.AppendLine("  每日群记忆框前100字=" + Head100(f.tbDayDaily.Text));
                    sb.AppendLine("  ← 独立复算：文件 " + df + " 存在=" + File.Exists(df) + " 内容字数=" + wantD.Length +
                        "  内容命中=" + (wantD.Trim() != "" && Norm(f.tbDayDaily.Text).IndexOf(Norm(wantD), StringComparison.Ordinal) >= 0));
                    sb.AppendLine("  ← 分类判据：里面有「今天群里发生了什么」=" + (f.tbDayDaily.Text.IndexOf("今天群里发生了什么", StringComparison.Ordinal) >= 0) +
                        " / 「今天每个人在群里怎么样」=" + (f.tbDayDaily.Text.IndexOf("今天每个人在群里怎么样", StringComparison.Ordinal) >= 0) +
                        "（① 该有的三段）");
                }
                string gf = Path.Combine(GroupDirOf(FakeGid), "group.md");
                sb.AppendLine("  群级长期记忆框前100字=" + Head100(f.tbDayGroup.Text) +
                    "  ← 文件 " + gf + " 存在=" + File.Exists(gf));
                int dDs0 = f.dayDailySets, dGs0 = f.dayGroupSets;
                DateTime dRead0 = f.dayReadAt;
                Pump(11000);
                DateTime dReadNow = f.dayReadAt;
                sb.AppendLine("  等 11 秒：最后读取 " + dRead0.ToString("HH:mm:ss") + " → " + dReadNow.ToString("HH:mm:ss") +
                    "（自动重读=" + (dReadNow > dRead0) + "）");
                sb.AppendLine("  这 11 秒里控件赋值次数：每日 " + (f.dayDailySets - dDs0) + "、群级长期 " + (f.dayGroupSets - dGs0) +
                    "（都=0 → 内容没变就没碰控件，正在看的位置不会被顶掉）");
            }

            // ---- ② 群友记忆 ----
            f.memSub.SelectedIndex = 1;
            Pump(500);
            f.RefreshMemMembers(true);
            Pump(600);
            sb.AppendLine("② 控件：群列表=" + (f.lbArcGroups != null) + " 群友清单=" + (f.lbArcMembers != null) +
                " 档案框=" + (f.tbArcDetail != null) + " 刷新=" + Flat(f.btnArcRefresh.Text));
            sb.AppendLine("② 只读性：档案框只读=" + f.tbArcDetail.ReadOnly + " 群列表只读(不可编辑)=" + (f.lbArcGroups.SelectedIndex >= -1));
            sb.AppendLine("② 布局：群列表=" + f.lbArcGroups.Bounds + " 群友清单=" + f.lbArcMembers.Bounds +
                " 档案框=" + f.tbArcDetail.Bounds);
            sb.AppendLine("② 群列表项数=" + f.lbArcGroups.Items.Count + "（期望 = 群数 + 1 个「全部 / 概览」）  当前=" + f.arcSelGid);
            for (int i = 0; i < f.lbArcGroups.Items.Count; i++)
                sb.AppendLine("  M2群项" + i + "：" + Convert.ToString(f.lbArcGroups.Items[i]) + "   键=" + (i < f.arcKeys.Count ? f.arcKeys[i] : "?"));
            sb.AppendLine("② 档案框前100字（全部/概览）=" + Head100(f.tbArcDetail.Text));

            int fi = f.arcKeys.IndexOf(FakeGid);
            if (fi < 0)
            {
                sb.AppendLine("⚠ ② 群列表里没有测试假群 " + FakeGid);
            }
            else
            {
                f.lbArcGroups.SelectedIndex = fi;
                Pump(800);
                sb.AppendLine("② 选中假群 " + FakeGid + " 后：当前键=" + f.arcSelGid +
                    "  群友清单项数=" + f.lbArcMembers.Items.Count);
                for (int i = 0; i < f.lbArcMembers.Items.Count; i++)
                    sb.AppendLine("  M2群友" + i + "：" + Convert.ToString(f.lbArcMembers.Items[i]) +
                        "   键=" + (i < f.arcMemberKeys.Count ? f.arcMemberKeys[i] : "?"));
                if (f.lbArcMembers.Items.Count == 0)
                {
                    sb.AppendLine("⚠ 这个群的群友清单是空的（people.md 或 <QQ>.md 没读到）");
                }
                else
                {
                    // 点第 1 个群友 → 右边必须显示他的**完整档案**
                    string key0 = f.arcMemberKeys[0];
                    string[] kp = key0.Split('|');
                    string qq0 = kp.Length > 1 ? kp[1] : "";
                    f.lbArcMembers.SelectedIndex = 0;
                    Pump(800);
                    string df = Path.Combine(GroupDirOf(FakeGid), qq0 + ".md");
                    string wantArc = SafeRead(df);
                    sb.AppendLine("点第 1 个群友（键=" + key0 + "）后：arcSelQq=" + f.arcSelQq);
                    sb.AppendLine("  档案框前100字=" + Head100(f.tbArcDetail.Text));
                    sb.AppendLine("  档案框长度=" + f.tbArcDetail.TextLength + " 行数=" + f.tbArcDetail.Lines.Length);
                    sb.AppendLine("  ← 独立复算：文件 " + df + " 存在=" + File.Exists(df) + " 内容字数=" + wantArc.Length +
                        "  内容命中=" + (wantArc.Trim() != "" && Norm(f.tbArcDetail.Text).IndexOf(Norm(wantArc), StringComparison.Ordinal) >= 0));
                    sb.AppendLine("  ← 完整档案判据：档案文件共 " + wantArc.Split('\n').Length + " 行（别处那张表里他只占一行）");
                    // 点第 2 个群友 → 内容必须真的换成另一个人的
                    if (f.lbArcMembers.Items.Count > 1)
                    {
                        string before = f.tbArcDetail.Text;
                        string key1 = f.arcMemberKeys[1];
                        f.lbArcMembers.SelectedIndex = 1;
                        Pump(800);
                        string qq1 = key1.Split('|').Length > 1 ? key1.Split('|')[1] : "";
                        sb.AppendLine("点第 2 个群友（键=" + key1 + "）后：arcSelQq=" + f.arcSelQq +
                            "  内容换掉了=" + (f.tbArcDetail.Text != before));
                        sb.AppendLine("  档案框前100字=" + Head100(f.tbArcDetail.Text));
                        string df1 = Path.Combine(GroupDirOf(FakeGid), qq1 + ".md");
                        string wantArc1 = SafeRead(df1);
                        sb.AppendLine("  ← 文件 " + df1 + " 存在=" + File.Exists(df1) +
                            "  内容命中=" + (wantArc1.Trim() != "" && Norm(f.tbArcDetail.Text).IndexOf(Norm(wantArc1), StringComparison.Ordinal) >= 0));
                    }
                    // 自动重读不打断滚动：等 11 秒看赋值次数
                    int arcDs0 = f.arcDetailSets;
                    DateTime arcRead0 = f.arcReadAt;
                    Pump(11000);
                    DateTime arcReadNow = f.arcReadAt;
                    sb.AppendLine("  等 11 秒（跨越一个 10 秒定时器）：最后读取 " + arcRead0.ToString("HH:mm:ss") + " → " + arcReadNow.ToString("HH:mm:ss") +
                        "（自动重读=" + (arcReadNow > arcRead0) + "）");
                    sb.AppendLine("  这 11 秒里控件赋值次数：档案 " + (f.arcDetailSets - arcDs0) +
                        "（=0 → 内容没变就没碰控件，正在看的位置不会被顶掉）");
                    sb.AppendLine("  滚存-还原累计次数=" + f.arcScrollKeeps);
                }
            }
            sb.AppendLine("M1STAT=" + Flat(f.lblDayStat.Text));
            sb.AppendLine("M2STAT=" + Flat(f.lblArcStat.Text));
            f.memSub.SelectedIndex = 2;      // 回到子页签③（每日总结），后面的用例接着跑
            Pump(400);

            // ⑥ 10 秒自动重读 + 滚动位置不被顶回顶部
            //    （用内容较长的「熟人备忘」框：WordWrap=false 的长文本才真的滚得动，日记框那份内容可能一屏就装下了）
            SelectSumGroup(f, SumAllKey);
            Pump(800);
            TextBox pbox = f.tbSumPeople;
            f.sumTabs.SelectedIndex = 1;
            Pump(500);
            // 用标准 API 把视图滚下去（先把光标放到正文中段再 ScrollToCaret；不用 EM_LINESCROLL，避免消息语义差异）
            pbox.SelectionStart = Math.Max(0, pbox.TextLength / 2);
            pbox.SelectionLength = 0;
            pbox.ScrollToCaret();
            Pump(500);
            int lineBefore = FirstVisibleLine(pbox);
            DateTime readBefore = f.sumReadAt;
            string txtBefore = pbox.Text;
            int dSets0 = f.sumDiarySets, pSets0 = f.sumPeopleSets, tSets0 = f.sumTasksSets;
            sb.AppendLine("--- 自动重读 / 滚动保持（熟人备忘框·全部 / 概览，共 " + txtBefore.Length + " 字 / " + pbox.Lines.Length + " 行）---");
            sb.AppendLine("  控件状态：句柄已建=" + pbox.IsHandleCreated + "  控件可见=" + pbox.Visible + "  客户区=" + pbox.ClientSize +
                "  窗体可见=" + f.Visible + "  窗体尺寸=" + f.Size +
                "  文本末字符屏幕位置Y=" + pbox.GetPositionFromCharIndex(Math.Max(0, pbox.TextLength - 1)).Y + "px");
            sb.AppendLine("  先把视图滚到第 " + lineBefore + " 行可见，等 12 秒（跨越一次 10 秒定时器）…");
            Pump(12000);
            int lineAfter = FirstVisibleLine(pbox);
            DateTime readAfter = f.sumReadAt;
            sb.AppendLine("  等待后：最后读取时间 " + readBefore.ToString("HH:mm:ss") + " → " + readAfter.ToString("HH:mm:ss") +
                "（10 秒自动重读确实跑了=" + (readAfter > readBefore) + "，间隔=" + f.sumTimer.Interval + "ms）");
            sb.AppendLine("  这 12 秒里三块控件的文本赋值次数：日记 " + (f.sumDiarySets - dSets0) + "、熟人备忘 " + (f.sumPeopleSets - pSets0) +
                "、任务履历 " + (f.sumTasksSets - tSets0) + "（都=0 → 内容没变就没碰控件，滚动/选中不可能被重置）");
            sb.AppendLine("  首行可见行号 " + lineBefore + " → " + lineAfter + "  文本是否一字未变=" + (txtBefore == pbox.Text));
            sb.AppendLine("  探针复核：滚到顶部再放到中段再读行号 —— " + ScrollProbeRound(pbox));
            TextBox oldtb = f.tbGroupMem;      // 旧控件做对照（原来就在用、主人看得到的那两个记忆框）
            sb.AppendLine("  度量对照（旧控件＝原「本群专属记忆」框 " + oldtb.Bounds + "）：旧框 行数=" + oldtb.Lines.Length +
                " 末字符所在行=" + oldtb.GetLineFromCharIndex(Math.Max(0, oldtb.TextLength - 1)) +
                " 末字符Y=" + oldtb.GetPositionFromCharIndex(Math.Max(0, oldtb.TextLength - 1)).Y +
                "   ／  新框 行数=" + pbox.Lines.Length + " 末字符所在行=" + pbox.GetLineFromCharIndex(Math.Max(0, pbox.TextLength - 1)) +
                " 第60行首字符Y=" + pbox.GetPositionFromCharIndex(Math.Max(0, pbox.GetFirstCharIndexFromLine(60))).Y +
                " 末字符Y=" + pbox.GetPositionFromCharIndex(Math.Max(0, pbox.TextLength - 1)).Y);
            sb.AppendLine("  （说明：本沙箱会话里窗口不做合成绘制，" + (lineBefore == 0 ? "EM_GETFIRSTVISIBLELINE 一直是 0，视图滚动探针在这里量不出来" : "视图滚动探针量到了行号") +
                "；真正的保证是上面那条「内容没变就不重新赋值」，加上内容变了时的「存行号→赋值→还原」来回。累计存-还原次数=" + f.sumScrollKeeps + "）");
            sb.AppendLine("  滚动条=" + pbox.ScrollBars + "  只读=" + pbox.ReadOnly + "  等宽字体=" + pbox.Font.FontFamily.Name);
            sb.AppendLine("  日记框：滚动条=" + f.tbSumDiary.ScrollBars + "  只读=" + f.tbSumDiary.ReadOnly +
                "  等宽字体=" + f.tbSumDiary.Font.FontFamily.Name + "  行数=" + f.tbSumDiary.Lines.Length);
            f.sumTabs.SelectedIndex = 0;
            Pump(300);

            // ⑦ 选中保护：焦点在框里、且有一段选中时，刷新绝不把文本换掉（用户的选中不会被抢走）
            SelectSumGroup(f, SumAllKey);
            Pump(600);
            try { f.Activate(); } catch { }
            Pump(300);
            pbox.Focus();
            pbox.SelectionStart = 10;
            pbox.SelectionLength = 50;
            Pump(200);
            int pSets1 = f.sumPeopleSets;
            string keepTxt = pbox.Text;
            SelectSumGroup(f, "999900001");            // 这一步内容确实变了（换个群）
            Pump(600);
            sb.AppendLine("--- 选中保护 ---");
            bool canFocus = pbox.Focused;
            sb.AppendLine("  焦点在框上=" + canFocus + "  有选中=" + (pbox.SelectionLength > 0));
            sb.AppendLine("  切到群 999900001（内容确实变了）后：熟人备忘框赋值次数 " + pSets1 + " → " + f.sumPeopleSets +
                "  文本被换掉了=" + (keepTxt != pbox.Text) +
                (canFocus ? "（焦点+选中期间应当为 False）" : "（本沙箱拿不到焦点，所以这里本来就该换）"));
            if (!canFocus)
                sb.AppendLine("  ⚠ 这个沙箱会话里窗口拿不到焦点（Form.Activate / Control.Focus 都无效），" +
                    "所以「焦点在框里且有选中 → 本轮先不换、等下一轮」这条分支没被真实触发；代码就在 SetMonoText 里，主人真机上在框里拖选时才会走到。");
            sb.AppendLine("  同时三块里的另两块照常刷新：日记 " + f.sumDiarySets + "、任务履历 " + f.sumTasksSets + "（当前选中群=" + f.sumSelKey + "）");
            pbox.SelectionLength = 0;
            SelectSumGroup(f, SumAllKey);
            Pump(700);
            sb.AppendLine("  取消选中后再切回「全部 / 概览」：熟人备忘框赋值次数=" + f.sumPeopleSets +
                "（这时才换=" + (f.sumPeopleSets > pSets1) + "）  当前选中群=" + f.sumSelKey);

            // ⑧ 🔄 刷新按钮
            DateTime beforeClick = f.sumReadAt;
            Pump(1100);
            f.btnSumRefresh.PerformClick();
            Pump(600);
            DateTime afterClick = f.sumReadAt;
            sb.AppendLine("🔄 刷新按钮：" + Flat(f.btnSumRefresh.Text) + "  点击后最后读取 " + beforeClick.ToString("HH:mm:ss") +
                " → " + afterClick.ToString("HH:mm:ss") + "（有更新=" + (afterClick > beforeClick) + "）");
            sb.AppendLine("状态行=" + Flat(f.lblSumStat.Text));

            // ⑧ 非破坏性：确认没弹窗、没动霄、data\console_crash.log 没新增
            sb.AppendLine("弹窗计数：MSG(MessageBox)=" + CountIn(outPath, "MSG: ") + "  ASK(确认框)=" + CountIn(outPath, "ASK: ") + "（都应为 0）");
            string crash = Path.Combine(Data, "console_crash.log");
            sb.AppendLine("data\\console_crash.log 存在=" + File.Exists(crash) + "  最后写入=" + CrashLogTime(crash));
            sb.AppendLine("data\\panel_ui.json=" + Flat(SafeRead(UiFile)));
            sb.AppendLine("panel_log.txt 末尾：" + Environment.NewLine + Tail(LogFile, 5));
            sb.AppendLine("=== UITEST6 结束 " + DateTime.Now.ToString("HH:mm:ss") + " ===");
        }
        catch (Exception e) { sb.AppendLine("UITEST6 异常：" + e); }
        try { File.WriteAllText(outPath, sb.ToString(), new UTF8Encoding(false)); } catch { }
        UiTestDone = true;
    }

    static void SelectSumGroup(CyberConsole f, string key)
    {
        try
        {
            int i = f.sumKeys.IndexOf(key);
            if (i >= 0) f.lbSumGroups.SelectedIndex = i;
        }
        catch { }
    }
    /// 控件是不是（递归）长在某个页面里
    static bool IsInPage(Control c, Control page)
    {
        try
        {
            while (c != null) { if (c == page) return true; c = c.Parent; }
        }
        catch { }
        return false;
    }
    /// 自检用：独立复算「data\persona\ 里出现过的群号」（新结构目录 + 文件名 + 日记正文），不依赖界面状态
    static List<string> ExpectPersonaGroups()
    {
        var ids = new List<string>();
        try
        {
            string gdir = GroupsRoot();
            if (Directory.Exists(gdir))
                foreach (string d in Directory.GetDirectories(gdir))
                {
                    string g = Path.GetFileName(d);
                    if ((Regex.IsMatch(g, @"^\d{4,}$") || g == "dm") && !ids.Contains(g)) ids.Add(g);
                }
            string dir = PersonaDir();
            if (!Directory.Exists(dir)) { ids.Sort(StringComparer.Ordinal); return ids; }
            foreach (string f in Directory.GetFiles(dir, "*.md"))
            {
                var m = Regex.Match(Path.GetFileName(f), @"^(?:people|tasks|memory)_([A-Za-z0-9._-]+)\.md$");
                if (!m.Success) continue;
                string g = m.Groups[1].Value;
                if (g == "dm" || Regex.IsMatch(g, @"^\d{5,12}$")) { if (!ids.Contains(g)) ids.Add(g); }
            }
            foreach (string date in DiaryDatesDesc())
            {
                string txt = SafeRead(DiaryPath(date));
                AddMatches(ids, txt, @"群\s*[:：]?\s*(\d{5,12})");
                AddMatches(ids, txt, @"【\s*(\d{5,12})\s*】");
            }
        }
        catch { }
        ids.Sort(StringComparer.Ordinal);
        return ids;
    }
    /// 自检用：在 diary_*.md 里找一行"明显属于这个群"的正文（用来核对抽出的分节是不是真的）
    static string DiaryHitForGroup(string gid)
    {
        try
        {
            foreach (string date in DiaryDatesDesc())
            {
                string[] lines = SafeRead(DiaryPath(date)).Replace("\r\n", "\n").Split('\n');
                bool inSection = false;
                foreach (string raw in lines)
                {
                    string line = raw.Trim();
                    if (line == "") continue;
                    if (Regex.IsMatch(line, @"^\s*#{1,6}\s"))
                    {
                        inSection = Regex.IsMatch(line, @"群\s*[:：]?\s*" + gid + @"(?![\d])");
                        continue;
                    }
                    if (gid == "dm")
                    {
                        // 私聊的任务摘要行没有群号标记："> 📋 今天我真正做过的活：…"
                        if (Regex.IsMatch(line, @"^>\s*(?:📋|📌)") && line.IndexOf("[群", StringComparison.Ordinal) < 0) return line;
                        continue;
                    }
                    if (!inSection) continue;
                    if (Regex.IsMatch(line, @"^\s*>")) continue;              // 元信息/引用行不算
                    if (line.Length >= 12) return line;
                }
            }
        }
        catch { }
        return "";
    }
    static List<string> DatesInText(string s)
    {
        var res = new List<string>();
        try
        {
            foreach (Match m in Regex.Matches(s == null ? "" : s, @"(\d{4}-\d{2}-\d{2})"))
                if (!res.Contains(m.Groups[1].Value)) res.Add(m.Groups[1].Value);
        }
        catch { }
        return res;
    }
    static string Norm(string s) { return s == null ? "" : s.Replace("\r\n", "\n").Replace("\r", "\n").Trim(); }
    /// 自检探针：滚到顶部 → 放到中段 ScrollToCaret → 读首行可见行号（返回可读的一段说明）
    static string ScrollProbeRound(TextBox tb)
    {
        try
        {
            tb.SelectionStart = 0; tb.SelectionLength = 0; tb.ScrollToCaret();
            Pump(200);
            int atTop = FirstVisibleLine(tb);
            tb.SelectionStart = Math.Max(0, tb.TextLength / 2); tb.SelectionLength = 0; tb.ScrollToCaret();
            Pump(200);
            int mid = FirstVisibleLine(tb);
            return ("顶部=" + atTop + " → 中段=" + mid + "（能滚动=" + (mid > atTop) + "）");
        }
        catch (Exception e) { return "取不到（" + e.Message + "）"; }
    }
    static string CrashLogTime(string f)
    {
        try { return File.Exists(f) ? File.GetLastWriteTime(f).ToString("yyyy-MM-dd HH:mm:ss") : "(没有这个文件)"; }
        catch { return "(读不到)"; }
    }

    // 自检辅助：任务A 的左侧侧边栏（点击切换页面 / 反向同步 / 折叠展开 / 写盘），不碰霄
    public static void RunUiTest5(CyberConsole f, string outPath)
    {
        AutoConfirm = true;
        UiTestLog = outPath;
        UW(outPath, "=== UITEST5（左侧侧边栏自检，非破坏性）开始 " + DateTime.Now.ToString("yyyy-MM-dd HH:mm:ss") + " ===");
        Pump(2000);
        UW(outPath, "窗口标题=" + f.Text + "  窗口尺寸=" + f.Size + "  客户区=" + f.ClientSize);
        UW(outPath, "顶部「霄控制」条（原样不动）：Bounds=" + f.pnlAvatar.Bounds + " Dock=" + f.pnlAvatar.Dock);
        UW(outPath, "  状态行=" + Flat(f.lblAvatar.Text));
        UW(outPath, "  红/绿字行=" + Flat(f.lblAvWarn.Text));
        UW(outPath, "  按钮=" + f.btnAvStart.Text + " / " + f.btnAvRestart.Text + " / " + f.btnAvStop.Text +
            "    自动拉起勾选=" + f.chkAvAuto.Checked);
        UW(outPath, "页签数=" + f.tabs.TabPages.Count + "  页签=" + TabNames(f));
        UW(outPath, "页签头已隐藏：Appearance=" + f.tabs.Appearance + " SizeMode=" + f.tabs.SizeMode + " ItemSize=" + f.tabs.ItemSize);
        UW(outPath, "侧边栏：项数=" + f.lbSide.Items.Count + " 选中=" + f.lbSide.SelectedIndex + " 宽=" + f.pnlSide.Width +
            " 页签区Bounds=" + f.tabs.Bounds + " 按钮=" + Flat(f.btnSideToggle.Text));
        for (int i = 0; i < f.lbSide.Items.Count; i++)
            UW(outPath, "  侧边栏项 " + i + "：" + Convert.ToString(f.lbSide.Items[i]) + "（折叠时显示「" + f.SideShortOf(i) + "」）");

        // 外观自证：把侧边栏/☰按钮/每一项的真实矩形（屏幕坐标）与实际画上去的颜色写进报告
        f.lbSide.Refresh();
        Pump(300);
        UW(outPath, "外观：皮肤主题=" + Skin.ThemeName + "  主色=" + ColorText(Skin.AccentColor) + "  侧边栏底色=" + ColorText(Skin.BgColor) +
            "  卡片色=" + ColorText(Skin.CardColor) + "  文字色=" + ColorText(Skin.TextColor));
        UW(outPath, "  侧边栏面板屏幕矩形=" + RectText(f.pnlSide) + "  ☰按钮屏幕矩形=" + RectText(f.btnSideToggle) +
            "  列表屏幕矩形=" + RectText(f.lbSide));
        for (int i = 0; i < f.lbSide.Items.Count; i++)
            UW(outPath, "  项" + i + " 列表内矩形=" + f.lbSide.GetItemRectangle(i) + " → 屏幕矩形=" +
                f.lbSide.RectangleToScreen(f.lbSide.GetItemRectangle(i)) + (f.lbSide.SelectedIndex == i ? "（当前选中）" : ""));
        UW(outPath, "  选中项实际画上去的颜色：底=" + ColorText(f.sideLastBack) + " 字=" + ColorText(f.sideLastFore) +
            "  → 底色是否等于皮肤主色=" + (f.sideLastBack == Skin.AccentColor));

        // ① 点侧边栏第 4 项 → 右侧内容应切到「消息流」（用 Focus 模拟真人点：列表有焦点才算用户操作）
        UW(outPath, "=== 点侧边栏「消息流」(序号3) ===");
        f.lbSide.Focus();
        Pump(200);
        f.lbSide.SelectedIndex = 3; Pump(800);
        UW(outPath, "结果：侧边栏选中=" + f.lbSide.SelectedIndex + "  tabs.SelectedIndex=" + f.tabs.SelectedIndex +
            "  tabs.SelectedTab=" + (f.tabs.SelectedTab == null ? "(null)" : f.tabs.SelectedTab.Text) +
            "  切到消息流=" + (f.tabs.SelectedTab != null && f.tabs.SelectedTab.Text == "消息流"));
        // ② 反向同步：代码里切页签（如群管理页「看该群消息」就是 tabs.SelectedIndex=3，--uitest 也一样）→ 侧边栏跟着高亮
        f.tabs.SelectedIndex = 7;   // 现在索引 7 = 自我迭代（原来是 8）
        UW(outPath, "设完立刻：tabs.SelectedIndex=" + f.tabs.SelectedIndex + " 侧边栏选中=" + f.lbSide.SelectedIndex);
        for (int k = 0; k < 6; k++)
        {
            Pump(200);
            UW(outPath, "  +" + ((k + 1) * 200) + "ms：tabs.SelectedIndex=" + f.tabs.SelectedIndex +
                " 页签=" + (f.tabs.SelectedTab == null ? "(null)" : f.tabs.SelectedTab.Text) +
                " 侧边栏选中=" + f.lbSide.SelectedIndex + " 侧边栏项数=" + f.lbSide.Items.Count);
        }
        UW(outPath, "反向同步：代码设 tabs.SelectedIndex=7 → 侧边栏选中=" + f.lbSide.SelectedIndex + "（应为 7=自我迭代） 页签=" +
            (f.tabs.SelectedTab == null ? "(null)" : f.tabs.SelectedTab.Text));
        f.tabs.SelectedIndex = 0; Pump(600);

        // ③ 折叠 / 展开 + 写盘（下次打开保持）
        UW(outPath, "=== 点顶部「☰」→ 折叠 ===");
        bool before = f.sideCollapsed;
        f.btnSideToggle.PerformClick(); Pump(900);
        UW(outPath, "折叠后：sideCollapsed=" + f.sideCollapsed + " 侧边栏宽=" + f.pnlSide.Width +
            " 按钮=" + Flat(f.btnSideToggle.Text) + " 页签区Bounds=" + f.tabs.Bounds);
        UW(outPath, "data\\panel_ui.json=" + Flat(SafeRead(UiFile)));
        UW(outPath, "文件里的 sidebar_collapsed=" + Token(SafeRead(UiFile), "sidebar_collapsed"));
        UW(outPath, "=== 再点一次「☰」→ 展开 ===");
        f.btnSideToggle.PerformClick(); Pump(900);
        UW(outPath, "展开后：sideCollapsed=" + f.sideCollapsed + " 侧边栏宽=" + f.pnlSide.Width +
            " 按钮=" + Flat(f.btnSideToggle.Text) + " 页签区Bounds=" + f.tabs.Bounds);
        UW(outPath, "data\\panel_ui.json=" + Flat(SafeRead(UiFile)));
        UW(outPath, "文件里的 sidebar_collapsed=" + Token(SafeRead(UiFile), "sidebar_collapsed"));
        if (f.sideCollapsed != before)
        {
            UW(outPath, "还原初始折叠状态=" + before);
            f.btnSideToggle.PerformClick(); Pump(600);
        }

        // ④ 启动按钮的安全检查（霄正在跑 → 走「已在运行」分支，不起任何新进程、不弹窗）
        int[] ord = f.BuildOrder();
        UW(outPath, "=== 启动方式自检（不真启动）===");
        UW(outPath, "启动分身.bat 存在=" + BatExists() + "  本次启动方式数=" + ord.Length + "（1 = 一次点击最多只试一种）  方式=" +
            AvHowNames[ord[0]] + "  记录的上次成功方式=" + f.avatarLastMethod);
        f.SampleAvatarState();
        int pidBefore = f.avStatusPid;
        UW(outPath, "=== 点「" + f.btnAvStart.Text + "」（霄已在跑，应当只回显“已经在运行”，不弹窗、不起新进程）===");
        f.btnAvStart.PerformClick();
        Pump(2500);
        f.SampleAvatarState();
        UW(outPath, "点击后：状态行=" + Flat(f.lblAvatar.Text));
        UW(outPath, "点击后：状态条最后一行=" + Flat(f.lblAvWarn.Text) + "（绿字=" + (!f.avNoticeIsError) + "）");
        UW(outPath, "点击后：avStartDone=" + f.avStartDone + "  avStartResult=" + (f.avStartResult == "" ? "(空)" : f.avStartResult) +
            "  PID 前=" + pidBefore + " 后=" + f.avStatusPid + "（不变=没起新进程）");
        UW(outPath, "弹窗计数：MSG(MessageBox)= " + CountIn(outPath, "MSG: ") + "  ASK(确认框)= " + CountIn(outPath, "ASK: ") + "（都应为 0）");
        UW(outPath, "panel_log.txt 末尾：" + Environment.NewLine + Tail(LogFile, 6));
        UW(outPath, "=== UITEST5 结束 " + DateTime.Now.ToString("HH:mm:ss") + " ===");
    }

    /// <summary>
    /// UITEST7（2026-10-08 爸爸："对话每次都要拉到底 / 消息流也有类似问题"）——
    /// 验证两件事，**不联网、不碰霄、不动真实对话记录**（用的是 data\console_chat_uitest7 这个临时目录）：
    ///   ① 对话页：新消息来时"本来就贴底才自动跟"；而且**滚得到底**（以前差一截，得自己再拉）；
    ///      翻上去看历史时**绝不被拽走**（并且飘出「↓ 最新」）；
    ///   ② 消息流：没新消息时**一条控件都不动**（不再每 2 秒清空重填、把你顶回顶部）。
    /// </summary>
    public static void RunUiTest7(CyberConsole f, string outPath)
    {
        AutoConfirm = true;
        UiTestLog = outPath;
        SetupWatchdog(outPath, 120);
        UW(outPath, "=== UITEST7（对话/消息流的滚动，非破坏性）开始 " + DateTime.Now.ToString("yyyy-MM-dd HH:mm:ss") + " ===");

        // ---- 造一份**临时**对话记录（本进程只认这个目录，绝不动 data\console_chat 里真实的那份）----
        string dir = Path.Combine(Data, "console_chat_uitest7");
        try { if (Directory.Exists(dir)) Directory.Delete(dir, true); } catch { }
        try { Directory.CreateDirectory(dir); } catch { }
        f.SetConsoleChatDirForTest(dir);
        long baseT = 1791400000000L;
        var sb = new StringBuilder();
        for (int i = 0; i < 40; i++)
        {
            sb.Append("{\"t\":").Append(baseT + i * 60000)
              .Append(",\"who\":\"").Append(i % 2 == 0 ? "me" : "xiao")
              .Append("\",\"kind\":\"chat\",\"text\":\"第 ").Append(i + 1)
              .Append(" 条测试消息 —— 这一行故意写长一点，好把内容高度撑起来，滚动才看得出来。\"}").Append("\r\n");
        }
        File.WriteAllText(Path.Combine(dir, "inbox.jsonl"), sb.ToString(), new UTF8Encoding(false));
        File.WriteAllText(Path.Combine(dir, "outbox.jsonl"), "", new UTF8Encoding(false));

        // ---- 切到对话页，让它真渲染一次 ----
        f.SwitchChatViewForTest("chat");
        f.RenderChatForTest();
        Pump(1200);
        UW(outPath, "初始：消息卡片=" + f.ChatMsgControlsForTest() + "  " + f.ChatScrollInfo());
        int pos0 = f.ChatScrollPosForTest();
        int contentH = 0;
        try
        {
            foreach (Control c in f.ChatPanel().Controls) contentH = Math.Max(contentH, c.Bottom);
        }
        catch { }
        int viewH = 0;
        try { viewH = f.ChatPanel().ClientSize.Height; } catch { }
        bool atBottom0 = f.ChatAtBottomNow();
        UW(outPath, "初始：pos=" + pos0 + " 内容高=" + contentH + " 视口高=" + viewH + " 贴底=" + atBottom0 + " stick=" + f.ChatStickForTest());
        UW(outPath, "★ 断言1 一开始就贴在底部（滚到底了）=" + atBottom0 + "  [pos+视口=" + (pos0 + viewH) + " 内容=" + contentH + "]");

        // ---- 追加 5 条新消息 → 应该跟着最新一条走 ----
        for (int i = 40; i < 45; i++)
        {
            File.AppendAllText(Path.Combine(dir, "inbox.jsonl"),
                "{\"t\":" + (baseT + i * 60000) + ",\"who\":\"me\",\"kind\":\"chat\",\"text\":\"新来的第 " + (i + 1) + " 条：霄你看看这个。\"}\r\n",
                new UTF8Encoding(false));
        }
        f.RenderChatForTest();
        Pump(1500);
        int pos1 = f.ChatScrollPosForTest();
        UW(outPath, "加了 5 条：卡片=" + f.ChatMsgControlsForTest() + " pos=" + pos1 + " 贴底=" + f.ChatAtBottomNow() + " stick=" + f.ChatStickForTest());
        UW(outPath, "★ 断言2 贴底时新消息来了会自动往下跟（pos 变大）=" + (pos1 > pos0) + "（" + pos0 + " → " + pos1 + "）");
        UW(outPath, "★ 断言3 跟完之后仍然贴底=" + f.ChatAtBottomNow());

        // ---- 模拟"用户往上翻" → 再来新消息不许把他拽回去 ----
        f.ChatUserScrollUpForTest(Math.Max(0, pos1 - 400));
        Pump(400);
        int posUp = f.ChatScrollPosForTest();
        bool stickUp = f.ChatStickForTest();
        UW(outPath, "往上翻后：pos=" + posUp + " stick=" + stickUp + " 「↓ 最新」露着=" + f.ChatJumpShownForTest());
        for (int i = 45; i < 48; i++)
        {
            File.AppendAllText(Path.Combine(dir, "inbox.jsonl"),
                "{\"t\":" + (baseT + i * 60000) + ",\"who\":\"xiao\",\"kind\":\"chat\",\"text\":\"（她回了第 " + (i + 1) + " 条）\"}\r\n",
                new UTF8Encoding(false));
        }
        f.RenderChatForTest();
        Pump(1500);
        int pos2 = f.ChatScrollPosForTest();
        UW(outPath, "翻着看时又来了 3 条：pos=" + pos2 + "（应≈" + posUp + "，不跳到底） stick=" + f.ChatStickForTest());
        UW(outPath, "★ 断言4 用户翻上去看历史时**没有被拽走**=" + (Math.Abs(pos2 - posUp) <= 40) + "  「↓ 最新」露着=" + f.ChatJumpShownForTest());

        // ---- 点「↓ 最新」→ 回到最新一条 ----
        try { f.ChatJumpButtonForTest().PerformClick(); } catch (Exception e) { UW(outPath, "点「↓ 最新」异常：" + e.Message); }
        Pump(1200);
        UW(outPath, "点了「↓ 最新」：pos=" + f.ChatScrollPosForTest() + " 贴底=" + f.ChatAtBottomNow() + " 按钮=" + f.ChatJumpShownForTest());
        UW(outPath, "★ 断言5 点一下回到最新（贴底）=" + f.ChatAtBottomNow());

        // ---- 消息流：没新消息时必须"一条都不动" ----
        string gid = "999000777";
        string logDir = Path.Combine(Data, "logs");
        try { Directory.CreateDirectory(logDir); } catch { }
        string logFile = Path.Combine(logDir, gid + ".jsonl");
        var lb = new StringBuilder();
        for (int i = 0; i < 30; i++)
            lb.Append("{\"t\":").Append(baseT + i * 1000).Append(",\"uid\":\"1\",\"name\":\"测试甲\",\"text\":\"消息流第 ").Append(i + 1).Append(" 条\",\"self\":false}\r\n");
        File.WriteAllText(logFile, lb.ToString(), new UTF8Encoding(false));
        f.SetCurGidForTest(gid);
        f.tabs.SelectedIndex = 3;           // 消息流
        Pump(2500);
        int n1 = f.MsgStreamCount();
        int top1 = f.MsgStreamTopForTest();
        UW(outPath, "消息流：items=" + n1 + " top=" + top1 + " [" + f.MsgStreamInfo() + "]");
        Pump(4500);                          // 空转两个刷新周期（以前每 2 秒必清空重填）
        int n2 = f.MsgStreamCount();
        int top2 = f.MsgStreamTopForTest();
        UW(outPath, "等 4.5 秒（无新消息）：items=" + n2 + " top=" + top2 + "（没新消息就不该动）");
        UW(outPath, "★ 断言6 没有新消息时列表**没被清空重填**（items 不变）=" + (n1 == n2 && n1 > 0) + "  并且顶部行号没被顶回 0=" + (top2 != 0 || n1 <= 1));

        // ---- 追加新消息 → 只追加、不整填 ----
        for (int i = 30; i < 34; i++)
            File.AppendAllText(logFile,
                "{\"t\":" + (baseT + i * 1000) + ",\"uid\":\"2\",\"name\":\"测试乙\",\"text\":\"新来的第 " + (i + 1) + " 条\",\"self\":false}\r\n",
                new UTF8Encoding(false));
        Pump(3000);
        UW(outPath, "补了 4 条后：items=" + f.MsgStreamCount() + " top=" + f.MsgStreamTopForTest() + " [" + f.MsgStreamInfo() + "]");
        UW(outPath, "★ 断言7 新消息被**追加**进来（items " + n2 + " → " + f.MsgStreamCount() + "，增量=+" + (f.MsgStreamCount() - n2) + "）=" + (f.MsgStreamCount() > n2));

        // 收尾：切回对话、删掉测试用的临时数据
        f.tabs.SelectedIndex = 3;
        try { File.Delete(logFile); } catch { }
        try { Directory.Delete(dir, true); } catch { }
        UW(outPath, "（测试用的临时对话目录与假群日志已删除；真实 data\\console_chat 与真实群日志没动）");
        UW(outPath, "=== UITEST7 结束 " + DateTime.Now.ToString("HH:mm:ss") + " ===");
    }

    // 「对话」页在 tabs 里的序号（BuildChat 之前记下来；自测/诊断用）
    internal static int _chatTabIndex = 2;

    /// <summary>自测用：切到「对话」页真渲染一次，并把它截成一张 PNG（看得见的证据）
    /// mode = "chat"（默认）或 "tasks"（任务记录视图）</summary>
    public static void ShootChatFromTest(CyberConsole f, string outPath, string mode = "chat")
    {
        try
        {
            f.tabs.SelectedIndex = _chatTabIndex;
            f.SwitchChatViewForTest(mode);
            f.PerformLayout();
            Application.DoEvents();
            System.Threading.Thread.Sleep(900);
            Application.DoEvents();
            if (mode == "chat") f.RenderChatForTest();
            else { f.RefreshTasksForTest(); }
            System.Threading.Thread.Sleep(700);
            Application.DoEvents();
            var c = mode == "chat" ? f.ChatPanel() : f.ChatTasksPanel();
            using (var bmp = new Bitmap(Math.Max(10, c.Width), Math.Max(10, c.Height)))
            {
                c.DrawToBitmap(bmp, new Rectangle(0, 0, bmp.Width, bmp.Height));
                bmp.Save(outPath, System.Drawing.Imaging.ImageFormat.Png);
            }
        }
        catch (Exception e)
        {
            try { File.WriteAllText(outPath + ".err.txt", e.ToString(), new UTF8Encoding(false)); } catch { }
        }
    }

    static volatile bool UiTestDone = false;   // 自测/看门狗共用：测试跑完置 true（看门狗据此提前退出）

    /// <summary>自测用：泵一小会儿消息（DoEvents），让布局/绘制真的跑起来</summary>
    static void PumpFor(int ms)
    {
        var sw = System.Diagnostics.Stopwatch.StartNew();
        while (sw.ElapsedMilliseconds < ms) { Application.DoEvents(); System.Threading.Thread.Sleep(25); }
    }

    /// <summary>自测用：把**屏幕上真实画出来的**窗口像素存成 PNG（比 DrawToBitmap 可靠，RichTextBox 也抓得到）</summary>
    static void ShootWindow(Form f, string outPath)
    {
        try
        {
            var r = f.Bounds;
            using (var bmp = new Bitmap(Math.Max(10, r.Width), Math.Max(10, r.Height)))
            {
                using (var g = Graphics.FromImage(bmp))
                {
                    g.CopyFromScreen(r.Left, r.Top, 0, 0, new Size(bmp.Width, bmp.Height));
                }
                bmp.Save(outPath, System.Drawing.Imaging.ImageFormat.Png);
            }
            try { File.AppendAllText(Path.Combine(Path.GetDirectoryName(outPath), "probe.txt"), DateTime.Now.ToString("HH:mm:ss") + "  shot -> " + outPath + " " + r.Width + "x" + r.Height + Environment.NewLine, new UTF8Encoding(false)); } catch { }
        }
        catch (Exception e)
        {
            try { File.AppendAllText(outPath + ".err.txt", e.ToString(), new UTF8Encoding(false)); } catch { }
        }
    }

    static void SetupWatchdog(string outPath, int sec)
    {
        var th = new System.Threading.Thread(delegate ()
        {
            var end = DateTime.Now.AddSeconds(sec);
            while (DateTime.Now < end)
            {
                if (UiTestDone) return;
                System.Threading.Thread.Sleep(1000);
            }
            if (!UiTestDone)
            {
                UW(outPath, "!!! WATCHDOG 超时 " + sec + " 秒，测试被强制结束（可能卡在 spawn/等待上）");
                Environment.Exit(9);
            }
        });
        th.IsBackground = true;
        th.Start();
    }
    static void UW(string path, string line)
    {
        try { File.AppendAllText(path, line + Environment.NewLine, new UTF8Encoding(false)); } catch { }
        // 顺手写一条"同样内容"的探针文件：**编码无关、目录无关**（用 -uitest7 时不传报告路径就用它）。
        // 为什么要有它：调试期发现"从别的进程启动 GUI 时，窗口会被静默干掉"，于是没法确定
        // "到底是我们崩了，还是根本没跑起来"。这个探针在 Main 一开始就写一行，
        // 只要它出现，就说明 exe 真的跑起来了（爸爸 2026-10-08 双击一次就能判断）。
        try
        {
            string probe = Environment.GetEnvironmentVariable("TEMP") ?? Path.GetTempPath();
            File.AppendAllText(Path.Combine(probe, "uitest7_probe.txt"),
                DateTime.Now.ToString("HH:mm:ss") + "  " + line + Environment.NewLine, new UTF8Encoding(false));
        }
        catch { }
    }
    static string Flat(string s) { return s == null ? "" : s.Replace("\r\n", " | ").Replace("\r", " ").Replace("\n", " "); }
    static string ColorText(Color c) { return c.IsEmpty ? "(还没画过)" : ("R" + c.R + " G" + c.G + " B" + c.B); }
    /// 数一数报告文件里出现过多少次某个串（用来确认没弹过窗：Tell/AskYes 会先写 MSG:/ASK:）
    static int CountIn(string path, string needle)
    {
        int n = 0;
        try
        {
            string s = File.ReadAllText(path, Encoding.UTF8);
            int i = 0;
            while (true)
            {
                i = s.IndexOf(needle, i, StringComparison.Ordinal);
                if (i < 0) break;
                n++; i += needle.Length;
            }
        }
        catch { }
        return n;
    }
    static string RectText(Control c)
    {
        try { return c.RectangleToScreen(c.ClientRectangle).ToString(); }
        catch { return "(取不到)"; }
    }
    static string TabNames(CyberConsole f)
    {
        var sb = new StringBuilder();
        foreach (TabPage p in f.tabs.TabPages) { if (sb.Length > 0) sb.Append("、"); sb.Append(p.Text); }
        return sb.ToString();
    }
    /// 任意 TabControl 的页签名（记忆页里的子页签自检用）
    static string SubTabNames(TabControl tc)
    {
        var sb = new StringBuilder();
        if (tc == null) return "(null)";
        foreach (TabPage p in tc.TabPages) { if (sb.Length > 0) sb.Append("、"); sb.Append(p.Text); }
        return sb.ToString();
    }
    /// 前 100 字（自检报告里贴内容用）
    static string Head100(string s)
    {
        if (s == null) return "(null)";
        s = Flat(s);
        return s.Length <= 100 ? s : (s.Substring(0, 100) + "…");
    }
    static string MtimeText()
    {
        try { if (!File.Exists(StatusFile)) return "(无文件)"; return File.GetLastWriteTime(StatusFile).ToString("HH:mm:ss"); }
        catch { return "(读不到)"; }
    }

    static int CountBtns(Control c, string needle)
    {
        int n = 0;
        foreach (Control x in c.Controls)
        {
            if (x is Button && x.Text.IndexOf(needle) >= 0) n++;
            n += CountBtns(x, needle);
        }
        return n;
    }

    // ---- 任务C-1：抑制子进程崩溃时 Windows 弹的系统错误框 ----
    // SEM_FAILCRITICALERRORS=0x0001（不弹“找不到设备/介质”框）
    // SEM_NOGPFAULTERRORBOX=0x0002（不弹“程序已停止工作”的 GPF 框）
    // SEM_NOOPENFILEERRORBOX=0x8000（不弹“找不到文件”框）
    [System.Runtime.InteropServices.DllImport("kernel32.dll")]
    static extern uint SetErrorMode(uint uMode);
    const uint SEM_FAILCRITICALERRORS = 0x0001;
    const uint SEM_NOGPFAULTERRORBOX = 0x0002;
    const uint SEM_NOOPENFILEERRORBOX = 0x8000;
    /// 控制台一启动就设好，之后它拉起的子进程（cmd/node/bat）崩了也不会弹系统错误框
    static void QuietSystemErrorBoxes()
    {
        try { SetErrorMode(SEM_FAILCRITICALERRORS | SEM_NOGPFAULTERRORBOX | SEM_NOOPENFILEERRORBOX); }
        catch { }
    }

    [STAThread]
    public static void Main(string[] args)
    {
        QuietSystemErrorBoxes();      // 第一件事：抑制子进程崩溃时的 Windows 系统错误框
        // 🔎 双击诊断探针：只要这个 exe 真的跑起来了，就在 %TEMP%\uitest7_probe.txt 留一行
        //   （爸爸 2026-10-08：从别的进程启动 GUI 会被静默干掉，只能靠它判断"到底跑没跑")
        try
        {
            File.AppendAllText(Path.Combine(Path.GetTempPath(), "uitest7_probe.txt"),
                DateTime.Now.ToString("yyyy-MM-dd HH:mm:ss") + "  Main 进入  参数=" + string.Join(" ", args) + Environment.NewLine,
                new UTF8Encoding(false));
        }
        catch { }
        bool selfTest = args.Length > 0 && args[0] == "--selftest";
        string dumpTabsPath = (args.Length > 1 && args[0] == "--dumptabs") ? args[1] : null;
        string uiTestPath = (args.Length > 1 && args[0] == "--uitest") ? args[1] : null;
        string uiTest2Path = (args.Length > 1 && args[0] == "--uitest2") ? args[1] : null;
        string uiTest3Path = (args.Length > 1 && args[0] == "--uitest3") ? args[1] : null;
        string uiTest4Path = (args.Length > 1 && args[0] == "--uitest4") ? args[1] : null;
        string uiTest5Path = (args.Length > 1 && args[0] == "--uitest5") ? args[1] : null;
        string uiTest6Path = (args.Length > 1 && args[0] == "--uitest6") ? args[1] : null;
        string uiTest7Path = (args.Length > 1 && args[0] == "--uitest7") ? args[1] : null;
        // 🧪 --cfgsmoke <报告文件>：不显示窗口、**绝不碰真的 config.json**，
        //    只把它复制一份到 data\tmp\_cfgsmoke.json，在副本上跑「最小改写」的四条路径：
        //      ① 把 bilibili.write.enabled 改成 false → 只有那一个值变，别的字节一个不差
        //      ② 再改回 true → 必须跟原文件**逐字节完全一致**（这条最能证明"没动别的键"）
        //      ③ 插入不存在的键 pet.scale（走"父对象末尾插入"那条路）
        //      ④ pet.enabled 往返一次
        //    为什么要这个：配置写回是这两页最容易把爸爸的 config 写坏的地方，
        //    光靠"点了没报错"不算证据，得能逐字节证明。
        string cfgSmokePath = Array.IndexOf(args, "--cfgsmoke") >= 0
            ? (args.Length > 1 && !args[1].StartsWith("--") ? args[1] : Path.Combine(Data, "tmp", "cfgsmoke.txt"))
            : null;
        // 🩺 --diagchat <报告文件>：不显示窗口、不碰任何东西，只回答一个问题——
        //    "控制台到底从哪儿读对话记录、读到了几条"。2026-10-08 排查"对话页空的"时用得上：
        //    从别的进程/别的目录反射加载时 BaseDirectory 会变，必须让**真 exe 自己**报路径。
        string diagChatPath = Array.IndexOf(args, "--diagchat") >= 0
            ? (args.Length > 1 && !args[1].StartsWith("--") ? args[1] : Path.Combine(Data, "tmp", "diagchat.txt"))
            : null;
        Application.EnableVisualStyles();
        Application.SetCompatibleTextRenderingDefault(false);
        // 🩸 2026-10-16：明确"UI 线程上的异常一律交给 ThreadException（写 data\console_crash.log + 弹框），
        //   **绝不允许它把进程带走**"。默认值本来就是 CatchException，但显式写死一遍：
        //   爸爸要的是"任何一处异常都不许把整个 UI 拖死"，而不是"悄没声地掉掉"。
        try { Application.SetUnhandledExceptionMode(UnhandledExceptionMode.CatchException); } catch { }

        // 未处理异常 → 弹框显示原因，避免“打不开却没提示”
        Application.ThreadException += (s, e) =>
        {
            try { File.AppendAllText(Path.Combine(Data, "console_crash.log"), DateTime.Now + " " + e.Exception + Environment.NewLine, new UTF8Encoding(false)); } catch { }
            MessageBox.Show("控制台发生错误：\n" + e.Exception.Message + "\n\n详情已写入 data\\console_crash.log", "控制台");
        };
        AppDomain.CurrentDomain.UnhandledException += (s, e) =>
        {
            var ex = e.ExceptionObject as Exception;
            try { File.AppendAllText(Path.Combine(Data, "console_crash.log"), DateTime.Now + " " + ex + Environment.NewLine, new UTF8Encoding(false)); } catch { }
            MessageBox.Show("控制台发生致命错误：\n" + (ex == null ? "未知" : ex.Message) + "\n\n详情已写入 data\\console_crash.log", "控制台");
        };

        // --ball：开机自启用它 —— 只出悬浮球，主窗口不出来（单击球再展开）
        bool startAsBall = Array.IndexOf(args, "--ball") >= 0;
        // 配置自检：不建窗体、不看任何界面，跑完就退出（详见 RunCfgSmoke）
        if (cfgSmokePath != null) RunCfgSmoke(cfgSmokePath);
        var form = new CyberConsole(selfTest, startAsBall);
        if (startAsBall) { try { form.Opacity = 0; } catch { } }   // 先隐形，Shown 里立刻收成球（避免闪一下）
        // 任务D 的自检只读 data\persona\：明确不自动拉起霄（不动正在跑的机器人）
        if (uiTest6Path != null) form.avatarAutoRun = false;
        if (dumpTabsPath != null)
        {
            // --dumptabs <文件>：写完页签清单就退出（给自动化验证用）
            try { File.WriteAllText(dumpTabsPath, DumpTabsText(form), new UTF8Encoding(false)); } catch { }
            Environment.Exit(0);
        }
        if (uiTestPath != null)
        {
            // --uitest <文件>：显示窗口 → 依次切到两个新页签 → 写运行报告 → 退出
            form.Shown += delegate
            {
                try { RunUiTest((CyberConsole)form, uiTestPath); } catch { }
                try { form.Close(); } catch { }
            };
            Application.Run(form);
            return;
        }
        if (uiTest2Path != null)
        {
            // --uitest2 <文件>：显示窗口 → 点停止/启动/重启霄 → 把真实状态变化写进报告 → 退出
            form.Shown += delegate
            {
                try { RunUiTest2((CyberConsole)form, uiTest2Path); } catch (Exception e) { UW(uiTest2Path, "UITEST2 异常：" + e); }
                UiTestDone = true;
                try { form.Close(); } catch { }
                Environment.Exit(0);
            };
            Application.Run(form);
            return;
        }
        if (uiTest3Path != null)
        {
            // --uitest3 <文件>：只做非破坏性自检（不点停止/启动，不动正在跑的霄）
            form.Shown += delegate
            {
                try { RunUiTest3((CyberConsole)form, uiTest3Path); } catch (Exception e) { UW(uiTest3Path, "UITEST3 异常：" + e); }
                try { form.Close(); } catch { }
                Environment.Exit(0);
            };
            Application.Run(form);
            return;
        }
        if (uiTest4Path != null)
        {
            // --uitest4 <文件>：点「启动霄」，验证 3~30 秒轮询与“起来了 PID=xxx”的成功回报
            form.Shown += delegate
            {
                try { RunUiTest4((CyberConsole)form, uiTest4Path); } catch (Exception e) { UW(uiTest4Path, "UITEST4 异常：" + e); }
                UiTestDone = true;
                try { form.Close(); } catch { }
                Environment.Exit(0);
            };
            Application.Run(form);
            return;
        }
        if (uiTest5Path != null)
        {
            // --uitest5 <文件>：只验证左侧侧边栏（点项切页面 / 折叠展开 / 写盘），不碰霄
            form.Shown += delegate
            {
                try { RunUiTest5((CyberConsole)form, uiTest5Path); } catch (Exception e) { UW(uiTest5Path, "UITEST5 异常：" + e); }
                UiTestDone = true;
                try { form.Close(); } catch { }
                Environment.Exit(0);
            };
            Application.Run(form);
            return;
        }
        if (uiTest6Path != null)
        {
            // --uitest6 <文件>：只验证「记忆」页的「每日总结（按群）」（只读 data\persona\，不碰霄、不弹窗）
            form.Shown += delegate
            {
                try { RunUiTest6((CyberConsole)form, uiTest6Path); } catch (Exception e) { UW(uiTest6Path, "UITEST6 异常：" + e); }
                UiTestDone = true;
                try { form.Close(); } catch { }
                Environment.Exit(0);
            };
            Application.Run(form);
            return;
        }
        // 🩺 --diag2 <报告文件>：不显示窗口，回答几个问题 ——
        //    ① 任务记录视图渲染出来的正文是什么（空 = 真 bug）
        //    ② 往输入框打字再"发送"，那句话有没有真的进进队（data\console_chat\inbox.jsonl）
        //    ③ 对话页渲染后有多少张卡片、滚动到哪
        //    （2026-10-08 爸爸："对话页失去作用了，无法对话，任务查看也是一片空白"）
        //    ⚠ 2026-10-08 踩过的坑：这两个开关**必须允许"不带路径"**（只有 --diag2 一个参数）——
        //      以前写成 args.Length > 1 才算，于是 `控制台.exe --diag2` 会被当成普通启动，
        //      又开一个控制台窗口（爸爸那边就变成"窗口莫名其妙多了/没了"）。
        string diag2Path = Array.IndexOf(args, "--diag2") >= 0
            ? (args.Length > 1 && !args[1].StartsWith("--") ? args[1] : Path.Combine(Data, "tmp", "diag2.txt"))
            : null;
        // 🩺 --shot <目录>：把「对话」页和「任务记录」页各截一张 PNG（只截那两块，看得清）
        //    顺便写一份诊断（条数/尺寸/滚动）。不显示窗口、不碰正在跑的控制台。
        string shotDir = Array.IndexOf(args, "--shot") >= 0
            ? (args.Length > 1 && !args[1].StartsWith("--") ? args[1] : Path.Combine(Data, "tmp"))
            : null;
        // 🩺 --shotlive <目录>：**真窗口截图**（显示窗口 → 切「对话」/「任务记录」→ 截整个窗口的屏幕像素）。
        //    为什么要这个：DrawToBitmap 抓 RichTextBox 是不可靠的（任务记录会截成空白，误导判断）。
        string shotLiveDir = Array.IndexOf(args, "--shotlive") >= 0
            ? (args.Length > 1 && !args[1].StartsWith("--") ? args[1] : Path.Combine(Data, "tmp"))
            : null;
        if (shotLiveDir != null)
        {
            form.avatarAutoRun = false;      // 截图自检绝不拉起霄（正在跑的那只一点都不能动）
            form.Opacity = 1;
            form.Shown += delegate
            {
                try
                {
                    Directory.CreateDirectory(shotLiveDir);
                    form.Size = new Size(1120, 680);
                    form.PerformLayout();
                    form.tabs.SelectedIndex = _chatTabIndex;   // ★ 先切到「对话」页（否则截到的是总览）
                    PumpFor(1500);
                    form.SwitchChatViewForTest("chat");
                    PumpFor(2000);
                    ShootWindow(form, Path.Combine(shotLiveDir, "live_chat.png"));
                    form.SwitchChatViewForTest("tasks");
                    PumpFor(2500);
                    ShootWindow(form, Path.Combine(shotLiveDir, "live_tasks.png"));
                    try { File.WriteAllText(Path.Combine(shotLiveDir, "live.txt"), "任务记录正文长度=" + (form.ChatTasksTextForTest() ?? "").Length + Environment.NewLine, new UTF8Encoding(false)); } catch { }
                    // 🩺 --hold <毫秒>：截完**先别关**，留窗口给外面（DPI 感知的）截图工具抓真图像。
                    //   为什么要它：本进程是 DPI unaware 的，自己 CopyFromScreen 拿到的是**缩放过的虚拟屏幕**，
                    //   在 150% 缩放的机器上会糊、甚至会读到过期的画面（2026-10-08 就被它误导过好几次）。
                    int holdMs = 0;
                    try
                    {
                        int hi = Array.IndexOf(args, "--hold");
                        if (hi >= 0 && hi + 1 < args.Length) holdMs = Convert.ToInt32(args[hi + 1]);
                    }
                    catch { }
                    if (holdMs > 0) PumpFor(holdMs);
                }
                catch { }
                UiTestDone = true;
                try { form.Close(); } catch { }
                Environment.Exit(0);
            };
            Application.Run(form);
            return;
        }
        if (shotDir != null)
        {
            form.avatarAutoRun = false;      // 截图自检绝不拉起霄
            string rep = Path.Combine(shotDir, "shot.txt");
            var sb = new StringBuilder();
            try
            {
                Directory.CreateDirectory(shotDir);
                var f = new CyberConsole(false, false);
                f.Size = new Size(1120, 680);
                f.Show();
                PumpFor(1500);
                f.PerformLayout();
                PumpFor(800);
                sb.AppendLine("=== 截图自检 " + DateTime.Now.ToString("yyyy-MM-dd HH:mm:ss") + " ===");
                sb.AppendLine("Data=" + Data);
                ShootChatFromTest(f, Path.Combine(shotDir, "chat.png"), "chat");
                sb.AppendLine("对话：卡片=" + f.ChatMsgControlsForTest() + "  " + f.ChatScrollInfo());
                ShootChatFromTest(f, Path.Combine(shotDir, "tasks.png"), "tasks");
                string tb = f.ChatTasksTextForTest();
                sb.AppendLine("任务记录正文长度=" + (tb == null ? -1 : tb.Length));
                sb.AppendLine("任务下拉项数=" + (f.ChatTaskGroupCombo() == null ? -1 : f.ChatTaskGroupCombo().Items.Count));
                sb.AppendLine("PNG: " + Path.Combine(shotDir, "chat.png") + " / " + Path.Combine(shotDir, "tasks.png"));
            }
            catch (Exception e) { sb.AppendLine("截图自检异常：" + e.ToString()); }
            try { File.WriteAllText(rep, sb.ToString(), new UTF8Encoding(false)); } catch { }
            Environment.Exit(0);
        }
        if (diag2Path != null)
        {
            form.avatarAutoRun = false;      // 自检绝不拉起霄
            var sb = new StringBuilder();
            try
            {
                var f = new CyberConsole(false, false);
                sb.AppendLine("=== 控制台自检 2 " + DateTime.Now.ToString("yyyy-MM-dd HH:mm:ss") + " ===");
                sb.AppendLine("Data=" + Data + "   PersonaDir=" + PersonaDir());
                sb.AppendLine("persona 目录存在=" + Directory.Exists(PersonaDir()));
                try
                {
                    var fs = Directory.GetFiles(PersonaDir(), "tasks_*.md");
                    sb.AppendLine("tasks_*.md 文件数=" + fs.Length);
                    foreach (var x in fs) sb.AppendLine("   " + Path.GetFileName(x) + "  " + new FileInfo(x).Length + " 字节");
                }
                catch (Exception ef) { sb.AppendLine("列 tasks_*.md 失败：" + ef.Message); }
                // ① 任务记录
                f.SwitchChatViewForTest("tasks");
                f.RefreshTasksForTest();
                string body = f.ChatTasksTextForTest();
                sb.AppendLine("任务记录正文长度=" + (body == null ? -1 : body.Length));
                sb.AppendLine("任务记录前 400 字：");
                sb.AppendLine((body ?? "").Length > 400 ? body.Substring(0, 400) : (body ?? ""));
                sb.AppendLine("--- 任务下拉项数=" + (f.ChatTaskGroupCombo() == null ? -1 : f.ChatTaskGroupCombo().Items.Count));
                if (f.ChatTaskGroupCombo() != null)
                    for (int i = 0; i < f.ChatTaskGroupCombo().Items.Count; i++)
                        sb.AppendLine("     项" + i + "：" + Convert.ToString(f.ChatTaskGroupCombo().Items[i]));
                // ③ 对话渲染
                f.SwitchChatViewForTest("chat");
                f.RenderChatForTest();
                f.RenderChatForTest();
                sb.AppendLine("对话卡片数=" + f.ChatMsgControlsForTest());
                sb.AppendLine("滚动=" + f.ChatScrollInfo());
            }
            catch (Exception e) { sb.AppendLine("自检异常：" + e.ToString()); }
            try { File.WriteAllText(diag2Path, sb.ToString(), new UTF8Encoding(false)); } catch { }
            Environment.Exit(0);
        }
        if (diagChatPath != null)
        {
            // --diagchat <报告文件>：不显示窗口，只把"对话数据源的真实情况"写进报告
            try
            {
                var sb = new StringBuilder();
                sb.AppendLine("=== 控制台对话数据源诊断 " + DateTime.Now.ToString("yyyy-MM-dd HH:mm:ss") + " ===");
                sb.AppendLine("ExeDir      = " + ExeDir);
                sb.AppendLine("Root(Data 的上级) = " + Root);
                sb.AppendLine("Data        = " + Data);
                string chatDir = Path.Combine(Data, "console_chat");
                sb.AppendLine("chatDir     = " + chatDir + "   存在=" + Directory.Exists(chatDir));
                foreach (string f in new string[] { "inbox.jsonl", "outbox.jsonl" })
                {
                    string p = Path.Combine(chatDir, f);
                    sb.AppendLine("  " + f + " 存在=" + File.Exists(p) + "  字节=" + (File.Exists(p) ? new FileInfo(p).Length.ToString() : "-"));
                }
                var msgs = ChatMessages(400);
                sb.AppendLine("ChatMessages(400).Count = " + msgs.Count);
                if (msgs.Count > 0)
                {
                    var first = msgs[0];
                    var last = msgs[msgs.Count - 1];
                    sb.AppendLine("  第一条: t=" + first[0] + " side=" + first[1] + " text=" + Flat(first[2]).Substring(0, Math.Min(60, Flat(first[2]).Length)));
                    sb.AppendLine("  最后条: t=" + last[0] + " side=" + last[1] + " text=" + Flat(last[2]).Substring(0, Math.Min(60, Flat(last[2]).Length)));
                }
                // 顺便把"当前 chatView / 视口尺寸"也记上（渲染不出来的另一种可能）
                // ⚠ 这些是实例成员，Main 里静态访问不了 → 临时建一个窗体实例来读（只读，不显示）
                try
                {
                    var probe = new CyberConsole(false, false);
                    sb.AppendLine("chatView    = " + probe.chatView);
                    sb.AppendLine("pnlChat     = " + Flat(probe.pnlChat.Bounds.ToString()) + "  Visible=" + probe.pnlChat.Visible + "  Dock=" + probe.pnlChat.Dock);
                    sb.AppendLine("chatContent = " + (probe.chatContent == null ? "(null)" : Flat(probe.chatContent.Bounds.ToString())));
                    sb.AppendLine("msgCards    = " + probe.chatMsgControls);
                    var pmsgs = ChatMessages(400);
                    probe.RenderChatForTest();
                    sb.AppendLine("渲染一次后 msgCards = " + probe.chatMsgControls + "  scroll=" + probe.ChatScrollInfo());
                }
                catch (Exception e2) { sb.AppendLine("（实例探针失败：" + e2.Message + "）"); }
                File.WriteAllText(diagChatPath, sb.ToString(), new UTF8Encoding(false));
            }
            catch (Exception e)
            {
                try { File.WriteAllText(diagChatPath, "诊断异常：" + e.ToString(), new UTF8Encoding(false)); } catch { }
            }
            Environment.Exit(0);
        }
        if (uiTest7Path != null)
        {
            // --uitest7 <文件>；**报告路径可以省略**（省略时只写 %TEMP%\uitest7_probe.txt，方便双击验证）
            string rep7 = uiTest7Path;
            if (rep7 == "-") rep7 = Path.Combine(Data, "tmp", "uitest7_report.txt");
            form.Shown += delegate
            {
                try { RunUiTest7((CyberConsole)form, rep7); } catch (Exception e) { UW(rep7, "UITEST7 异常：" + e); }
                // 📸 顺便把「对话」页截一张图（看得见的证据：能确认消息到底画没画出来）
                try { ShootChatFromTest((CyberConsole)form, Path.ChangeExtension(rep7, ".chat.png")); } catch { }
                UiTestDone = true;
                try { form.Close(); } catch { }
                Environment.Exit(0);
            };
            Application.Run(form);
            return;
        }
        // 🩸 2026-10-16「控制台一直掉」：把**每一条正常退出路径**都留痕。
        //   以前只有 Main 尾巴那一句「消息循环已退出」，一旦是别的方式收场（Application.Exit /
        //   进程被别的代码 Environment.Exit / 窗体被 Dispose），日志里就只有启动行、没有收尾行，
        //   看起来像"静默崩溃"。现在：正常退出必有三处之一；**三处都没有 = 被外部硬杀**
        //   （taskkill /F、Stop-Process、任务管理器结束任务 —— 这些都不会走托管收尾）。
        int myPid = 0;
        try { myPid = Process.GetCurrentProcess().Id; } catch { }
        try
        {
            Application.ApplicationExit += delegate { try { form.LogLine("[控制台] 退出追踪：ApplicationExit（PID=" + myPid + "，消息循环结束，正常退出）" + HostTag()); } catch { } };
            AppDomain.CurrentDomain.ProcessExit += delegate { try { form.LogLine("[控制台] 退出追踪：ProcessExit（PID=" + myPid + "，进程即将结束）" + HostTag()); } catch { } };
            form.FormClosed += delegate { try { form.LogLine("[控制台] 退出追踪：主窗体 FormClosed（PID=" + myPid + "）"); } catch { } };
            form.FormClosing += delegate (object s, FormClosingEventArgs fe) { try { form.LogLine("[控制台] 退出追踪：FormClosing 原因=" + fe.CloseReason + " 取消=" + fe.Cancel + "（PID=" + myPid + "）"); } catch { } };
        }
        catch { }
        try { Application.Run(form); }
        catch (Exception e)
        {
            // 消息循环本体抛异常（这一步在 ThreadException 的覆盖范围之外）→ 记下来再体面收场，
            // 绝不因为它把进程无痕带走（后台上限：UI 已经不转了，但人要能从日志里看见原因）
            try { form.LogLine("[控制台] Application.Run 抛异常，消息循环结束：" + e); } catch { }
        }
        // 2026-09-29：控制台"自己没了"排查 —— 消息循环真的退出来了，必须留一行证据
        // （没有崩溃弹窗、也没有 data\console_crash.log 的时候，就是这里退的：主窗口被真正 Close 了）
        try { form.LogLine("[控制台] 消息循环已退出，进程结束（若没人点「退出控制台」，请看上一行是谁关的）" + HostTag()); } catch { }
    }
}
