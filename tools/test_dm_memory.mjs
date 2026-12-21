// 离线自测：**私聊记忆**（爸爸 2026-10-14：「我发现对我自己的私聊好像没有记忆」）
//
// 现场（改之前的代码）：爸爸的每句私聊**一直在写**（bot.js 收到私聊就 recordGroupMessage('dm_<他的QQ>')），
//   但主人指令通道那条路 gid 是空的（bot.js: handleOwnerCommand → runMasterAgent gid:''），
//   而 runMasterAgent 里三行 `gid ? … : []` 把**所有上下文**一起跳过了 →
//   提示词里只剩 system + 当前这一句（实测 data/dev/prompts.jsonl：msgs=2），
//   于是她在群里刚讲完"电磁波谱/高考考点"，1 秒后在私聊里反问"这个考点是哪个呀？"。
//   时间窗也是坑：私聊很稀（实测上一条距当前 120 分钟），沿用群聊那 10 分钟窗 = 给了也等于没给。
//
// 这个自测必须满足：
//   ① 私聊里**能看到爸爸自己前几句私聊原话**（这是"有记忆"的最低标准）；
//   ② 她自己说过的话也在；
//   ③ 太老的（超过私聊时间窗）**不许**出现 —— 两边都要卡住，才说明窗口真的是按私聊放宽的；
//   ④ 她仍然"在私聊里"（不许因为读了 dm_ 键就变成"群 dm_xxx"），当前这句被钉在最后一行。
//
// 全程离线：不 spawn 进程、不联网、不启动机器人；配置/日志/私聊原文/记忆全部指向临时目录，
// **绝不碰 data/logs/dm_<真号>.jsonl**。
// 用法：node tools\test_dm_memory.mjs
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const TMP = join(ROOT, 'data', 'tmp', 'dmmem');
const LOGS = join(TMP, 'logs');
for (const d of [TMP, LOGS, join(TMP, 'persona')]) { rmSync(d, { recursive: true, force: true }); mkdirSync(d, { recursive: true }); }

// ---- 环境：必须在 import 之前设置（否则模块顶层的路径常量就已经指向真数据了）----
process.env.CYBER_AVATAR_CONFIG = join(TMP, 'config.json');
process.env.CYBER_AVATAR_PANEL_LOG = join(TMP, 'panel_log.txt');
process.env.CYBER_AVATAR_AGENT_MEMORY = join(TMP, 'agent_memory.json');
process.env.CYBER_AVATAR_TASKS_DIR = join(TMP, 'persona');
process.env.CYBER_AVATAR_LOG_DIR = LOGS;         // ★ 会话原文日志（dm_<QQ>.jsonl）也指到临时目录

let pass = 0, fail = 0;
const ok = (c, l, extra = '') => { if (c) { pass++; console.log('  ✅ ' + l); } else { fail++; console.log('  ❌ ' + l + (extra ? '  → ' + extra : '')); } };
const section = (t) => console.log('\n' + t);

const realCfg = JSON.parse(readFileSync(join(ROOT, 'config.json'), 'utf8'));
const TEST_MASTER = '2284999999';                // 假爸爸（测试专用号，绝不碰真号的真日志）
const cfgObj = {
  ...realCfg,
  owner_qq: TEST_MASTER, master_qq: TEST_MASTER, target_qq: TEST_MASTER,
  deepseek: { ...(realCfg.deepseek || {}), api_key: 'test-key-not-real' },   // 假 key：漏注入只会报错，绝不打真接口
  agent: { ...(realCfg.agent || {}), enabled: true },
  groups: {},
};
writeFileSync(process.env.CYBER_AVATAR_CONFIG, JSON.stringify(cfgObj, null, 2), 'utf8');
writeFileSync(process.env.CYBER_AVATAR_PANEL_LOG, '', 'utf8');

// ---- 造私聊原文：都**早于 10 分钟**（默认群聊窗口），用来证明"私聊的时间窗被放宽了"----
const now = Date.now();
const dmLine = (minAgo, self, text) => JSON.stringify({
  t: now - minAgo * 60000,
  sender: self ? '霄' : '爸爸',
  uid: self ? '10001' : TEST_MASTER,
  self,
  text,
});
const DM_FILE = join(LOGS, 'dm_' + TEST_MASTER + '.jsonl');
writeFileSync(DM_FILE, [
  dmLine(900, false, 'MARK_太老 很久以前说过的一句（超出私聊窗口，不该出现）'),
  dmLine(200, false, 'MARK_A 我明天下午三点要去医院复查'),
  dmLine(190, true, 'MARK_B 记住啦爸爸，明天下午三点复查，我到时候提醒你'),
  dmLine(120, false, 'MARK_C 记得带医保卡'),
].join('\n') + '\n', 'utf8');
console.log(`临时私聊原文：${DM_FILE}（4 条，含 1 条 900 分钟前的"太老"）`);

// ---- import 真代码 ----
const agent = await import(new URL('../src/agent.js', import.meta.url).href);
const { loadConfig } = await import(new URL('../src/config.js', import.meta.url).href);
const cfg = loadConfig();

// 假模型：把收到的整份 messages 抓下来（runMasterAgent 支持 _chat 注入）
function captureChat() {
  const box = { all: '', msgs: null };
  box.fn = async (messages = []) => {
    box.msgs = messages;
    box.all = (messages || []).map((m) => String(m && m.content ? m.content : '')).join('\n');
    return { role: 'assistant', content: '好，我记着呢' };
  };
  return box;
}

// ============================================================
section('① 私聊一轮（真机那条路：gid 为空）里，爸爸前几句私聊必须进提示词');
const spy = captureChat();
const evt = {
  message_id: '9001', name: '爸爸', user_id: TEST_MASTER, type: 'private',
  text: '我明天几点去哪？', time: Math.floor(now / 1000),
};
let res = null;
try {
  res = await agent.runMasterAgent({
    bot: {}, cfg, gid: '', text: '我明天几点去哪？', evt, nick: '爸爸', _chat: spy.fn,
  });
} catch (e) {
  ok(false, 'runMasterAgent 跑通了（没抛异常）', e.message);
}
const all = spy.all || '';
ok(!!all, '拿到了这一轮真的提示词', all ? `${all.length} 字` : '(空)');
ok(all.includes('MARK_A'), '★ 爸爸上一句私聊原话进了提示词（这就是"没记忆"的病根）',
  all.includes('MARK_A') ? '' : '整份提示词里找不到 MARK_A');
ok(all.includes('MARK_C'), '★ 更早那句也在（MARK_C）');
ok(all.includes('MARK_B'), '★ 她自己回过的话也在（MARK_B）');
ok(all.includes('刚刚·就是这条'), '★ 当前这句被钉在最后一行（不是被时间窗滤掉）', '');

section('② 时间窗：私聊要放宽，但**不能变成"什么都给"**');
ok(!all.includes('MARK_太老'), '★ 900 分钟前那条**没有**进来（私聊窗口有上限，不是全量倒进去）');

section('③ 她仍然"在私聊里"——读了 dm_ 键也不许变成"群 dm_xxx"');
ok(all.includes('现在爸爸在私聊对你说话'), '★ 身份仍是"私聊"', all.match(/现在爸爸在[^，。]{0,20}/)?.[0] || '');
ok(!all.includes('群 dm_'), '★ 提示词里没冒出内部键"群 dm_xxx"');
ok(all.includes('私聊') && !/【最近 \d+ 分钟内的群消息/.test(all),
  '★ 上下文那段的措辞是"私聊"，不是"群消息"',
  all.match(/【最近 \d+ 分钟内的[^】]*】/)?.[0] || '(没找到那段)');

section('④ 群聊那条路没被带坏（同一个函数，群里的上下文照旧）');
{
  const spy2 = captureChat();
  const gid = '999000321';
  writeFileSync(join(LOGS, gid + '.jsonl'), [
    dmLine(3, false, 'MARK_群 群里刚说的一句'),
    dmLine(2, true, 'MARK_群_她 她在群里回的'),
  ].join('\n') + '\n', 'utf8');
  await agent.runMasterAgent({
    bot: {}, cfg, gid, nick: '霄', text: '在吗',
    evt: { message_id: '9002', name: '爸爸', user_id: TEST_MASTER, text: '在吗', group_id: gid, time: Math.floor(now / 1000) },
    _chat: spy2.fn,
  });
  const all2 = spy2.all || '';
  ok(all2.includes('MARK_群'), '★ 群里：上下文照旧（MARK_群 在）', '');
  ok(/【最近 \d+ 分钟内的群消息/.test(all2), '★ 群里那段的措辞仍是"群消息"', all2.match(/【最近 [^】]*】/)?.[0] || '');
}

rmSync(TMP, { recursive: true, force: true });
console.log(`\n结果：通过 ${pass} / 失败 ${fail}`);
process.exit(fail ? 1 : 0);
