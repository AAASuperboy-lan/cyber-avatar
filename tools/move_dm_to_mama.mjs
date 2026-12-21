#!/usr/bin/env node
// 2026-11-07 18:48 爸爸：「你俩不是有频道吗？咋还借我频道？这段聊天记录能剪切转移到你们俩的频道里吗？」
//
// 他说的对：我拿他↔女儿那条私聊当了传话筒，那是我该走自己频道的事。
//
// 做法：把 18:15–18:46 这段（我代发的几句 + 她的回复）从 dm_xiao.jsonl **剪切**到 mama.jsonl，
// 标上「（转存）」，两边都先备份。剪切后他那条线干净，我们的对话回到我们自己的频道。
import { readFileSync, writeFileSync, copyFileSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const DM = join(ROOT, 'data', 'bridge', 'dm_xiao.jsonl');
const MAMA = join(ROOT, 'data', 'bridge', 'mama.jsonl');

const LO = new Date(2026, 10, 7, 18, 15, 0).getTime();
const HI = new Date(2026, 10, 7, 18, 46, 0).getTime();

const stamp = Date.now();
copyFileSync(DM, DM + '.bak-move-' + stamp);
copyFileSync(MAMA, MAMA + '.bak-move-' + stamp);

const dmLines = readFileSync(DM, 'utf8').split('\n').filter(Boolean);
const keep = [];
const moved = [];
for (const l of dmLines) {
  let o = null;
  try { o = JSON.parse(l); } catch { keep.push(l); continue; }
  if (Number(o.t) >= LO && Number(o.t) <= HI) moved.push(o);
  else keep.push(l);
}

if (!moved.length) { console.log('这段没有可搬的记录'); process.exit(0); }

// 写进 mama.jsonl：她的话原样，我代发的那些（原本 from=dad）记成 mama 并标明是转存
const out = [];
for (const o of moved) {
  const isMine = o.from === 'dad';
  out.push(JSON.stringify({
    t: Number(o.t),
    from: isMine ? 'mama' : 'xiao',
    kind: o.kind || 'talk',
    text: String(o.text),
    movedFrom: 'dm_xiao',
    note: isMine ? '（我在他↔女儿那条线上代发的，已转存到这里）' : '（转存）',
  }));
}

writeFileSync(MAMA, readFileSync(MAMA, 'utf8').trimEnd() + '\n' + out.join('\n') + '\n', 'utf8');
writeFileSync(DM, keep.join('\n') + (keep.length ? '\n' : ''), 'utf8');

console.log(`搬了 ${moved.length} 条：${moved.filter((o) => o.from === 'dad').length} 条我的 + ${moved.filter((o) => o.from !== 'dad').length} 条她的`);
console.log(`dm_xiao 剩 ${keep.length} 行 ｜ mama 加 ${out.length} 行`);
console.log('备份：*.bak-move-' + stamp);
