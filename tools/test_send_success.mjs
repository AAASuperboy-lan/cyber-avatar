// 🧪 私聊发送的"成功/失败"判定（爸爸 2026-10-11："为什么她一边私聊发了东西给我，一边说接口错误"）
// ─────────────────────────────────────────────────────────────
// 现场（面板日志 15:40）：
//   她在群里 @ 爸爸说：「私聊没发出去——接口返回 `{"message_id":1861352815}`（常见原因：不是好友 / 被风控）」
//   —— 可那条私聊**已经发出去了**（爸爸收到了），所以她"一边发成功、一边报接口错误"。
// 根因：onebot.js 的 action() 在成功时**已经把 data 解包**（resolve(data.data ?? {})），
//   回执里只有 `{message_id:…}`，没有 status/retcode；而工具原来判 `status==='ok' || retcode===0` → 永远判失败。
// 这个自测拿 4 种真实形状盯住它：
//   ① 解包后的 `{message_id}`         → 必须算成功
//   ② 原始 `{status:'ok',retcode:0,data:{message_id}}` → 成功
//   ③ 显式失败 `{status:'failed',retcode:1200}`        → 失败
//   ④ 抛异常（未连接/超时）                            → 失败，且不许说成发过了
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
process.env.CYBER_AVATAR_CONFIG = process.env.CYBER_AVATAR_CONFIG || join(ROOT, 'data', 'tmp', 'send_ok_cfg.json');
process.env.CYBER_AVATAR_PANEL_LOG = join(ROOT, 'data', 'tmp', 'send_ok_panel.log');
import { writeFileSync, mkdirSync } from 'node:fs';
mkdirSync(join(ROOT, 'data', 'tmp'), { recursive: true });
const cfg = {
  owner_qq: '100000001', target_qq: '100000000', master_qq: '100000000', spirit_name: '霄',
  napcat: { self_id: '100000001' }, behavior: {}, groups: {}, vision: {}, pc: {}, agent: {},
};
writeFileSync(process.env.CYBER_AVATAR_CONFIG, JSON.stringify(cfg, null, 2), 'utf8');

const A = await import(new URL('../src/agent.js', import.meta.url).href);
const { loadConfig } = await import(new URL('../src/config.js', import.meta.url).href);
const C = loadConfig();

let pass = 0, fail = 0;
const ok = (cond, label, extra = '') => { if (cond) { pass++; console.log('  ✔ ' + label); } else { fail++; console.log('  ✘ ' + label + (extra ? '   → ' + extra : '')); } };
const section = (t) => console.log('\n== ' + t + ' ==');

function makeBot(callImpl) {
  return {
    transport: { name: 'stub', call: callImpl, isConnected: () => true },
    ownerSay() {}, safeGroupSay: async () => 'mid',
  };
}
const ctx = (bot) => ({ bot, cfg: C, gid: 'dm_100000000', evt: { type: 'private', user_id: '100000000' }, who: 'master', roundInfo: null });

section('① 解包后的 {message_id}（就是 15:40 那次的真实回执）');
{
  const bot = makeBot(async () => ({ message_id: 1861352815 }));
  const out = await A.execTool('qq_send_private', { text: '总结给你' }, ctx(bot));
  console.log('  工具返回：' + String(out).replace(/\n/g, ' ⏎ ').slice(0, 160));
  ok(!/没发出去|接口返回/.test(out), '★ 不再误报"私聊没发出去"');
  ok(/已私聊发给/.test(out) && /message_id=1861352815/.test(out), '★ 明确写出"已发送 + message_id"（有回执才算数）');
  ok(A.sendSucceeded('qq_send_private', out), '★ 外层证据判定也认它是"发出去了"（不会再多发一条）');
}

section('② 原始形状（status=ok/retcode=0/data.message_id）');
{
  const bot = makeBot(async () => ({ status: 'ok', retcode: 0, data: { message_id: 999 } }));
  const out = await A.execTool('qq_send_private', { text: '原始形状' }, ctx(bot));
  ok(/已私聊发给/.test(out) && /message_id=999/.test(out), '原始形状也算成功，并取到 message_id', String(out).slice(0, 90));
  ok(A.sendSucceeded('qq_send_private', out), '外层证据判定：是');
}

section('③ 显式失败：必须如实说没发成');
{
  const bot = makeBot(async () => ({ status: 'failed', retcode: 1200, message: '不是好友' }));
  const out = await A.execTool('qq_send_private', { text: '这条发不出去' }, ctx(bot));
  console.log('  工具返回：' + String(out).slice(0, 120));
  ok(/没发出去/.test(out), '★ 显式失败 → 如实说"没发出去"');
  ok(!A.sendSucceeded('qq_send_private', out), '外层不会误以为发出去了');
}

section('④ 抛异常（未连接/超时）');
{
  const bot = makeBot(async () => { throw new Error('未连接 NapCat'); });
  const out = await A.execTool('qq_send_private', { text: '连不上' }, ctx(bot));
  ok(/异常|没做成/.test(out) && !/已私聊发给/.test(out), '抛异常 → 说"没做成"，绝不写成发过了', String(out).slice(0, 90));
  ok(!A.sendSucceeded('qq_send_private', out), '外层证据判定：否');
}

console.log(`\n结果：${pass} 通过 / ${fail} 失败\n`);
process.exit(fail ? 1 : 0);
