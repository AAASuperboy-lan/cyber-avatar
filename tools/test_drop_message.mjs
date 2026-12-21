// 离线自测：src/drop_message.js 的「该不该开口」判定（不联网、不读 config.json、不碰 data/）
// 跑法：node tools/test_drop_message.mjs      全部通过 → 退出码 0
import { judgeDropMessage, dropConfig, isNoiseText, squash, DROP_DEFAULT } from '../src/drop_message.js';

let pass = 0;
const fails = [];
function ok(name, cond, extra = '') {
  if (cond) { pass++; console.log(`  ✅ ${name}`); }
  else { fails.push(`${name}${extra ? ' → ' + extra : ''}`); console.log(`  ❌ ${name}${extra ? ' → ' + extra : ''}`); }
}

const now = Date.now();
// 假的历史记录（形状跟 memory.recentGroupMessages 一致：{text,self,t,uid}）
const mine = [{ text: '猫粮吃完了', self: true, t: now - 30000, uid: '10000' }];
const chat = [
  { text: '猫粮吃完了', self: true, t: now - 30000, uid: '10000' },
  { text: '那我去买', self: false, t: now - 20000, uid: '20001' },
];
const cfgOn = { behavior: { drop_message: { enabled: true, min_score: 35 } } };
// 同一句"打卡"已经在窗口里出现 2 次
const repeatRecent = [
  ...mine,
  { text: '打卡', self: false, t: now - 8000, uid: '20002' },
  { text: '打卡', self: false, t: now - 5000, uid: '20003' },
];

console.log('— 配置默认值 —');
{
  const d = dropConfig({});
  ok('没有配置项时默认开启', d.enabled === true);
  ok('默认阈值是 35', d.min_score === 35, String(d.min_score));
  ok('默认值表存在', DROP_DEFAULT.enabled === true);
  const off = dropConfig({ behavior: { drop_message: { enabled: false } } });
  ok('显式 false 才关', off.enabled === false);
}

console.log('— 绝不丢：@我必回 / 指令必执行 —');
{
  const r1 = judgeDropMessage({ text: '哈哈哈哈', addressed: true, recent: mine, now, cfg: cfgOn });
  ok('@她/喊她名字 → 不丢', r1.drop === false && r1.reason.includes('必回'), JSON.stringify(r1));
  const r2 = judgeDropMessage({ text: '哈哈', isOwner: true, recent: mine, now, cfg: cfgOn });
  ok('主人说的 → 不丢', r2.drop === false && r2.reason.includes('必执行'), JSON.stringify(r2));
  const r3 = judgeDropMessage({ text: '/查配置', isCommand: true, recent: mine, now, cfg: cfgOn });
  ok('指令 → 不丢', r3.drop === false, JSON.stringify(r3));
  const r4 = judgeDropMessage({ text: '哈哈哈哈', recent: mine, now, cfg: { behavior: { drop_message: { enabled: false } } } });
  ok('enabled=false → 什么都不丢', r4.drop === false && r4.enabled === false);
  const r5 = judgeDropMessage({ text: '哈哈哈哈', recent: mine, now, cfg: { behavior: { drop_message: { min_score: 0 } } } });
  ok('阈值调到 0 → 不丢（可调参生效）', r5.drop === false, JSON.stringify(r5));
}

console.log('— 该丢：闲聊 / 重复 / 回声 / 没被@且无关 —');
{
  const r1 = judgeDropMessage({ text: '哈哈哈哈', recent: mine, now, cfg: cfgOn });
  ok('纯闲聊 → 丢 + 说明原因', r1.drop === true && r1.reasons.some((x) => x.includes('闲聊')), JSON.stringify(r1));

  const r2 = judgeDropMessage({ text: '[图片]', recent: mine, now, cfg: cfgOn });
  ok('纯图片/表情 → 丢', r2.drop === true && r2.reason.includes('没有文字内容'), JSON.stringify(r2));

  const rep = repeatRecent;
  const r3 = judgeDropMessage({ text: '打卡', recent: rep, now, cfg: cfgOn });
  ok('同一句第 3 次 → 丢（重复）', r3.drop === true && r3.reasons.some((x) => x.includes('重复')), JSON.stringify(r3));

  const r4 = judgeDropMessage({ text: '猫粮吃完了', recent: mine, now, cfg: cfgOn });
  ok('跟自己刚说过的一模一样 → 丢（回声）', r4.drop === true && r4.reasons.some((x) => x.includes('回声')), JSON.stringify(r4));

  const r5 = judgeDropMessage({ text: '今天股市又跌了三百点', recent: mine, now, cfg: cfgOn });
  ok('没被@且跟她无关 → 丢', r5.drop === true && r5.reasons.some((x) => x.includes('无关')), JSON.stringify(r5));
}

console.log('— 该留：还在这话头上 / 真在问事 —');
{
  const r1 = judgeDropMessage({ text: '猫粮我买了吧', recent: mine, now, cfg: cfgOn });
  ok('话题相关（含关键词）→ 不丢', r1.drop === false, JSON.stringify(r1));
  const r2 = judgeDropMessage({ text: '这个怎么弄', recent: mine, now, cfg: cfgOn });
  ok('在问事 → 不丢', r2.drop === false && r2.score >= 35, JSON.stringify(r2));
  const r3 = judgeDropMessage({ text: '有人买到新出的那个猫粮吗', recent: mine, now, cfg: cfgOn });
  ok('提问 + 相关 → 分数高', r3.drop === false && r3.score >= 70, JSON.stringify(r3));
  const r4 = judgeDropMessage({ text: '打卡', recent: repeatRecent, now, cfg: { behavior: { drop_message: { repeat_threshold: 5 } } } });
  ok('repeat_threshold 调大 → 不再算"重复"', !r4.reasons.some((x) => x.includes('重复')), JSON.stringify(r4));
  const r5 = judgeDropMessage({ text: '打卡', recent: repeatRecent, now, cfgOn });
  ok('默认 threshold=3 时同一句算重复', r5.reasons.some((x) => x.includes('重复')), JSON.stringify(r5));
}

console.log('— 工具函数 —');
{
  ok('squash 去掉 @ 和标点', squash('@霄 哈哈哈！！！') === '霄哈哈哈' || squash('@霄 哈哈哈！！！') === '哈哈哈', squash('@霄 哈哈哈！！！'));
  ok('isNoiseText: +1 算闲聊', isNoiseText('+1') === true);
  ok('isNoiseText: 555 算闲聊', isNoiseText('555') === true);
  ok('isNoiseText: 正常一句话不算闲聊', isNoiseText('明天几点集合') === false);
}

console.log('');
if (fails.length) {
  console.log(`❌ 失败 ${fails.length} 项 / 通过 ${pass} 项`);
  for (const f of fails) console.log('   · ' + f);
  process.exit(1);
} else {
  console.log(`✅ 全部通过（${pass} 项）`);
}
