// 🖼 按群自动看图（2026-10-08 爸爸："先加按群开关，只给我指定的群开"）
//
// 规则（pc_tools.js 的 visionAutoRecognize）：
//   config.groups.<群号>.auto_vision = true  → 这个群自动看图（**不管**全局 auto_trigger）
//                              = false → 这个群不自动看
//                              没写    → 跟全局 vision.auto_trigger 走（老行为）
//
// 这个自测**不联网**：图片段指向一个不存在的 file:// 路径，
//   闸门开着 → 会去取图、取不到 → 返回一句"我试着看了但没拿到图片"
//   闸门关着 → 直接返回 null，什么都不拼
// 用法：node tools/test_group_vision.mjs
import { visionAutoRecognize } from '../src/pc_tools.js';

let pass = 0, fail = 0;
const ok = (c, l, extra = '') => { if (c) { pass++; console.log('  ✅ ' + l); } else { fail++; console.log('  ❌ ' + l + (extra ? '  → ' + extra : '')); } };

const cfgWith = ({ autoTrigger, groups = {} }) => ({
  vision: { enabled: true, mode: 'auto', auto_trigger: autoTrigger, auto_min_interval_ms: 1000, max_image_bytes: 8388608 },
  groups,
  behavior: {},
});

// 一条"图片段"消息：file 指向不存在的本地路径 → 取图必失败（离线、快）
const evtFor = (gid) => ({
  type: 'group',
  group_id: gid,
  user_id: '123456789',
  name: '测试喵',
  message_id: 'mid-' + Math.random().toString(36).slice(2),
  segments: [{ type: 'image', data: { file: 'file:///C:/definitely-not-here-' + Math.random() + '.png' } }],
});

const run = async (cfg, gid) => {
  const evt = evtFor(gid);
  const ctx = await visionAutoRecognize({ cfg, gid, evt });
  return { ctx, evt };
};

console.log('\n== ① 全局关 + 只有 A 群显式开 ==');
{
  const cfg = cfgWith({ autoTrigger: false, groups: { '111111111': { auto_vision: true }, '222222222': { name: '没设过的群' } } });
  const a = await run(cfg, '111111111');
  ok(!!a.ctx && a.ctx.includes('【'), '★ A 群（auto_vision=true）确实去看了图（全局关着也照看）', String(a.ctx).slice(0, 60));
  const b = await run(cfg, '222222222');
  ok(b.ctx === null && b.evt._imageContext === null, '没设过的群：跟全局走 = 不看', String(b.ctx));
  const c = await run(cfg, '999999999');
  ok(c.ctx === null, '别的群也不看');
  const d = await run(cfg, '');
  ok(d.ctx === null, '私聊（没有群号）也不看');
}

console.log('\n== ② 全局全开 + 显式关掉 B 群 ==');
{
  const cfg = cfgWith({ autoTrigger: true, groups: { '333333333': { auto_vision: false }, '444444444': {} } });
  const b = await run(cfg, '333333333');
  ok(b.ctx === null, '★ B 群（auto_vision=false）不看', String(b.ctx));
  const d = await run(cfg, '444444444');
  ok(!!d.ctx && d.ctx.includes('【'), '没设过的群：跟全局 = 看', String(d.ctx).slice(0, 40));
  const e = await run(cfg, '555555555');
  ok(!!e.ctx, '其他群也看');
}

console.log('\n== ③ 老行为没变：全局关、谁都没单独设 ==');
{
  const cfg = cfgWith({ autoTrigger: false, groups: {} });
  const a = await run(cfg, '666666666');
  ok(a.ctx === null, '全局关 → 谁都不看（跟改动前一致）');
}

console.log('\n== ④ 识图总闸关掉时，按群开了也不看 ==');
{
  const cfg = cfgWith({ autoTrigger: true, groups: { '777777777': { auto_vision: true } } });
  cfg.vision.enabled = false;
  const a = await run(cfg, '777777777');
  ok(a.ctx === null, '✓ vision.enabled=false 时优先关掉（一个字的图片信息都不进上下文）', String(a.ctx));
}

console.log(`\n结果：通过 ${pass} / 失败 ${fail}`);
process.exit(fail ? 1 : 0);
