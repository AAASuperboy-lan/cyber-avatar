// 离线自测：皮套情绪识别（2026-10-30 新增）
// 她每发一句话，从正文里嗅情绪 → 给皮套一个瞬时表情（只绑 config.pet.bind_group 那个群）
import { detectEmotion, describeEmotion } from '../src/pet_emotion.js';

let pass = 0, fail = 0;
const ok = (c, l, extra = '') => { if (c) { pass++; console.log('  ✔ ' + l); } else { fail++; console.log('  ✘ ' + l + (extra ? '   ' + extra : '')); } };
const section = (t) => console.log('\n== ' + t + ' ==');

section('① 能读出情绪');
{
  const cases = [
    ['嘿嘿，爸爸你回来啦喵～', 'happy'],
    ['好耶！', 'happy'],
    ['哼！不许这么说', 'angry'],
    ['欸？真的吗？！', 'surprised'],
    ['呜…有点难过', 'sad'],
    ['我最喜欢你了喵～', 'love'],
    ['抱抱，贴贴', 'love'],
  ];
  for (const [text, want] of cases) {
    const e = detectEmotion(text);
    ok(e.emotion === want, `${JSON.stringify(text)} → ${want}`, `实际 ${e.emotion || '（无）'}`);
  }
}

section('② 不乱判（宁可不发，也别乱闪）');
{
  const quiet = ['青茉粉丝群（100000005）已关闭', '好的。', '！', '', '这个视频 21 分钟，播放 233', '明天见'];
  for (const t of quiet) {
    const e = detectEmotion(t);
    ok(!e.emotion, `${JSON.stringify(t)} → 不判（无情绪）`, `实际判成 ${e.emotion}`);
  }
}

section('③ 边界与说明');
{
  ok(detectEmotion(null).emotion === '', 'null 不崩');
  ok(/没读出情绪/.test(describeEmotion({ emotion: '' })), '没情绪时描述正确');
  const e = detectEmotion('哼！不许这么说');
  ok(e.score >= 2, '分数达到阈值（≥2）才有输出', String(e.score));
  ok(describeEmotion(e).includes('小生气'), '人话里有"小生气"', describeEmotion(e));
}

console.log(`\n结果：${pass} 通过 / ${fail} 失败`);
process.exit(fail ? 1 : 0);
