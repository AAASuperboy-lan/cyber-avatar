// 离线自测：诚实校验（问题 1）+ 禁止覆盖既有文件（安全修 5）+ 攻击性闸门（问题 2）
//
// 全程离线、**不 spawn 任何进程、不联网、不启动机器人**：
//   · 假 bot        —— safeGroupSay / transport 全是桩，不会真的发消息
//   · 假工具        —— execTool 支持 ctx.overrides、runMasterAgent 支持 overrides 注入
//   · 假模型        —— runAgent / runMasterAgent 支持 _chat 注入
// 用法：node tools/test_honesty.mjs   （全部通过退出码 0，有失败退出码 1）
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const TMPD = join(ROOT, 'data', 'tmp', 'honesty-test');
// 用测试配置：config.js 在 import 时读 CYBER_AVATAR_CONFIG，别动真 config.json
process.env.CYBER_AVATAR_CONFIG = join(ROOT, 'data', '_test_config.json');
// 📋 任务履历也指向临时目录：别把测试任务写进她真实的 data/persona/tasks_*.md
process.env.CYBER_AVATAR_TASKS_DIR = join(TMPD, 'persona');
if (existsSync(join(ROOT, 'config.json'))) copyFileSync(join(ROOT, 'config.json'), process.env.CYBER_AVATAR_CONFIG);

const guard = await import('../src/guard.js');
const pc = await import('../src/pc_tools.js');
const agent = await import('../src/agent.js');
const { loadConfig } = await import('../src/config.js');
const { clearMemory } = await import('../src/agent_memory.js');

const cfg = loadConfig();
const TEST_GID = 'honesty-test';                    // 专用假群号，不污染真群的短期记忆
mkdirSync(TMPD, { recursive: true });

let passCount = 0;
const failed = [];
function ok(cond, name, extra = '') {
  if (cond) { passCount++; console.log(`  [PASS] ${name}`); }
  else { failed.push(name); console.log(`  [FAIL] ${name}${extra ? `\n         -> ${extra}` : ''}`); }
}
const section = (t) => console.log(`\n=== ${t} ===`);

// ---------- 假 bot ----------
const sent = [];
const fakeBot = {
  transport: {
    call: async () => ({ ok: true }),
    getGroupMemberInfo: async () => ({ card: '霄', nickname: '霄' }),
  },
  async safeGroupSay(gid, text) { sent.push({ gid, text }); return '999'; },
};

/**
 * 假模型：第 1 步返回一次工具调用，之后返回最终答复。
 * final 可以是字符串，也可以是 (最后一次工具返回原文) => 字符串。
 */
function fakeChat({ toolName = 'write_docx', args = { title: '测试文档' }, final = '好' } = {}) {
  let step = 0;
  return async (messages) => {
    step++;
    if (step === 1) {
      return {
        role: 'assistant',
        content: '',
        tool_calls: [{ id: 'call_1', type: 'function', function: { name: toolName, arguments: JSON.stringify(args) } }],
      };
    }
    const toolMsgs = (messages || []).filter((m) => m && m.role === 'tool');
    const last = toolMsgs.length ? String(toolMsgs[toolMsgs.length - 1].content) : '';
    return { role: 'assistant', content: typeof final === 'function' ? final(last) : final };
  };
}

// 假工具：写文档"失败"（文件根本没生成）——这就是 pc_tools 现在失败时会返回的那种文本
const failText = () => `失败：文件没有生成（Word 文档 → ${join(TMPD, 'never-created.docx')}：文件不存在）。这一步没做成，别当成完成。`;
const FAIL_WRITE = async () => failText();
// 假工具：真的写一个小文件，并走真正的产物验证（带绝对路径 + 字节数 + 生成时间）
const realWrite = (file) => async () => {
  writeFileSync(file, '霄：测试内容', 'utf8');
  return pc.verifyArtifact(file, { what: 'Word 文档' }).text;
};

// ============================================================
section('① 产物验证：文件不存在 / 0 字节 → 必须报"失败：文件没有生成"');
{
  const missing = join(TMPD, 'never-created.docx');
  if (existsSync(missing)) rmSync(missing, { force: true });
  const vMissing = pc.verifyArtifact(missing, { what: 'Word 文档' });
  ok(vMissing.ok === false, '不存在的文件 → ok=false');
  ok(/^失败：文件没有生成/.test(vMissing.text), '不存在的文件 → 文本以"失败：文件没有生成"开头', vMissing.text);
  ok(!/已生成/.test(vMissing.text), '不存在的文件 → 绝不出现"已生成"字样', vMissing.text);

  const empty = join(TMPD, 'empty-output.docx');
  writeFileSync(empty, '', 'utf8');
  const vEmpty = pc.verifyArtifact(empty, { what: 'Word 文档' });
  ok(vEmpty.ok === false && /^失败：文件没有生成/.test(vEmpty.text), '0 字节文件 → 同样报失败', vEmpty.text);

  const real = join(TMPD, 'real-output.txt');
  writeFileSync(real, '霄：真实内容', 'utf8');
  const vReal = pc.verifyArtifact(real, { what: '写出的文件' });
  const bytes = readFileSync(real).length;
  ok(vReal.ok === true, '真实非空文件 → ok=true');
  ok(vReal.text.includes(resolve(real)), '成功证据里带**绝对路径**', vReal.text);
  ok(vReal.text.includes(`${bytes} 字节`) && vReal.bytes === bytes, `成功证据里带**字节数**（${bytes}）`, vReal.text);
  ok(typeof vReal.mtime === 'string' && /\d/.test(vReal.mtime), '成功证据里带**生成时间**', String(vReal.mtime));
}

// ============================================================
section('② 禁止覆盖既有文件（默认改名 -1/-2，只有显式 overwrite:true 才覆盖）');
{
  const own = join(TMPD, '报告.docx');
  writeFileSync(own, 'OLD', 'utf8');
  const t1 = pc.ensureSafeOutputPath(own, { defaultName: '报告.docx', defaultDir: TMPD });
  ok(t1.ok === true && t1.path === join(TMPD, '报告-1.docx'), '办公工具落盘路径：同名 → 自动改成 报告-1.docx', JSON.stringify(t1));
  ok(readFileSync(own, 'utf8') === 'OLD', '原文件内容没被动过');

  const note = join(TMPD, 'note.txt');
  writeFileSync(note, 'KEEP', 'utf8');
  const w = pc.pcWriteFile(note, 'NEW');
  ok(readFileSync(note, 'utf8') === 'KEEP', 'pcWriteFile 默认不覆盖既有文件', w);
  ok(w.includes('note-1.txt') && /没有覆盖/.test(w), '返回值里说明改写成了 note-1.txt', w);
  ok(pc.verifyArtifact(join(TMPD, 'note-1.txt')).ok, 'note-1.txt 真的写出来了（有产物证据）');

  const own2 = join(TMPD, 'own-overwrite.txt');
  writeFileSync(own2, 'OLD', 'utf8');
  const t2 = pc.ensureSafeOutputPath(own2, { defaultName: 'own-overwrite.txt', defaultDir: TMPD, overwrite: true });
  ok(t2.ok === true && t2.path === resolve(own2), '显式 overwrite:true 且在项目/文档目录内 → 允许覆盖', JSON.stringify(t2));

  // 降级产物（HTML/CSV）也会走 uniquePath：连续占位时会一路让开
  const up = join(TMPD, 'uniq.txt');
  writeFileSync(up, 'a', 'utf8');
  writeFileSync(join(TMPD, 'uniq-1.txt'), 'a', 'utf8');
  writeFileSync(join(TMPD, 'uniq-2.txt'), 'a', 'utf8');
  ok(pc.uniquePath(up) === join(TMPD, 'uniq-3.txt'), 'uniquePath：-1/-2 都被占了 → 让到 -3', pc.uniquePath(up));

  // 项目目录 / 文档目录**之外**的既有文件（模拟主人桌面上的"新建文本文档.txt"）：哪怕 overwrite:true 也不许覆盖
  const desktop = join(process.env.USERPROFILE || 'C:\\Users\\<user>', 'Desktop');
  if (existsSync(desktop)) {
    const deskFile = join(desktop, `cyber-avatar-honesty-test-${Date.now()}.txt`);
    writeFileSync(deskFile, 'ORIGINAL-OF-MASTER', 'utf8');
    const w1 = pc.pcWriteFile(deskFile, 'TRY-OVERWRITE-1');
    ok(readFileSync(deskFile, 'utf8') === 'ORIGINAL-OF-MASTER', '项目外既有文件（桌面）：默认绝不覆盖', w1);
    ok(w1.includes(`${deskFile.slice(0, -4)}-1.txt`) || /-1\.txt/.test(w1), '默认改写成了 -1 后缀的新文件', w1);
    const w2 = pc.pcWriteFile(deskFile, 'TRY-OVERWRITE-2', { overwrite: true });
    ok(readFileSync(deskFile, 'utf8') === 'ORIGINAL-OF-MASTER', '项目外既有文件（桌面）：即使 overwrite:true 也不覆盖', w2);
    ok(/-2\.txt/.test(w2) && /绝不覆盖/.test(w2), 'overwrite:true 被拒 → 再改成 -2 后缀并说明原因', w2);
    // 清理自建文件
    for (const f of [deskFile, deskFile.replace(/\.txt$/, '-1.txt'), deskFile.replace(/\.txt$/, '-2.txt')]) {
      try { rmSync(f, { force: true }); } catch { /* ignore */ }
    }
    ok(!existsSync(deskFile), '测试文件已清理（主人的桌面没留下垃圾）');
  } else {
    console.log('  [SKIP] 没找到桌面目录，跳过"项目外既有文件"用例');
  }
}

// ============================================================
section('③ 程序化校验 auditArtifactRound（纯函数）');
{
  const lying = '爸爸，文档我写好放桌面上了，已经搞定了！';
  const a1 = agent.auditArtifactRound({
    calls: [{ name: 'write_docx', args: {} }],
    results: [failText()],
    reply: lying,
  });
  ok(a1.suspicious === true, '调了 write_docx 但没产物、没证据 → suspicious=true', a1.reason);
  ok(a1.reply.includes('（提醒：这次没有产出可验证的文件/结果，不确定是否真的完成）'), '回复里被追加了指定提醒行', a1.reply);

  const realFile = join(TMPD, 'audit-real.txt');
  writeFileSync(realFile, 'x', 'utf8');
  const a2 = agent.auditArtifactRound({
    calls: [{ name: 'write_docx', args: {} }],
    results: [pc.verifyArtifact(realFile, { what: '文档' }).text],
    reply: '写好啦',
  });
  ok(a2.suspicious === false && !a2.reply.includes('提醒：这次没有产出'), '工具返回里有成功证据 → 不追加提醒', a2.reply);

  const a3 = agent.auditArtifactRound({
    calls: [{ name: 'write_docx', args: {} }],
    results: [failText()],
    reply: `写好啦：${join(TMPD, 'real-output.txt')}`,
  });
  ok(a3.suspicious === false, '回复里带了产物路径 → 不追加提醒', a3.reply);

  const a4 = agent.auditArtifactRound({ calls: [{ name: 'qq_send', args: { text: '在' } }], results: ['已发送（message_id=1）'], reply: '在的' });
  ok(a4.suspicious === false && a4.reply === '在的', '没调产文件的工具 → 一律不追加提醒');

  const a5 = agent.auditArtifactRound({ calls: [{ name: 'pc_files', args: { action: 'read', path: 'x' } }], results: ['内容'], reply: '读到了' });
  ok(a5.suspicious === false, 'pc_files 只读（action=read）不算"产文件"');
  const a6 = agent.auditArtifactRound({ calls: [{ name: 'pc_files', args: { action: 'write', path: 'x' } }], results: [failText()], reply: '写好了' });
  ok(a6.suspicious === true, 'pc_files 写文件（action=write）算"产文件"');
  const a7 = agent.auditArtifactRound({ calls: [{ name: 'study_helper', args: { material: 'x' } }], results: ['整理好的提纲…'], reply: '整理好了' });
  ok(a7.suspicious === false, 'study_helper 没给 path（只在回复里给内容）→ 不算"产文件"，不误报');
  const a8 = agent.auditArtifactRound({ calls: [{ name: 'study_helper', args: { material: 'x', path: 'y.md' } }], results: [failText()], reply: '整理好也存好了' });
  ok(a8.suspicious === true, 'study_helper 给了 path（答应存文件）→ 算"产文件"');
}

// ============================================================
section('④ 主人通道（假 bot + 假工具 + 假模型）：工具失败时，谎报成功会被打回');
{
  const resLie = await agent.runMasterAgent({
    bot: fakeBot, cfg, gid: TEST_GID, nick: '霄', text: '帮我写个 Word 文档',
    evt: { name: '主人', user_id: '100000000', message_id: '5001', text: '帮我写个 Word 文档' },
    _chat: fakeChat({ final: () => '爸爸，文档我写好放桌面上了，已经搞定了！' }),
    overrides: { write_docx: FAIL_WRITE },
  });
  ok(!!resLie, '主人通道有返回');
  ok(!!resLie.honestyNotice && resLie.honestyNotice.includes('提醒：这次没有产出可验证的文件/结果'),
    '工具失败 + 模型说"搞定了" → 回执额外带一行提醒', JSON.stringify(resLie));
  ok(resLie.used.includes('write_docx'), '记录里确实调了 write_docx（前提成立）');

  const realOut = join(TMPD, '真正写出来的文档.txt');
  if (existsSync(realOut)) rmSync(realOut, { force: true });
  const resReal = await agent.runMasterAgent({
    bot: fakeBot, cfg, gid: TEST_GID, nick: '霄', text: '帮我写个 Word 文档',
    evt: { name: '主人', user_id: '100000000', message_id: '5002', text: '帮我写个 Word 文档' },
    _chat: fakeChat({ final: (last) => `爸爸，${last}` }),   // 模型照抄工具原话（这是"诚实"的模型）
    overrides: { write_docx: realWrite(realOut) },
  });
  ok(resReal.honestyNotice === '', '工具真的成功 → 不加提醒');
  ok(String(resReal.reply).includes(realOut), '成功时回复里带产物绝对路径', String(resReal.reply));
  ok(/\d+ 字节/.test(String(resReal.reply)), '成功时回复里带字节数', String(resReal.reply));
  ok(pc.verifyArtifact(realOut).ok, '（复核）那个文件在磁盘上真的存在且非空');
}

// ============================================================
section('⑤ 群里普通通道：最终回复会被追加提醒行；真有产物则不会');
{
  const lyingGroup = await agent.runAgent({
    bot: fakeBot, cfg, gid: TEST_GID, nick: '霄', reason: '有人跟你说话',
    context: '主人: 帮我写个文档',
    evt: { message_id: '5003', text: '帮我写个文档', name: '主人', user_id: '100000000' },
    _chat: fakeChat({ final: () => '写好啦！已经放到桌面上了～' }),
    overrides: { write_docx: FAIL_WRITE },
  });
  ok(/（提醒：这次没有产出可验证的文件\/结果，不确定是否真的完成）/.test(String(lyingGroup)),
    '谎报成功 → 群里的最终回复被追加提醒行', String(lyingGroup));

  const okFile = join(TMPD, '群里真的写出来了.txt');
  if (existsSync(okFile)) rmSync(okFile, { force: true });
  const honestGroup = await agent.runAgent({
    bot: fakeBot, cfg, gid: TEST_GID, nick: '霄', reason: '有人跟你说话',
    context: '主人: 帮我写个文档',
    evt: { message_id: '5004', text: '帮我写个文档', name: '主人', user_id: '100000000' },
    _chat: fakeChat({ final: (last) => last }),
    overrides: { write_docx: realWrite(okFile) },
  });
  ok(!/提醒：这次没有产出/.test(String(honestGroup)), '真有产物 → 不追加提醒', String(honestGroup));
  ok(String(honestGroup).includes(okFile), '真有产物 → 回复里带路径');

  const plain = await agent.runAgent({
    bot: fakeBot, cfg, gid: TEST_GID, nick: '霄', reason: '有人跟你说话',
    context: '主人: 在吗',
    evt: { message_id: '5005', text: '在吗', name: '主人', user_id: '100000000' },
    _chat: async () => ({ role: 'assistant', content: '在的～' }),
  });
  ok(plain === '在的～', '纯聊天（没调工具）→ 回复原样，不被污染', String(plain));
}

// ============================================================
section('⑥ 网络抓取退路：失败最多重试 1 次，之后给链接 + 搜索摘要');
{
  let calls = 0;
  const r1 = await agent.openPageWithRetry(async () => { calls++; return { ok: false, error: '超时' }; }, 'https://example.com/a', { sleepMs: 1 });
  ok(r1.ok === false && calls === 2, '一直失败 → 只试 2 次（原始 1 次 + 重试 1 次），不再死磕', `实际尝试 ${calls} 次`);
  ok(r1.why === '超时', '带回失败原因', String(r1.why));

  let calls2 = 0;
  const r2 = await agent.openPageWithRetry(async () => {
    calls2++;
    return calls2 === 1 ? { ok: false, error: '抓到的是空正文' } : { ok: true, text: '正文内容', title: '标题' };
  }, 'https://example.com/b', { sleepMs: 1 });
  ok(r2.ok === true && calls2 === 2 && r2.r.text === '正文内容', '第一次失败、第二次成功 → 正常拿到正文');

  const r3 = await agent.openPageWithRetry(async () => ({ ok: true, text: '正文' }), 'https://example.com/c', { sleepMs: 1 });
  ok(r3.ok === true && r3.attempts === 1, '一次就成功 → 不重试');

  const fakeWeb = {
    searchWeb: async () => ({
      ok: true,
      results: [{ title: '示例页', url: 'https://www.example.com/a', snippet: '这是摘要' }],
    }),
  };
  const fb = await agent.webOpenFallback('https://example.com/a', '超时', fakeWeb);
  ok(fb.includes('打不开这个网页') && fb.includes('https://example.com/a'), '退路文本里有"打不开"+ 原链接');
  ok(fb.includes('已经重试过 1 次') && /别再对同一个网址反复调用/.test(fb), '退路文本明确禁止继续重试');
  ok(fb.includes('来源：example.com') && fb.includes('这是摘要'), '退路文本里给了搜索摘 + 来源域名', fb);

  ok(agent.domainOf('https://www.example.com/a?b=1') === 'example.com', 'domainOf 去掉 www，取出域名', agent.domainOf('https://www.example.com/a?b=1'));
  ok(agent.domainOf('不是网址') === '未知来源', 'domainOf 对非法输入不抛异常');
}

// ============================================================
section('⑦ 攻击性闸门 + 提示词硬规则的源码断言');
{
  ok(guard.isAggressive('关你什么事，少管闲事') === true, '识别"关你什么事/少管闲事"');
  ok(guard.isAggressive('滚开，烦不烦') === true, '识别"滚开/烦不烦"');
  ok(guard.isAggressive('你是不是傻逼') === true, '识别骂人脏字');
  ok(guard.isAggressive('你算老几，管得着吗') === true, '识别质问式怼人腔');
  ok(guard.isAggressive('哼……不理你了。') === false, '不误伤小孩式反应"哼……不理你了"');
  ok(guard.isAggressive('诶？我有点听不懂……') === false, '不误伤正常软回复');
  ok(guard.softenAccusationReply('关你什么事') === guard.SOFT_ACCUSE_REPLY, '带攻击性的回话 → 换成软化句');
  ok(guard.softenAccusationReply('啊？你说啥') === '啊？你说啥', '干净的回话原样保留');

  const promptSrc = readFileSync(join(ROOT, 'src', 'prompt.js'), 'utf8');
  ok(promptSrc.includes('你的底色'), 'prompt.js 里新增了"底色：软软的小姑娘"专段');
  ok(/偶尔凶一点没关系/.test(promptSrc) && /长期性格不能这么凶/.test(promptSrc),
    'prompt.js 写明爸爸的口径："偶尔凶一点没关系，但长期性格不能这么凶"');
  ok(/第一层 · 绝对不许/.test(promptSrc) && /第二层 · 偶尔可以有/.test(promptSrc),
    'prompt.js 把语气明确分成两层（绝对不许 / 偶尔可以有）');
  ok(/30 分钟内最多 2 次/.test(promptSrc), 'prompt.js 把频率上限也告诉了模型（30 分钟 2 次）');
  ok(/越被激越要软/.test(promptSrc) && /只针对这个场景/.test(promptSrc),
    'prompt.js 指明"越被激越要软"只针对连续挑衅场景，不是全面禁凶');
  ok(/不许记仇、不许翻旧账/.test(promptSrc), 'prompt.js 写明不许把以前说过的冲话当风格延续');
  ok(/脏话和攻击性表达一律丢掉/.test(promptSrc), 'prompt.js 写明风格档案里的粗鲁措辞不要学');
  ok(/天真、好奇、黏人/.test(promptSrc) && /爱撒娇/.test(promptSrc), 'prompt.js 写明底色是天真、好奇、黏人、爱撒娇');
  ok(/不呛人、不刺人/.test(promptSrc), 'prompt.js 写明表达不同意见也要软（不呛人、不刺人）');
  ok(!/可以顶嘴/.test(promptSrc), '旧的"可以顶嘴"已删除');
  ok(!/当玩笑怼回去/.test(promptSrc), '旧的"当玩笑怼回去"已删除');
  ok(!/可以小吵两句/.test(promptSrc), '旧的"可以小吵两句"已删除');

  const botSrc = readFileSync(join(ROOT, 'src', 'bot.js'), 'utf8');
  ok(botSrc.includes('isForbiddenTone') && botSrc.includes('softenAccusationReply'), 'bot.js 被质疑路径接上了"绝对禁止"闸门');
  ok(botSrc.includes('绝不还击') && botSrc.includes('不骂回去'), 'bot.js 被质疑提示词里写明"不还击/不骂回去"');
  ok(botSrc.includes('res.honestyNotice'), 'bot.js 会把诚实校验的提醒行发给主人');
  // 闸门已从"只在两边都带攻击性时才动手"改成"对所有对外发言一律生效"，并且**分层 + 限量**
  ok(botSrc.includes('async enforceTone') && botSrc.includes('async finalizeOutgoing'),
    'bot.js 有对所有对外发言一律生效的语气闸门 enforceTone/finalizeOutgoing');
  ok(!/softenIfProvoked/.test(botSrc.replace(/^[ \t]*\/\/.*$/gm, '')),
    '旧的窄闸门 softenIfProvoked（只在对方也带攻击性时才拦）已删除');
  ok(botSrc.includes('isSassyTone') && botSrc.includes('sassAllowed') && botSrc.includes('noteSassSent'),
    'bot.js 有第二层"允许但限量"的配额逻辑（sassAllowed/noteSassSent）');
  ok(botSrc.includes('noteIncomingTone'), 'bot.js 会记"对方连续挑衅"计数（越被激越要软只针对这个场景）');

  // 分层：第一层硬拦；第二层（偶尔的小脾气）不被硬拦
  const hardBlocked = (reply) => (guard.isForbiddenTone(reply) ? guard.gentleReply(reply) : reply);
  ok(hardBlocked('你才是傻逼') === guard.gentleReply('你才是傻逼'), '第一层（脏话/辱骂）→ 走温和版兜底');
  ok(hardBlocked('哈哈哈哈') === '哈哈哈哈', '干净的回复 → 原样发（不误伤）');
  ok(hardBlocked('关你什么事') !== '关你什么事', '对方没骂人时，第一层内容也一样硬拦（不看对方脸色）');
  ok(guard.isSassyTone('哼，不跟你说了') && !guard.isForbiddenTone('哼，不跟你说了'),
    '第二层（顶嘴/小脾气）不被硬拦 —— "偶尔凶一点没关系"，频率交给 tone_gate 管');
  ok(guard.isHarshTone('哼') === true && guard.isForbiddenTone('哼') === false,
    '「哼」不算绝对禁止项（它是允许的小脾气，进第二层）');
  // 真实事故里那几句属于第一层（脏话 + 阴阳怪气式羞辱），必须全部命中
  for (const bad of ['笑够了没，狗东西喊谁呢', '我乖不乖关你啥事，你先把自己那一个字凑成句整话再说', '憋不住就出去笑，别把同事吓着']) {
    ok(guard.isForbiddenTone(bad) === true, `2026-09-25 事故原话仍被硬拦：「${bad.slice(0, 14)}…」`);
  }
  // 频率阈值必须写在配置里（爸爸要能自己调）
  const exCfg = JSON.parse(readFileSync(join(ROOT, 'config.example.json'), 'utf8'));
  ok(exCfg.behavior?.tone_gate?.sass_max_per_window === 2 && exCfg.behavior?.tone_gate?.sass_window_minutes === 30,
    '频率阈值写在 config.behavior.tone_gate（30 分钟 / 2 次，可调）');
  ok(typeof exCfg.behavior.tone_gate.provoke_streak_for_soft === 'number',
    '连续挑衅的阈值也在配置里（provoke_streak_for_soft）');

  const agentSrc = readFileSync(join(ROOT, 'src', 'agent.js'), 'utf8');
  ok(agentSrc.includes('绝不允许把"打算做"'), 'agent.js 提示词里有"绝不允许把打算做/做了一半说成已完成"');
  ok(agentSrc.includes('汇报结果时必须带上**证据**'), 'agent.js 提示词要求汇报带证据');
  ok(agentSrc.includes('没有证据就说明没验证'), 'agent.js 提示词要求"没有证据就说明没验证"');
  ok(agentSrc.includes('哪一步失败了') && agentSrc.includes('要不要再试一次'), 'agent.js 提示词要求讲清失败细节');
  ok(agentSrc.includes('auditArtifactRound') && agentSrc.includes('HONESTY_REMINDER'), 'agent.js 里有程序化校验（auditArtifactRound）');
  ok(agentSrc.includes('来源：'), 'web_search 结果里给出来源域名');

  const codeSrc = readFileSync(join(ROOT, 'src', 'coding_agent.js'), 'utf8');
  ok(codeSrc.includes('绝不允许把"打算做"'), 'coding_agent.js 提示词里有同一条硬规矩');
  ok(codeSrc.includes('没有证据就说明没验证'), 'coding_agent.js 提示词要求"没有证据就说明没验证"');
  ok(codeSrc.includes('无法验证文件是否真的写成'), 'coding_agent.js 无产物路径时会在汇报后挂提醒');
}

// ---------- 清理测试痕迹 ----------
try { clearMemory(TEST_GID); } catch { /* ignore */ }
try { rmSync(TMPD, { recursive: true, force: true }); } catch { /* ignore */ }

console.log('\n================ 结果 ================');
console.log(`通过 ${passCount} 项，失败 ${failed.length} 项`);
if (failed.length) {
  console.log('失败清单：');
  for (const f of failed) console.log(`  · ${f}`);
  process.exit(1);
}
console.log('全部通过 ✔（本测试不联网、不 spawn 进程、不会发消息）');

