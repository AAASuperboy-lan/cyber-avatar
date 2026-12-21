// tools/test_style_guard.mjs —— 🛡 文风护栏离线自测
// ─────────────────────────────────────────────────────────────────────────────
// 爸爸 2026-09-26 晚："她写了一篇作文，注意不要让范文影响她的说话风格。"
// 现场：爸爸在群里贴了一份 **3361 字**的《高中实用文写作训练（演讲稿写作）》范文，
//       她照着写了一篇 1100 字演讲稿。她的说话风格档案 / 本地模型语料**是从爸爸的群聊发言学的**
//       ——不拦的话，下次重建就会把"一、什么是演讲稿 演讲稿，又叫演说词…"当成"爸爸平时怎么说话"。
//
// 守住：
//   ① 判定层：长文/范文认得出来，日常短句不误伤
//   ② 语料层：**真跑一遍 export_qwen_corpus**，确认范文进不了语料、日常话还在
//   ③ 上下文层：范文在她的实时上下文里被压成"前 60 字 + 已省略"，不牵着语气走
//   ④ 记忆层：她自己的长文不当"我说过的话"注入提示词
//   ⑤ 源码层：build_profile / export_qwen_corpus 确实调用了 styleSampleOk
import { mkdirSync, readFileSync, rmSync, writeFileSync, existsSync, openSync, closeSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const TMP = join(ROOT, 'data', 'tmp', 'styleguard');
rmSync(TMP, { recursive: true, force: true });
mkdirSync(join(TMP, 'logs'), { recursive: true });
mkdirSync(join(TMP, 'qwen'), { recursive: true });

let pass = 0, fail = 0;
const ok = (cond, label, extra = '') => { if (cond) { pass++; console.log('  ✔ ' + label); } else { fail++; console.log('  ✘ ' + label + (extra ? '   ' + extra : '')); } };
const section = (t) => console.log('\n== ' + t + ' ==');

const { longFormInfo, styleSampleOk, compressForContext } = await import(new URL('../src/style_guard.js', import.meta.url).href);

// 真实范文（从群里那条 3361 字消息里截一段当样本）
const ESSAY = `[@100000001] 高中实用文写作训练（演讲稿写作） 福州第三中学滨海校区 高二语文备课组校本训练材料 一、什么是演讲稿 演讲稿，又叫演说词，是在公开场合发表讲话时使用的文稿。它既要有说服力，又要有感染力。 二、演讲稿的特点 1、针对性。演讲是面向特定听众的，话题必须贴近听众关心的问题。 2、口语化。演讲稿要适合口头表达，句子不能太长。 同学们，写演讲稿时要注意开头要有称呼，结尾要有号召。`;
const NORMAL = [
  '今晚吃啥', '有一说一，这个确实', '我困了，先睡咯', '诶你怎么不说话', 'hhhhhhh 笑死',
  '行行行，那就这样', '我去，这也太离谱了', '明天记得把文档发我',
];

section('① 判定：长文/范文认得出来，日常话不误伤');
const e = longFormInfo(ESSAY);
console.log('  范文判定：', JSON.stringify(e));
ok(e.long === true, `3361 字那种范文被判为长文（${e.why}）`);
ok(!styleSampleOk(ESSAY), '范文不能当风格素材');
for (const t of NORMAL) ok(styleSampleOk(t), `日常话可以当素材：${t}`, JSON.stringify(longFormInfo(t)));
ok(!styleSampleOk(''), '空串不算素材');
// 长度一条线：超过 150 字就够长了（哪怕不是范文体）
const longPlain = '今天真的发生了很多事情，'.repeat(15);
ok(longFormInfo(longPlain).long === true, `纯长句也算长文（${longFormInfo(longPlain).chars} 字）`);
// 小标题/编号/称呼这类"书面体"痕迹
ok(longFormInfo('一、什么是演讲稿').long === true, '带「一、」小标题 → 范文类');
ok(longFormInfo('（一）针对性强').long === true, '带「（一）」→ 范文类');
// 「同学们/大家好」这类弱标记：只有配上"够长"才算范文 —— 短的一句就是普通打招呼
const longSpeech = `同学们，大家好！今天我演讲的题目是《我们的使命》。${'我们要把这件事做好，因为这是我们的责任。'.repeat(5)}`;
ok(longFormInfo(longSpeech).long === true, '长的开场白（演讲体）→ 范文类');
ok(!longFormInfo('同学们，大家好！').long, '短短一句「同学们，大家好！」不当范文（正常打招呼不误伤）');
ok(!longFormInfo('大家好，我是新来的').long, '「大家好，我是新来的」也不算范文');
ok(!longFormInfo('我先去睡了').long, '日常短句不是长文');

section('② 上下文：范文被压成一句提示');
const compressed = compressForContext(ESSAY);
console.log('  → ' + compressed);
ok(compressed.length < 140, `压缩后只剩 ${compressed.length} 字`);
ok(compressed.includes('长文') && compressed.includes('已省略'), '带"长文 N 字，已省略"的标记');
ok(!compressed.includes('演讲稿，又叫演说词'), '范文正文不再整段出现在上下文里');
ok(compressForContext('今晚吃啥') === '今晚吃啥', '短消息原样保留（不折腾）');

section('③ 语料层：真跑一遍 export_qwen_corpus');
{
  // 造一份假日志：爸爸的日常话 + 那条 3361 字范文（都是"爸爸"说的，最容易被学进去）
  const MASTER = '100000000';
  const rows = [
    { t: Date.now() - 60000, ai: false, uid: MASTER, name: '好刀啊', text: '今晚吃啥', self: false, mid: 'a1' },
    { t: Date.now() - 59000, ai: false, uid: '100000001', name: '霄', text: '都行呀～', self: true, ai: true, mid: 'a2' },
    { t: Date.now() - 58000, ai: false, uid: MASTER, name: '好刀啊', text: ESSAY, self: false, mid: 'a3' },
    { t: Date.now() - 57000, ai: false, uid: '100000001', name: '霄', text: '爸，《我们的使命》演讲稿写好了，1100多字，已发到群里', self: true, ai: true, mid: 'a4' },
    { t: Date.now() - 56000, ai: false, uid: MASTER, name: '好刀啊', text: '有一说一，这个确实挺离谱', self: false, mid: 'a5' },
    { t: Date.now() - 55000, ai: false, uid: '100000001', name: '霄', text: '哈哈哈哈是吧', self: true, ai: true, mid: 'a6' },
  ];
  writeFileSync(join(TMP, 'logs', '999000444.jsonl'), rows.map((r) => JSON.stringify(r)).join('\n') + '\n', 'utf8');
  const cfg = JSON.parse(readFileSync(join(ROOT, 'config.json'), 'utf8').replace(/^\uFEFF/, ''));
  writeFileSync(join(TMP, 'config.json'), JSON.stringify(cfg, null, 2), 'utf8');

  // ⚠ 这台机器上"用管道抓子进程输出"会被沙箱拒（EPERM），所以让它把输出重定向到文件再读
  const runLog = join(TMP, 'export_run.log');
  const fd = openSync(runLog, 'w');
  const r = spawnSync(process.execPath, [join(ROOT, 'tools', 'export_qwen_corpus.mjs')], {
    cwd: ROOT,
    stdio: ['ignore', fd, fd],
    env: {
      ...process.env,
      CYBER_AVATAR_CONFIG: join(TMP, 'config.json'),
      CYBER_AVATAR_LOG_DIR: join(TMP, 'logs'),
      CYBER_AVATAR_QWEN_DIR: join(TMP, 'qwen'),
      CYBER_AVATAR_EXPORT_DIR: join(TMP, 'no-exports'),
    },
  });
  closeSync(fd);
  const out = readFileSync(runLog, 'utf8');
  console.log(out.split('\n').slice(0, 3).map((l) => '  ' + l).join('\n'));
  ok(r.status === 0, `export_qwen_corpus 跑通（退出码 ${r.status}）`);
  const corpusPath = join(TMP, 'qwen', 'corpus.jsonl');
  ok(existsSync(corpusPath), '语料生成了');
  const corpus = existsSync(corpusPath) ? readFileSync(corpusPath, 'utf8') : '';
  ok(!corpus.includes('演讲稿，又叫演说词'), '★ 范文正文没进语料');
  ok(!corpus.includes('校本训练材料'), '★ 训练材料字样也没进语料');
  ok(corpus.includes('长文') && corpus.includes('已省略'), '语料里留下了"（长文 N 字，已省略）"的占位（说明是压掉的，不是漏读）');
  ok(corpus.includes('有一说一') || corpus.includes('今晚吃啥'), '爸爸的日常话照旧进语料（没误伤）');
  ok(corpus.includes('都行呀') || corpus.includes('哈哈哈哈是吧'), '她要学的语境里也有她自己的话（不再是"她的话全被删掉"）');
}

section('④ 记忆层：她自己的长文不当"我说过的话"注入');
{
  const sm = await import(new URL('../src/self_memory.js', import.meta.url).href);
  const entries = [
    { ts: Date.now() - 5000, text: '爸，《我们的使命》演讲稿写好了', via: 'reply' },
    { ts: Date.now() - 4000, text: `尊敬的老师、亲爱的同学们：大家好！今天我演讲的题目是《我们的使命》，${'我们要把这件事做好，'.repeat(30)}`, via: 'reply' },
    { ts: Date.now() - 3000, text: '哈哈哈哈是吧', via: 'reply' },
  ];
  const block = sm.renderSelfBlock(entries, { maxChars: 400 });
  console.log('  --- 注入块 ---\n' + block.split('\n').map((l) => '  ' + l).join('\n'));
  ok(/演讲稿写好了/.test(block), '短的那句还在（那是她平时的口气）');
  ok(!/尊敬的老师|亲爱的同学们/.test(block), '★ 演讲稿正文没进注入（长文被挡）');
  ok(/哈哈哈哈是吧/.test(block), '日常笑闹那句还在');
}

section('⑤ 源码层：两个打包工具确实调了护栏');
const bp = readFileSync(join(ROOT, 'tools', 'build_profile.mjs'), 'utf8');
const ex = readFileSync(join(ROOT, 'tools', 'export_qwen_corpus.mjs'), 'utf8');
ok(/style_guard\.js/.test(bp) && /styleSampleOk\(/.test(bp), 'build_profile.mjs 用了 styleSampleOk（人格档案）');
ok(/style_guard\.js/.test(ex) && /styleSampleOk\(/.test(ex), 'export_qwen_corpus.mjs 用了 styleSampleOk（语料）');
const bot = readFileSync(join(ROOT, 'src', 'bot.js'), 'utf8');
ok(/compressForContext\(/.test(bot), 'bot.js 的上下文行走了 compressForContext');
const smSrc = readFileSync(join(ROOT, 'src', 'self_memory.js'), 'utf8');
ok(/styleSampleOk\(/.test(smSrc), 'self_memory.js 注入时挡长文');
const amSrc = readFileSync(join(ROOT, 'src', 'agent_memory.js'), 'utf8');
ok(/styleSampleOk\(/.test(amSrc), 'agent_memory.js 的"我说过的话"也挡长文');

// ─────────────────────────────────────────────────────────────────────────────
section('⑥ 省略号口径：不许把"半句断句/留白不说完"学进档案（2026-10-15）');
// 现场：data/persona/style.md 里原本有两条教她"说到一半就停"的条目（人工已改对，
//   备份 data/persona/style.md.bak-2026-10-15-风格修正），但**生成器重跑一次就会学回来**。
//   这里用"假模型输出"验证落盘前的过滤：坏条目丢掉、人工改对的那种不被误删、
//   固定表头的正确口径一定在。
{
  const { fragmentStyleInfo, stripFragmentStyleLines, ELLIPSIS_RULE } = await import(new URL('../src/style_guard.js', import.meta.url).href);
  // ✗ 人工删掉的那两条原话（从备份里抄的，必须丢）
  const BAD = [
    '- 常用「难道……」单独成句，留白不说完，如「难道……」',
    '- 常用「……」单独成句表示无语',
    '- 常用省略表达：……（单独成句，表示无语或停顿）',
    '- 说到一半就用省略号收尾，表示没说完',
    '- 习惯把话留一半，用……代替后半句',
  ];
  for (const l of BAD) {
    const info = fragmentStyleInfo(l);
    ok(info.fragment === true, `★ 坏条目被认出来：${l.slice(0, 26)}`, JSON.stringify(info));
  }
  // ✓ 人工改对后的两条 + 其它正常条目（一条都不许误删）
  const GOOD = [
    '- 常用「难道……」开头，但**句子要说完**（如「难道是我理解错了……」）——省略号只放在**完整句末**，绝不半句就断',
    '- 无语时用「……」（那是一个**完整反应**，才单独成句）；要带话时省略号只放在**完整句末**，绝不半句就断',
    '- 常用「你能把……吗？」的请求句式',
    '- 常用省略号开头，如「……她就说了一句话，我就知道被你们调过了😨」',
    '- 常用语气词：呀、吧、喽、啊、呢、嘛、哦、啦、了、喵、awa',
    '- 会用「……这一块」做收尾，如「威慑力未知这一块」',
    // 🧪 这条是 2026-10-15 **第 1 次真跑**（build_profile --out 临时文件）时模型输出的原文：
    //    它会把我喂进提示词的那条硬性要求照抄成一条正文 → 只认"否定词在前"会把它误删，实测踩过。
    '- 省略号只放在完整句末（说完一整句再加）；半句断句、留白不说完、说到一半就省略号不是可模仿的风格——材料里出现过也不许学，更不许写成条目',
  ];
  for (const l of GOOD) {
    ok(fragmentStyleInfo(l).fragment === false, `★ 好条目不被误删：${l.slice(0, 26)}…`, JSON.stringify(fragmentStyleInfo(l)));
  }
  // 落盘前整段过一遍：坏的没了、好的还在
  const fakeModelOutput = ['## 标点习惯', ...BAD.slice(0, 3), ...GOOD.slice(0, 3)].join('\n');
  const r = stripFragmentStyleLines(fakeModelOutput);
  console.log('  丢掉 ' + r.dropped.length + ' 行：' + r.dropped.map((d) => d.why).join(' / '));
  ok(r.dropped.length === 3, '★ 假档案里 3 行坏条目全被丢掉', '丢掉 ' + r.dropped.length);
  ok(!/留白不说完|单独成句表示无语/.test(r.text), '★ 过滤后的档案正文里没有"留白不说完/单独成句表示无语"');
  ok(r.text.includes('句子要说完') && r.text.includes('请求句式'), '★ 正常条目一条都没丢');

  // 生成器源码层：build_profile 必须调这道闸 + 表头必须带固定口径
  const bp2 = readFileSync(join(ROOT, 'tools', 'build_profile.mjs'), 'utf8');
  ok(/stripFragmentStyleLines\(/.test(bp2), '★ build_profile.mjs 落盘前调了 stripFragmentStyleLines（防复发）');
  ok(/ELLIPSIS_RULE/.test(bp2) && /省略号口径/.test(bp2), '★ build_profile.mjs 的固定表头写上了"省略号只放在完整句末"');
  ok(/留白不说完/.test(bp2), '★ 生成提示词里明确写了"留白不说完不算风格"');
  ok(/完整句末/.test(ELLIPSIS_RULE), '口径文案本身含"完整句末"');
}

console.log(`\n结果：${pass} 通过 / ${fail} 失败`);
process.exit(fail ? 1 : 0);
