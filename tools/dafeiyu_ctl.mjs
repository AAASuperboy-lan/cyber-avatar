#!/usr/bin/env node
// 🐋 大肥鱼控制：node tools/dafeiyu_ctl.mjs wave [happy] [--who 值守母亲]
// 动作: idle wave nod jump spin tilt | 表情: normal happy wink surprise squeeze sleepy cry blink smile half | 服装: navy winter
// 不带参数只查看状态。改完状态后，家里开着的「大肥鱼 3D」舞台会自己执行。
const API = process.env.DAFEIYU_API || 'http://127.0.0.1:8098/api/dafeiyu';
const ACTIONS = ['idle', 'wave', 'nod', 'jump', 'spin', 'tilt'];
const EXPRS = ['normal', 'happy', 'wink', 'surprise', 'squeeze', 'sleepy', 'cry', 'blink', 'smile', 'half'];
const OUTFITS = ['navy', 'winter'];
const argv = process.argv.slice(2);
let who = '母亲';
const toks = [];
for (let i = 0; i < argv.length; i++) {
  if (argv[i] === '--who' && argv[i + 1] != null) who = argv[++i];
  else if (argv[i] === 'status' || argv[i] === 'show') { /* 只看 */ }
  else toks.push(String(argv[i]).toLowerCase());
}
const body = {};
for (const t of toks) {
  if (ACTIONS.includes(t)) body.action = t;
  else if (EXPRS.includes(t)) body.expression = t;
  else if (OUTFITS.includes(t)) body.outfit = t;
  else if (t !== 'play' && t !== 'set') { console.error('不认识的指令：' + t); console.error('用法：node tools/dafeiyu_ctl.mjs [wave|nod|spin|jump|tilt|idle] [happy|sleepy|...] [winter|navy] [--who 母亲]'); process.exit(2); }
}
try {
  const r = body.action || body.expression || body.outfit
    ? await fetch(API, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ ...body, who }) })
    : await fetch(API, { cache: 'no-store' });
  const j = await r.json();
  if (!r.ok) { console.error('失败：' + (j.error || ('HTTP ' + r.status))); process.exit(1); }
  if (!body.action && !body.expression && !body.outfit) console.log(JSON.stringify(j, null, 1));
  else console.log('大肥鱼：' + [j.action, j.expression, j.outfit].join(' / ') + '（' + j.who + '，第 ' + j.seq + ' 次）');
} catch (e) {
  console.error('连不上大肥鱼状态接口：' + e.message);
  process.exit(1);
}
