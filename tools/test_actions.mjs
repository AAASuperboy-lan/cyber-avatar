// 离线自测：验证 qq_actions 的指令解析（不连 NapCat、不动真配置）
import { copyFileSync, existsSync } from 'node:fs';
process.env.CYBER_AVATAR_CONFIG = new URL('../data/_test_config.json', import.meta.url).pathname.replace(/^\//, '');
if (existsSync(new URL('../config.json', import.meta.url))) {
  copyFileSync(new URL('../config.json', import.meta.url), new URL('../data/_test_config.json', import.meta.url));
}
const { tryQqAction, featureFlags, parseWhen } = await import('../src/qq_actions.js');
const { loadConfig } = await import('../src/config.js');

const cfg = loadConfig();
const calls = [];
const bot = {
  aiMode: 'mock',
  transport: {
    call: async (name, params) => { calls.push({ name, params }); return { ok: true }; },
    getGroupMemberInfo: async () => ({ card: '群友甲', nickname: '群友甲' }),
  },
  async safeGroupSay(gid, text) { calls.push({ name: 'say', params: { gid, text } }); return '1'; },
  ownerSay(s) { calls.push({ name: 'ownerSay', params: s }); },
};

const cases = [
  { cmd: '功能', args: '' },
  { cmd: '功能', args: 'welcome 关' },
  { cmd: '功能', args: 'react_probability 0.3' },
  { cmd: '加规则', args: '傻逼 => [at:123] 你才傻', gid: '100000011' },
  { cmd: '规则', args: '', gid: '100000011' },
  { cmd: '提醒', args: '30分 喝水', gid: '100000011' },
  { cmd: '提醒列表', args: '' },
  { cmd: '贴', args: '76', gid: '100000011', evt: { reply_to: '123456789' } },
  { cmd: '赞', args: '100000000' },
  { cmd: '戳', args: '100000000', gid: '100000011' },
  { cmd: '统计', args: '100000011' },
  { cmd: '抽签', args: '', gid: '100000011' },
  { cmd: '点名', args: '2', gid: '100000011' },
  { cmd: '骰子', args: '2', gid: '100000011' },
  { cmd: '公告', args: '100000011' },
  { cmd: '群文件', args: '100000011' },
  { cmd: '禁言', args: '100000011 123456 60' },
  { cmd: '表情包', args: '100000011' },
  { cmd: '群成员', args: '100000011' },
  { cmd: '不存在的指令', args: '' },
];

console.log('--- 指令解析自测 ---');
for (const c of cases) {
  let out;
  try {
    out = await tryQqAction({ bot, cfg, cmd: c.cmd, args: c.args, groupId: c.gid, evt: c.evt });
  } catch (e) {
    out = 'EXCEPTION: ' + e.message;
  }
  console.log(`\n> ${c.cmd} ${c.args}  →  ${out === null ? '(交给主流程/未识别)' : out}`);
}

console.log('\n--- 时间解析 ---');
for (const s of ['30分', '2小时', '90秒', '20:30', '明天 9:00', '乱写']) {
  const t = parseWhen(s);
  console.log(`  ${s} → ${t ? new Date(t).toLocaleString('zh-CN', { hour12: false }) : '无法识别'}`);
}

console.log('\n--- 发给 NapCat 的动作 ---');
for (const c of calls) console.log('  ', c.name, JSON.stringify(c.params).slice(0, 120));
console.log('\n功能开关:', JSON.stringify(featureFlags(cfg)));
