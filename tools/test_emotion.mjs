// 离线自测：情绪状态机（2026-10-31 爸爸：「增加情绪反应，语气会随情绪变化」）
import { currentEmotion, bumpEmotion, sentimentTrigger, emotionBlock, resetEmotion, EMOTIONS } from '../src/emotion.js';

let pass = 0, fail = 0;
const ok = (c, l, extra = '') => { if (c) { pass++; console.log('  ✔ ' + l); } else { fail++; console.log('  ✘ ' + l + (extra ? '   ' + extra : '')); } };

resetEmotion();
console.log('\n== ① 初始与事件推动 ==');
ok(currentEmotion().emotion === 'neutral', '一开始是平静');
bumpEmotion('praised');
let e = currentEmotion();
ok(e.emotion === 'happy' && e.intensity > 0.2, '被夸 → 开心', JSON.stringify(e));
bumpEmotion('praised');
ok(currentEmotion().intensity > e.intensity, '再被夸 → 强度累积', String(currentEmotion().intensity));

console.log('\n== ② 反向事件会抵消 ==');
resetEmotion();
bumpEmotion('insulted');
ok(currentEmotion().emotion === 'sad', '被骂 → 低落');
const before = currentEmotion().intensity;
bumpEmotion('praised', { amount: 0.1 });
ok(currentEmotion().intensity < before || currentEmotion().emotion !== 'sad', '被夸能把低落冲淡');

console.log('\n== ③ 情绪有上限 ==');
resetEmotion();
for (let i = 0; i < 12; i++) bumpEmotion('loved');
ok(currentEmotion().intensity <= 1, '反复触发不超过 1.0', String(currentEmotion().intensity));

console.log('\n== ④ 从话里读情绪色彩 ==');
const cases = [
  ['你好可爱呀', 'loved'],
  ['真棒，做得不错', 'praised'],
  ['你怎么这么笨', 'insulted'],
  ['别吵了，安静点', 'scolded'],
  ['哟，小猫娘还会这个', 'teased'],
  ['居然是这样？！', 'surprised'],
  ['哈哈哈笑死', 'laughed'],
  ['今天天气不错', ''],
];
for (const [text, want] of cases) {
  const got = sentimentTrigger(text);
  ok(got === want, `${JSON.stringify(text)} → ${want || '（不推动）'}`, `实际 ${got || '（空）'}`);
}

console.log('\n== ⑤ 提示词里的情绪段 ==');
resetEmotion();
let block = emotionBlock();
ok(block.includes('平静'), '平静时给的是"平静"口径');
ok(block.includes('不许用情绪当借口'), '★ 平静段也带约束（情绪不许当借口）');
bumpEmotion('insulted');
block = emotionBlock();
ok(block.includes('低落'), '低落时提示词写了"低落"', block.slice(0, 60));
ok(block.includes('不许用情绪当借口'), '★ 带约束：情绪不许当借口');
ok(block.includes('不要自我介绍'), '★ 不许自报心情');
ok(Object.keys(EMOTIONS).length >= 6, '情绪种类 ≥ 6', Object.keys(EMOTIONS).join(','));

console.log('\n== ⑥ 衰减（不写盘，直接验证逻辑） ==');
resetEmotion();
bumpEmotion('excited');
ok(currentEmotion().emotion === 'excited', '先兴奋起来');
// 手动把 since 往前推 3 小时（模拟过了很久）→ 应该衰减回平静
import('node:fs').then(async (fs) => {
  const p = '<repo>/data/emotion_state.json';
  const j = JSON.parse(fs.readFileSync(p, 'utf8'));
  j.since = Date.now() - 3 * 3600 * 1000;
  fs.writeFileSync(p, JSON.stringify(j, null, 2), 'utf8');
  const after = currentEmotion();
  ok(after.emotion === 'neutral' || after.intensity < 0.2, '3 小时后自己淡下去', JSON.stringify(after));

  console.log(`\n结果：${pass} 通过 / ${fail} 失败`);
  process.exit(fail ? 1 : 0);
});
