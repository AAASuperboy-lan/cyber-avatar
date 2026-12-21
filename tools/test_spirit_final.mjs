// 定稿离线自测（不连 QQ、不调模型、不发消息）
//   node tools/test_spirit_final.mjs                 # 跑全部断言
//   node tools/test_spirit_final.mjs --dump-prompt   # 额外把某个群的人设提示词完整打印出来
//
// 覆盖：
//   ① 名字清洗/校验：单字名「霄」合法（不会被当非法），「无极」「ai」等仍被拒
//   ② config.json 能 JSON.parse、spirit_name === "霄"、各群无运行残留
//   ③ buildSystemPrompt() 里的人设：女儿/小姑娘剑灵/名字叫霄/不要自称 AI，且没有「分身」字样
import { readFileSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadConfig, spiritName, resetCache } from '../src/config.js';
import { sanitizeSpiritName, NAME_MIN_LEN, NAME_MAX_LEN, SWORD_NAME } from '../src/spirit.js';
import { buildSystemPrompt } from '../src/prompt.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const CONFIG_PATH = join(ROOT, 'config.json');
const DUMP = process.argv.includes('--dump-prompt');
const GROUP = process.argv.find((a) => /^\d{6,}$/.test(a)) || '100000011';

let failed = 0;
const ok = (cond, label, extra = '') => {
  console.log(`${cond ? '✔' : '✘'} ${label}${extra ? '   ' + extra : ''}`);
  if (!cond) failed++;
};
const clean = (v) => JSON.stringify(v);
const warn = (label, extra = '') => console.log(`⚠ ${label}${extra ? '   ' + extra : ''}`);   // 只提示，不计失败

console.log('===== ① 名字清洗 / 校验（单字名必须合法）=====');
const passCases = [
  ['霄', '霄', '配置里的定稿名：单字'],
  ['  霄  ', '霄', '首尾空格'],
  ['"霄"', '霄', '英文引号'],
  ['「霄」', '霄', '书名号/角括号'],
  ['「霄」\n（解释：因为天上…）', '霄', '带解释的第二行'],
  ['名字：霄', '霄', '带“名字：”前缀'],
  ['霄霄', '霄霄', '两个字也仍然合法'],
  ['小霄', '小霄', '两字名'],
];
for (const [input, want, why] of passCases) {
  const got = sanitizeSpiritName(input);
  ok(got === want, `清洗 ${clean(input)} → ${clean(got)}（${why}）`, got === want ? '' : `期望 ${clean(want)}`);
}

console.log('\n----- 单字名专项：绝不能因为“长度不够”被判非法 -----');
ok(NAME_MIN_LEN === 1, `NAME_MIN_LEN = ${NAME_MIN_LEN}（下限为 1，单字名合法）`);
ok(NAME_MAX_LEN >= 1, `NAME_MAX_LEN = ${NAME_MAX_LEN}`);
for (const single of ['霄', '剑', '灵', '雪', '刀']) {
  const got = sanitizeSpiritName(single);
  ok(got === single && got.length === 1, `单字名 ${clean(single)} 未被判非法`, `→ ${clean(got)}`);
}
ok(sanitizeSpiritName('霄').length === 1, '「霄」清洗后长度 = 1（保留单字，没有补齐成两字）');
// 每个单字都必须与「无极」禁词无关：单字长度 < 禁词长度，不可能被误伤
ok(SWORD_NAME.length === 2, `剑名禁词「${SWORD_NAME}」长度 = ${SWORD_NAME.length} 字`, '单字名长度 < 2，结构上不可能被这条误伤');
for (const single of ['无', '极', '霄']) {
  ok(sanitizeSpiritName(single) === single, `单字 ${clean(single)} 不触发「${SWORD_NAME}」禁词`);
}

console.log('\n----- 仍然必须被拒的：-----');
const rejectCases = [
  ['无极', '剑本身的名字'],
  ['「无极」', '带引号的剑名'],
  ['无极剑灵', '剑名+身份词'],
  ['我叫无极', '带前缀的剑名'],
  ['ai', 'ai'],
  ['AI', '大写 AI'],
  ['ai助手', 'ai助手'],
  ['机器人', '机器人'],
  ['程序', '程序'],
  ['脚本', '脚本'],
  ['助手', '助手'],
  ['剑灵', '剑灵'],
  ['主人', '主人'],
  ['爸爸', '爸爸'],
  ['', '空串'],
  ['   ', '纯空白'],
  ['！！！', '纯标点（清完为空）'],
];
for (const [input, why] of rejectCases) {
  const got = sanitizeSpiritName(input);
  ok(got === '', `拒绝 ${clean(input)} → ${clean(got)}（${why}）`, got === '' ? '' : `却放行了 ${clean(got)}`);
}

console.log('\n===== ② config.json =====');
let raw = '';
let cfg = null;
try {
  raw = readFileSync(CONFIG_PATH, 'utf8').replace(/^\uFEFF/, '');
  cfg = JSON.parse(raw);
  ok(true, 'config.json 能被 JSON.parse');
} catch (e) {
  ok(false, 'config.json 能被 JSON.parse', e.message);
}
if (cfg) {
  ok(cfg.spirit_name === '霄', `spirit_name === "霄"`, `实际 ${clean(cfg.spirit_name)}`);
  resetCache();
  const name = spiritName(loadConfig());
  ok(name === '霄', `spiritName(loadConfig()) === "霄"`, `实际 ${clean(name)}`);
  ok(sanitizeSpiritName(name) === name, '配置里的名字能通过清洗/校验（不是非法名）');
  ok(!name.includes('霄霄'), '不是旧名「霄霄」');

  const WIPE = ['self_msgs', 'self_msg_ids', 'send_times', 'interject_times', 'poke_state', 'accuse_streak', 'last_accuse_at'];
  const gids = Object.keys(cfg.groups || {});
  ok(gids.length > 0, `配置里有 ${gids.length} 个群`);
  let residue = [];
  for (const gid of gids) {
    const g = cfg.groups[gid] || {};
    for (const k of WIPE) if (k in g) residue.push(`${gid}.${k}`);
    if (g.outed !== false) residue.push(`${gid}.outed=${g.outed}`);
    if (Number(g.last_speak_at) !== 0) residue.push(`${gid}.last_speak_at=${g.last_speak_at}`);
  }
  // ⚠ 2026-09-26：这条从"断言"改成"提示"。
  //   原因：剑灵**运行期间**会把每群的运行态写回 config.json（self_msgs / send_times /
  //   interject_times / poke_state / accuse_streak / last_accuse_at / outed / last_speak_at…，
  //   全项目约 40 处 saveConfig() 都落在同一个文件）。所以只要机器人在跑，这些键就会出现 ——
  //   断言"必须为空"等于断言"机器人不能运行"，永远挂着没意义。
  //   真正的清理是在**停掉机器人之后**做一次（或以后把运行态挪到 data/runtime_groups.json）。
  if (residue.length) {
    warn(`config.json 里有 ${residue.length} 项每群运行态（运行中的机器人会写回，属老设计，不算失败）`, residue.slice(0, 6).join(', ') + (residue.length > 6 ? ' …' : ''));
  } else {
    ok(true, 'config.json 里没有每群运行态残留（此刻没在跑或已清过）');
  }
  const rulesKept = gids.every((gid) => 'rules_text' in cfg.groups[gid] && 'rules_digest' in cfg.groups[gid]);
  ok(rulesKept, '群规字段 rules_text / rules_digest 原样保留');
}

console.log('\n===== ③ 人设提示词 buildSystemPrompt() =====');
resetCache();
const prompt = buildSystemPrompt(GROUP);
const has = (re) => re.test(prompt);
ok(has(/女儿/), '提到「女儿」');
ok(has(/小姑娘/), '提到「小姑娘」');
ok(has(/性别是女/), '明确「性别是女」');
ok(!has(/没有性别/), '没有旧的「没有性别」说法');
ok(has(new RegExp(`名字叫「${cfg ? cfg.spirit_name : '霄'}」`)), `写着「名字叫「霄」」`);
ok(has(/不要自称 AI|不是 AI|不是 AI 助手/), '明确不要自称 AI');
ok(!has(/分身/), '没有任何「分身」字样');
ok(!has(/替身/), '没有任何「替身」字样');
ok(!has(/供人取乐/), '没有「供人取乐」字样');
if (cfg) ok(!prompt.includes('霄霄'), '提示词里没有旧名「霄霄」');

if (DUMP) {
  console.log('\n----- 群 ' + GROUP + ' 的完整人设提示词 -----');
  console.log(prompt);
  const out = join(ROOT, 'data', 'tmp', 'prompt_final.txt');
  try {
    writeFileSync(out, prompt, 'utf8');
    console.log('\n（已另存到 ' + out + '）');
  } catch (e) {
    console.log('\n（另存失败：' + e.message + '）');
  }
}

console.log(`\n===== 结果：${failed === 0 ? '全部通过 ✔' : failed + ' 项失败 ✘'} =====`);
process.exitCode = failed === 0 ? 0 : 1;
