// 离线/半在线自测：Agent 工具层（QQ + 浏览器）
import { copyFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
process.env.CYBER_AVATAR_CONFIG = fileURLToPath(new URL('../data/_test_config.json', import.meta.url));
// ⚠ 2026-10-11：本测试会真的调工具（含一条故意编的假工具名「不存在的工具」）→ 开发者模式开着时
//   这些调用会写进她真实的 data/dev/toolcalls.jsonl（实测混进 20 条），把开发日志指到 data/tmp。
process.env.CYBER_AVATAR_DEV_DIR = fileURLToPath(new URL('../data/tmp/devlogs', import.meta.url));
if (existsSync(new URL('../config.json', import.meta.url))) {
  copyFileSync(new URL('../config.json', import.meta.url), new URL('../data/_test_config.json', import.meta.url));
}
const { toolSchemas, execTool, runAgent } = await import('../src/agent.js');
const { loadConfig, ensureGroup } = await import('../src/config.js');

const cfg = loadConfig();
const calls = [];
const bot = {
  aiMode: 'deepseek',
  transport: {
    call: async (name, params) => { calls.push({ name, params }); return { ok: true, message_id: 999, notices: [] }; },
    getGroupMemberInfo: async () => ({ card: '群友甲', nickname: '群友甲' }),
  },
  async safeGroupSay(gid, text) { calls.push({ name: 'say', params: { gid, text } }); return '888'; },
  ownerSay() {},
};
const gid = '100000011';
const g = ensureGroup(cfg, gid);
g.self_msgs = [
  { id: '111', text: '在的，怎么啦', time: Date.now() / 1000 },
  { id: '222', text: '哈哈哈哈哈', time: Date.now() / 1000 },
];

console.log('--- 工具清单 ---');
for (const t of toolSchemas(cfg)) console.log('  ', t.function.name, '—', t.function.description.slice(0, 40));

const cases = [
  ['qq_send', { text: '在的', reply_to: '12345' }],
  ['qq_recall', { message_id: '111' }],
  ['qq_recall_last', { n: 1 }],
  ['qq_emoji_like', { message_id: '12345', emoji_id: 76 }],
  ['qq_poke', { qq: '100000000' }],
  ['qq_member_info', { qq: '100000000' }],
  ['qq_recent', { n: 5 }],
  ['qq_remember', { text: '群里喜欢用……表示无语' }],
  ['qq_remember_person', { qq: '100000000', text: '喜欢说"有一说一"' }],
  ['qq_history_search', { keyword: '在吗', days: 7 }],
  ['qq_group_notice', {}],
  ['qq_ban', { qq: '123456', seconds: 60 }],
  ['不存在的工具', {}],
];
// 🌐 web_search / web_open 是**真上网、真拉 headless 浏览器**的：默认不跑。
//    （2026-09-26 实测：跑完会留下一堆 msedge 子进程，把测试进程的退出拖住 —— 有时 6 秒退，有时 180 秒都不退。）
//    想验证这两个工具就显式加 --live。
if (process.argv.includes('--live')) {
  cases.push(['web_search', { query: 'DeepSeek' }], ['web_open', { url: 'https://example.com' }]);
}

console.log('\n--- 工具执行 ---');
for (const [name, args] of cases) {
  let out;
  try { out = await execTool(name, args, { bot, cfg, gid, nick: '好刀啊', evt: { message_id: '12345', text: '在吗', name: '群友甲' } }); }
  catch (e) { out = 'EXCEPTION: ' + e.message; }
  console.log(`\n> ${name} → ${String(out).slice(0, 200)}`);
}

console.log('\n--- 实际调用 NapCat 的动作 ---');
for (const c of calls) console.log('  ', c.name, JSON.stringify(c.params).slice(0, 110));

// 在线部分：真实跑一次 Agent（用假 bot，消息不会真的发出去）
if (cfg.deepseek?.api_key && process.argv.includes('--live')) {
  console.log('\n--- 在线跑一轮 Agent（假 bot，不会真发消息） ---');
  const out = await runAgent({
    bot, cfg, gid, nick: '好刀啊', reason: '有人问你在不在',
    context: '群友甲: 在吗\n好刀啊: 在的\n群友甲: 帮我查一下 deepseek 是什么',
    evt: { message_id: '12345', text: '帮我查一下 deepseek 是什么', name: '群友甲', user_id: '1111' },
  });
  console.log('  Agent 最终回复：', out);
  console.log('  工具调用记录：', calls.filter((c) => !['say'].includes(c.name)).map((c) => c.name).join(', ') || '（没调工具）');
}
