// 🧪 任务汇报必须**整段发**（爸爸 2026-10-11："任务状态不分句"）
// ─────────────────────────────────────────────────────────────
// 现场（面板日志）：
//   [22:38:49] ✂ 断句：1 条拆成 7 条发到群 100000002
//   [22:45:29] ✂ 断句：1 条拆成 8 条发到群 100000002
//   —— 两条都是她的**任务汇报**（发视频那个），被拆成 7、8 条碎句。
// 根因两个，都在"参数被丢掉"上：
//   ① bot.js 的 safeGroupSay 是按 `sendGroup(gid, text, { noSplit: true })` 调的，
//      而 onebot.js 的 sendGroup 只有 `(groupId, text)` 两个形参 → **第三个参数静默丢弃**；
//      ownerSay → sendPrivate 同理。
//   ② split_reply 里那面"不许拆"的旗子挂在**消息对象**上（WeakMap），可传输层拿到的只有字符串 →
//      isNoSplit('...') 永远 false。
// 这个自测把两条都钉住：
//   · 单元：splitReply 带 noSplit → 只 1 段；markNoSplitText 登记过正文 → 也只 1 段（且正文不变）
//   · 行为：safeGroupSay 在"本轮她动了手"时，必须把 { noSplit: true } 真的交给 transport
//   · 源码：onebot.js 的 sendGroup/sendPrivate 必须把 opts 传给 splitReply（防再被丢掉）
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
process.env.CYBER_AVATAR_CONFIG = join(ROOT, 'data', 'tmp', 'nosplit_cfg.json');
process.env.CYBER_AVATAR_PANEL_LOG = join(ROOT, 'data', 'tmp', 'nosplit_panel.log');
import { writeFileSync, mkdirSync } from 'node:fs';
mkdirSync(join(ROOT, 'data', 'tmp'), { recursive: true });
writeFileSync(process.env.CYBER_AVATAR_CONFIG, JSON.stringify({
  owner_qq: '100000001', target_qq: '100000000', master_qq: '100000000', spirit_name: '霄',
  napcat: { self_id: '100000001' },
  behavior: { avatar_active: true, split_reply: { enabled: true, max_chars: 32, max_parts: 8, min_reply_chars: 16 } },
  groups: { '900700333': { allowed: true, name: '自测群' } }, vision: {}, pc: {}, agent: {}, features: {},
}, null, 2), 'utf8');

const S = await import(new URL('../src/split_reply.js', import.meta.url).href);
const { loadConfig } = await import(new URL('../src/config.js', import.meta.url).href);
const { AvatarBot } = await import(new URL('../src/bot.js', import.meta.url).href);
const cfg = loadConfig();

let pass = 0, fail = 0;
const ok = (c, l, extra = '') => { if (c) { pass++; console.log('  ✔ ' + l); } else { fail++; console.log('  ✘ ' + l + (extra ? '   → ' + extra : '')); } };
const section = (t) => console.log('\n== ' + t + ' ==');

// 一段典型的"任务汇报"（就是被拆成 7~8 条那种长度）
const REPORT = '喵～先发画面那条了：群文件「🦑受到攻击」24538730 字节，upload_group_file retcode=0 status=ok（file_id /996295cb）——这条只有画面没声音，声音那条 .m4a（5270209 字节）等 ffmpeg 装好我合成完再发，原文件先留着手动合，合完就删～';

section('① 单元：不许拆的两种写法');
{
  const plain = S.splitReply(REPORT, cfg);
  ok(plain.length > 1, `不加标记时会被拆（${plain.length} 段）—— 这就是现场的样子`);
  const pinned = S.splitReply(REPORT, cfg, { noSplit: true });
  ok(pinned.length === 1 && pinned[0] === REPORT, 'splitReply(..., { noSplit: true }) → 只 1 段、正文一字不改');
  S.markNoSplitText(REPORT);
  const byText = S.splitReply(REPORT, cfg);
  ok(byText.length === 1 && byText[0] === REPORT, '★ 按正文登记过（markNoSplitText）→ 也只 1 段（传输层只拿到字符串也能认出来）');
  ok(S.isNoSplit(REPORT) === true, 'isNoSplit(字符串) 认这条');
  ok(!REPORT.includes(S.NO_SPLIT_TAG), '正文里**没有**塞任何标记字符（不污染面板/日志）');
  const other = '这是另外一句话，没有被登记过，长度也够长够长够长够长够长够长够长够长够长够长够长';
  ok(S.splitReply(other, cfg).length > 1, '没登记过的照旧拆（不会连闲聊都不拆了）');
}

section('② 行为：safeGroupSay 必须把 noSplit 真的交给 transport');
{
  // ⚠ 每段用**不同的**长文本：① 里已经把 REPORT 登记成"不许拆"了（模块级登记表），
  //   而且同一段文本 60 秒内再发会被去重表拦掉 —— 复用同一段会让这条测试假红。
  const longText = (seed) => `第${seed}件事的结果：${'步骤'.repeat(20)}都做完了，路径是 C:\\Users\\<user>\\Desktop\\报告${seed}.docx（${seed}1234 字节），接口回执 retcode=0 status=ok。`;
  const seen = [];
  const transport = {
    name: 'stub', isConnected: () => false, start() {}, stop() {}, setHandler() {},
    async call() { return {}; },
    async sendGroup(gid, text, opts) { seen.push({ gid, text, opts }); return 'mid'; },
    async sendPrivate() {}, async sendGroupPoke() { return true; }, async getGroupList() { return []; },
  };
  const bot = new AvatarBot(transport, { aiMode: 'mock' });
  bot.tickPanel = async () => {};

  bot._roundUsedTools = [];
  const t1 = longText('甲');
  await bot.safeGroupSay('900700333', t1);
  ok(seen.length === 1 && !(seen[0].opts && seen[0].opts.noSplit), '没动手的那轮：不带 noSplit（闲聊照旧拆）', JSON.stringify(seen[0]?.opts));

  seen.length = 0;
  bot._roundUsedTools = ['qq_send_file'];
  const t2 = longText('乙');
  await bot.safeGroupSay('900700333', t2);
  ok(seen.length === 1 && seen[0].opts && seen[0].opts.noSplit === true,
    '★ 本轮她动了手（汇报）→ transport 收到 { noSplit: true }', JSON.stringify(seen[0]?.opts));
}

section('③ 源码护栏：onebot 的发送函数别再把 opts 丢掉');
{
  const src = readFileSync(join(ROOT, 'src', 'onebot.js'), 'utf8');
  ok(/async sendGroup\(groupId, text, opts = \{\}\)/.test(src), 'sendGroup 有第三个形参 opts');
  ok(/async sendPrivate\(qq, text, opts = \{\}\)/.test(src), 'sendPrivate 有第三个形参 opts');
  ok(/splitReply\(safeText, cfgNow, opts\)/.test(src), '两处 splitReply 都把 opts 传进去了');
}

section('④ 「一条消息，但可以分段」：换行必须活下来');
{
  // 爸爸 2026-10-11 的原话："我要求任务完成的回答不分句，但是可以分段"
  //   → 汇报是**一条消息**（不许拆成好几条），但正文里**允许换行**（先结论后细节、一行一件事）。
  const multi = [
    '爸爸，视频那条搞定了喵～',
    '',
    '① 画面+声音已经合成一个 mp4：29.9MB、3分08秒；',
    '② 上传走的是"拷进容器再上传"这条路，7 秒发完；',
    '③ 原文件我留在桌面，你核对完我就删。',
  ].join('\n');
  const plain = S.splitReply(multi, cfg);
  ok(plain.length > 1, `不登记时会被拆（${plain.length} 段）—— 这正是要避免的`);
  const parts = S.splitReply(multi, cfg, { noSplit: true });
  ok(parts.length === 1, '带换行的汇报 → 仍然只发 **1 条**', String(parts.length));
  ok(parts[0] === multi, '正文一字不改');
  ok(parts[0].split('\n').length === 5, '★ 换行原样保留（5 行 → 还是 5 行，可以分段）', String(parts[0].split('\n').length));
  // ⚠ 顺序：先测"没登记会被拆"，再登记 —— 不然登记表里已经有这一段了，对照就假了
  S.markNoSplitText(multi);
  const viaText = S.splitReply(multi, cfg);
  ok(viaText.length === 1 && viaText[0] === multi && viaText[0].includes('\n'), '★ 按正文登记那条路也保留换行、也只发一条');
}

console.log(`\n结果：${pass} 通过 / ${fail} 失败\n`);
process.exit(fail ? 1 : 0);
