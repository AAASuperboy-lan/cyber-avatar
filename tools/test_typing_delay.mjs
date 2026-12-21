// 🧪 打字延迟按字数（2026-10-11 爸爸："发送消息的延迟应该要按字数算"）
// 用法：node tools/test_typing_delay.mjs
import { typingDelayMs, splitGap, thinkDelayMs, plainChars } from '../src/split_reply.js';
import { loadConfig } from '../src/config.js';
import { readFileSync } from 'node:fs';

let pass = 0; const failed = [];
const ok = (c, name, extra = '') => { if (c) { pass++; console.log('  ✅ ' + name); } else { failed.push(name); console.log('  ❌ ' + name + (extra ? '\n       → ' + extra : '')); } };
const avg = (fn, n = 40) => Math.round([...Array(n)].map(fn).reduce((a, b) => a + b, 0) / n);

const cfgLive = loadConfig();
// ⚠ 2026-10-11：这份自测不再直接拿**线上配置**算曲线 —— 爸爸在面板把下限设成了 4 秒，
//   于是"2 字"也被夹到 4000ms →「短<中<长」和「短话很快」必然假红（那是配置，不是公式错）。
//   曲线/单调性用一份**明确的公式配置**来测；线上配置单独在最后一段说明它现在是什么样。
const cfg = {
  behavior: {
    reply_delay_min: 1, reply_delay_max: 12,
    reply_delay_base_seconds: 0.8, reply_delay_per_char_ms: 110,
    reply_think_min_seconds: 0.5, reply_think_max_seconds: 1.5,
    split_reply: { enabled: true, max_chars: 32, max_parts: 8, gap_min_ms: 400, gap_max_ms: 3000, gap_base_ms: 300, gap_per_char_ms: 90 },
  },
};
console.log('线上配置：' + JSON.stringify({
  下限: cfgLive.behavior.reply_delay_min, 上限: cfgLive.behavior.reply_delay_max,
  起手秒: cfgLive.behavior.reply_delay_base_seconds, 每字ms: cfgLive.behavior.reply_delay_per_char_ms,
  想一下: [cfgLive.behavior.reply_think_min_seconds, cfgLive.behavior.reply_think_max_seconds],
}));
console.log('（下面测曲线用的是公式配置：下限 1s / 上限 12s / 每字 110ms）\n');

console.log('== ① 越短越快、越长越慢 ==');
{
  const short = avg(() => typingDelayMs(cfg, '在的'));
  const mid = avg(() => typingDelayMs(cfg, '我看看啊，这事我得想想再回你'));
  const long = avg(() => typingDelayMs(cfg, '爸爸，我把亮度调好了，现在给你落到 5% 左右，是能看清字的最低档了喵～再往下就直接黑掉啦，要不要就这样？'));
  console.log(`   2 字 ${short}ms ｜ 14 字 ${mid}ms ｜ 50 字 ${long}ms`);
  ok(short < mid && mid < long, '短 < 中 < 长（单调）', `${short}/${mid}/${long}`);
  ok(short <= 2500, '短话很快（≤2.5 秒，不再是固定十几秒）', String(short));
}

console.log('\n== ② 标记不算字数 ==');
{
  const withMark = plainChars('[@100000000] 在的');
  const plain = plainChars('在的');
  ok(withMark === plain, '[@QQ] 标记不计入字数（否则 10 位 QQ 号会被当成 10 个字）', `${withMark} vs ${plain}`);
  const a = avg(() => typingDelayMs(cfg, '[@100000000] 在的'));
  const b = avg(() => typingDelayMs(cfg, '在的'));
  ok(Math.abs(a - b) < 300, '所以两者的打字时间几乎一样', `${a} vs ${b}`);
}

console.log('\n== ③ 上下限生效 ==');
{
  const lo = Number(cfg.behavior.reply_delay_min ?? 1.5) * 1000;
  const hi = Number(cfg.behavior.reply_delay_max ?? 20) * 1000;
  let minSeen = Infinity, maxSeen = 0;
  for (let i = 0; i < 200; i++) {
    minSeen = Math.min(minSeen, typingDelayMs(cfg, '嗯'));
    maxSeen = Math.max(maxSeen, typingDelayMs(cfg, '我'.repeat(300)));
  }
  ok(minSeen >= lo - 1, `极短的话不早于下限 ${lo}ms`, String(minSeen));
  ok(maxSeen <= hi + 1, `极长的话不超过上限 ${hi}ms`, String(maxSeen));
}

console.log('\n== ④ 有抖动（不是每次都一样）==');
{
  const set = new Set([...Array(30)].map(() => typingDelayMs(cfg, '我看看啊，这事我得想想再回你')));
  ok(set.size > 5, `同一个长度会给出不同的延迟（${set.size} 种）`, String(set.size));
}

console.log('\n== ⑤ 断句批内间隔也按字数 ==');
{
  const g5 = avg(() => splitGap(cfg, 5));
  const g20 = avg(() => splitGap(cfg, 20));
  const g30 = avg(() => splitGap(cfg, 30));
  console.log(`   5 字 ${g5}ms ｜ 20 字 ${g20}ms ｜ 30 字 ${g30}ms`);
  ok(g5 < g20 && g20 < g30, '批内间隔随字数变长', `${g5}/${g20}/${g30}`);
  const legacy = avg(() => splitGap(cfg));
  const sr = cfg.behavior.split_reply || {};
  const glo = Number(sr.gap_min_ms ?? 500), ghi = Number(sr.gap_max_ms ?? 5000);
  ok(legacy >= glo - 1 && legacy <= ghi + 1, `不传字数时仍按"区间随机"（老调用兼容，${glo}~${ghi}ms）`, String(legacy));
}

console.log('\n== ⑥ 生成前"想一下"很短 ==');
{
  const lo = Number(cfg.behavior.reply_think_min_seconds ?? 0.8) * 1000;
  const hi = Number(cfg.behavior.reply_think_max_seconds ?? 2.5) * 1000;
  let minSeen = Infinity, maxSeen = 0;
  for (let i = 0; i < 100; i++) { const v = thinkDelayMs(cfg); minSeen = Math.min(minSeen, v); maxSeen = Math.max(maxSeen, v); }
  ok(minSeen >= lo - 1 && maxSeen <= hi + 1, `在配置区间内（${lo}~${hi}ms）`, `${minSeen}~${maxSeen}`);
  ok(maxSeen < 3000, '不会让"思考"占太久（按字数的打字时间才是主体）', String(maxSeen));
}

console.log('\n== ⑦ sleep 的单位：必须是**毫秒**（2026-10-11 真实事故）==');
{
  // 🩸 现场：我按"秒"写成了 `await sleep(typingDelayMs(cfg) / 1000)`，而 utils.sleep(ms) 收的是毫秒 →
  //   等于只睡 0.4~4 毫秒，整套"按字数的打字延迟"**一次都没生效过**。
  //   实测证据（面板日志的「✂ 断句」框出的批次 + send_wire 时间戳）：批内间隔恒为 0.53~0.69 秒，
  //   而公式该给 2~3 秒 —— 那个 0.5 秒只是 NapCat 一次来回的网络耗时。
  const files = ['bot.js', 'onebot.js', 'split_reply.js', 'utils.js'];
  const bad = [];
  for (const f of files) {
    const src = readFileSync(new URL(`../src/${f}`, import.meta.url), 'utf8');
    src.split('\n').forEach((line, i) => {
      if (/sleep\(/.test(line) && /(typingDelayMs|thinkDelayMs|splitGap)\(/.test(line) && /\/\s*1000\s*\)/.test(line)) {
        bad.push(`${f}:${i + 1} ${line.trim()}`);
      }
    });
  }
  for (const b of bad) console.log('    ✘ ' + b);
  ok(bad.length === 0, 'src 里没有 `sleep(延迟函数 / 1000)`（sleep 收毫秒，除以 1000 就等于没睡）');
  const util = readFileSync(new URL('../src/utils.js', import.meta.url), 'utf8');
  ok(/export function sleep\(ms\)\s*\{[\s\S]{0,80}setTimeout\(r,\s*ms\)/.test(util), 'utils.sleep 的形参就是 ms（setTimeout 直传）');
}

console.log('\n== ⑧ 每条单句都按**自己**的字数算（2026-10-11 爸爸："每一个单句都按那一个单句的打字字数算时长"）==');
{
  // 现场：一条回复拆成 4 条时，第一条按字数等（≥4s），后面 3 条只等 splitGap（0.4~3 秒）→
  //   "啪啪啪"连着蹦，看着不像在打字。现在发送层对**每一条**都用 typingDelayMs。
  const src = readFileSync(new URL('../src/onebot.js', import.meta.url), 'utf8');
  const uses = (src.match(/await sleep\(typingDelayMs\(cfgNow, parts\[i\]\)\)/g) || []).length;
  ok(uses >= 2, `群聊/私聊两处拆分循环都在用（找到 ${uses} 处）`, String(uses));
  ok(!/splitGap\(/.test(src), '发送路径里不再用 splitGap（它只有 0.4~3 秒，正是"太短"的来源）');
  ok(!/plainChars/.test(src) && !/splitGap/.test(src.split('\n')[7] || ''), 'onebot.js 的 import 也清干净了（不留没用到的）');

  // 按字数算 → 4 条的总时长应该是"各条各自算"的和，而不是"一条 + 三个固定间隔"
  const cfgF = { behavior: { reply_delay_min: 1.2, reply_delay_max: 12, reply_delay_base_seconds: 0.8, reply_delay_per_char_ms: 110 } };
  const one = avg(() => typingDelayMs(cfgF, '啊'.repeat(30)));
  ok(one > 3800 && one < 4700, `30 字的单句 ≈ ${one}ms（≈0.8s + 30×110ms）`, String(one));
  const shortOne = avg(() => typingDelayMs(cfgF, '啊'.repeat(5)));
  ok(shortOne < one, '短句比长句快（按各自字数）', `${shortOne} vs ${one}`);
}

console.log(`\n结果：${pass} 通过 / ${failed.length} 失败\n`);
if (failed.length) { console.log('失败项：\n  - ' + failed.join('\n  - ')); process.exit(1); }
process.exit(0);
