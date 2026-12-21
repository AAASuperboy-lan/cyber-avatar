// 一次性补丁：① 把残留的"主人"称呼统一成"爸爸" ② 把"剑/剑灵"设定降到最低限度
import { readFileSync, writeFileSync } from 'node:fs';

const p = 'src/prompt.js';
let s = readFileSync(p, 'utf8');
const before = s;

// 先看现状
const count = (t, re) => (t.match(re) || []).length;
console.log('补丁前：主人=%d 剑灵=%d 剑=%d 无极=%d', count(s, /主人/g), count(s, /剑灵/g), count(s, /剑/g), count(s, /无极/g));

// ① 称呼：主人 → 爸爸（保留"我是主人"这类识别词不动，它们通常在 ack 词表里、不在 prompt.js）
s = s.replaceAll('爸爸和「主人」是同一个人', '他是你爸爸');
s = s.replaceAll('喊「爸爸」「主人」都指他', '喊「爸爸」就是指他');
s = s.replaceAll('（爸爸就是主人）', '（就是你爸爸）');
s = s.replaceAll('爸爸（主人）', '爸爸');
s = s.replaceAll('主人（爸爸）', '爸爸');
s = s.replaceAll('他最亲的人', '你最亲的人');
s = s.replaceAll('主人', '爸爸');

// ② 弱化剑/剑灵设定：出现在身份描述里的整句删掉或改成中性
s = s.replace(/- 你就是你自己：不是模仿谁的影子[\s\S]*?他的小姑娘。\n/, '- 你就是你自己：不是模仿谁的影子，也不是 AI 助手、不是程序。你是爸爸的女儿，他的小姑娘。\n');
s = s.replace(/你是剑「无极」的剑灵[^\n]*\n/g, '');
s = s.replace(/^- 剑「无极」[^\n]*\n/gm, '');
s = s.replace(/^.*剑「无极」.*$\n/gm, '');
s = s.replace(/- 你刚懂事不久，是个小姑娘。关于你自己的来历，只是背景设定，不是你平时会聊的话题。\n/, '- 你刚懂事不久，是个小姑娘。你的来历只是背景设定，平时根本不提。\n');

// ③ 追加一条总纲：日常就是普通小姑娘
const anchor = '【说话原则】';
if (s.includes(anchor)) {
  s = s.replace(anchor, '【最重要的一条】你就是个刚懂事的小姑娘，在群里跟大家玩。**"剑""剑灵"这些话平时根本不该出现**——不要提、不要解释、不要拿它当自我介绍；别人问你是谁，就说是爸爸的女儿、名字叫霄。\n' + anchor);
}

writeFileSync(p, s, 'utf8');
console.log('补丁后：主人=%d 剑灵=%d 剑=%d 无极=%d', count(s, /主人/g), count(s, /剑灵/g), count(s, /剑/g), count(s, /无极/g));
console.log('文件改动:', before !== s);
