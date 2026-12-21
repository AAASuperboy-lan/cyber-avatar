// 测试"主人指令通道"：大号 @剑灵 + 一句自然语言 → 剑灵自己判断并干活
// 用假 bot（不会真发消息、不会真开浏览器：CYBER_AVATAR_DRY_OPEN=1）
import { copyFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
process.env.CYBER_AVATAR_DRY_OPEN = '1';
process.env.CYBER_AVATAR_CONFIG = fileURLToPath(new URL('../data/_test_config.json', import.meta.url));
if (existsSync(new URL('../config.json', import.meta.url))) {
  copyFileSync(new URL('../config.json', import.meta.url), new URL('../data/_test_config.json', import.meta.url));
}
const { runMasterAgent } = await import('../src/agent.js');
const { loadConfig, ensureGroup } = await import('../src/config.js');

const cfg = loadConfig();
const calls = [];
const bot = {
  aiMode: 'deepseek',
  transport: {
    call: async (name, params) => { calls.push({ name, params }); return { ok: true, message_id: 424242 }; },
    getGroupMemberInfo: async () => ({ card: '群友甲', nickname: '群友甲' }),
  },
  async safeGroupSay(gid, text) { calls.push({ name: 'say', params: { gid, text } }); return '777'; },
  ownerSay() {},
};
const gid = '100000011';
const g = ensureGroup(cfg, gid);
g.self_msgs = [{ id: '555', text: '刚才那条测试消息', time: Date.now() / 1000 }];

const orders = process.argv.slice(2).length
  ? [process.argv.slice(2).join(' ')]
  : [
      '撤回上一条',
      '帮我搜一下 deepseek 是什么',
      '在电脑浏览器里打开 wsf 的直播间',
      '打开 https://example.com 给我看看',
      '顺便记一下：群里说的 wsf 是巫师飞行棋的缩写',
      '今天心情怎么样',
    ];

for (const text of orders) {
  calls.length = 0;
  console.log(`\n===== 主人说：${text} =====`);
  const res = await runMasterAgent({
    bot, cfg, gid, text, nick: '好刀啊',
    evt: { message_id: '999888', name: '好刀啊（主人）', user_id: '100000000', text },
  });
  if (!res) { console.log('  （通道失败，会回退普通回复）'); continue; }
  console.log('  判定为操作：', res.isOperation ? '是' : '否（当闲聊处理）');
  console.log('  用到的工具：', res.used.join('、') || '（无）');
  console.log('  回给主人的话：', res.reply);
  for (const c of calls) console.log('     ·', c.name, JSON.stringify(c.params).slice(0, 100));
}
