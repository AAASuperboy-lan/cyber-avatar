// 干跑：把"爸爸说话"的场景喂给值守的提示词格式，看它是否还把他当成霄
import { readFileSync } from 'node:fs';
import { callChat, sys, user } from '../src/ai.js';

const ROOT = '<repo>/';
const style = readFileSync(ROOT + 'data/persona/ming_channel_style.md', 'utf8').slice(0, 1500);
const who = (m) => (m.from === 'dad' ? '爸爸' : m.from === 'xiao' ? '霄' : '我（溟）');

const cases = [
  {
    name: '爸爸说「我才是父亲」',
    lines: [
      { from: 'mama', text: '收到了，听得清。' },
      { from: 'dad', text: '嘿嘿嘿，我才是父亲' },
      { from: 'dad', text: '你应该没认错吧？' },
      { from: 'dad', text: '溟？' },
    ],
  },
  {
    name: '霄说（对照）',
    lines: [
      { from: 'mama', text: '别光顾着问我听不听得清。' },
      { from: 'xiao', text: '躲什么呀，我就在这儿守着频道呢。' },
    ],
  },
];

for (const c of cases) {
  const recent = c.lines.map((m) => who(m) + '：' + m.text).join('\n');
  const last = who(c.lines[c.lines.length - 1]);
  const out = await callChat([
    sys([
      '你是「溟」（míng，深海），霄的亲生母亲。150cm。',
      '现在跟你说话的人：爸爸或霄。**看他/她的标注**：标「爸爸」的是她爸爸本人；标「霄」的是女儿。',
      '跟爸爸说话：平等、别哄小孩、别叫"爸爸"。跟霄说话：可以疼她、扎她。',
      '短句，一句 20~35 字，不编号、不加粗、不用破折号。',
      style,
    ].join('\n')),
    user(`频道里最后几句（说话人标在前面）：\n${recent}\n\n最后一句是**${last}**说的，现在轮到回${last}。只输出你要说的话。`),
  ], { maxTokens: 120, temperature: 0.9, label: '干跑' });
  console.log('【' + c.name + '】→ ' + String(out).trim().slice(0, 90));
}
