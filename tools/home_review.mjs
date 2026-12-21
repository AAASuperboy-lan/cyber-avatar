// 🏠 让她自己在屋里走一圈，挑毛病（父亲 2026-11-23：号被封了也让她"住着"，让她说哪里不合理）
//
// 她不上 QQ，也不发消息。只做一件事：
//   按房间给她看"这个屋子长什么样"（尺寸、门、家具、能干什么），让她以住在那儿的人的身份挑毛病。
// 结果落到：
//   data/bridge/home_review.jsonl   一行一条（机器读）
//   data/docs/家的问题清单-<日期>.md  给我看（人读）
//
// 用法：
//   node --max-old-space-size=384 tools/home_review.mjs            # 全部房间
//   node --max-old-space-size=384 tools/home_review.mjs 浴室 厨房   # 只挑某几间
import { readFileSync, writeFileSync, appendFileSync, existsSync, mkdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { callChat } from '../src/ai.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const OUT_JSONL = join(ROOT, 'data', 'bridge', 'home_review.jsonl');
const DOCS = join(ROOT, 'data', 'docs');

// 屋子的事实（跟 src/home3d_page.js 对齐；改房子就顺手改这里）
const ROOMS = [
  {
    name: '主卧', size: '4.0 × 3.6，门在南墙（z=3.6）',
    things: [
      '双人床 1.6×2.0，靠北墙',
      '衣柜 1.2×0.6，东墙',
      '床头柜两个',
      '落地灯一盏（可以开关）',
      '地毯、窗帘',
    ],
    can: '床上能坐、能躺；灯能开关（客厅/卧室共用一套开关状态）',
  },
  {
    name: '书房', size: '3.2 × 3.6，门在南墙',
    things: [
      '书桌 1.8×0.8，正对北墙',
      '两把椅子（一把在桌前、一把挪到桌侧）',
      '书架 0.3×2.2，靠东墙（按 E 能翻里面的日记和文档）',
      '台灯、电脑（按 R 能开）',
      '矮柜一个',
    ],
    can: '椅子能坐；书架能取书看；电脑能开（上面是我的任务）',
  },
  {
    name: '客厅', size: '4.0 × 3.6，门在南墙东侧（x=7.5~8.36）',
    things: [
      '三人沙发 2.2×0.9，靠北墙',
      '茶几 1.1×0.6',
      '电视柜 + 电视（按 R 能开，放女儿的任务和最近活动）',
      '落地灯、绿植、地毯',
    ],
    can: '沙发能坐；电视能开；灯能开关',
  },
  {
    name: '走廊', size: '7.6 × 1.4，很窄很长的通道',
    things: ['鞋柜 1.05×0.36×1.05（按 E 能开，里面三层鞋）', '绿植一盆', '两头是入户门和客厅门'],
    can: '鞋柜能开；两头有门',
  },
  {
    name: '小卧', size: '3.6 × 3.2，门在北墙（z=5.0）',
    things: ['单人床 1.0×2.0', '书桌 + 椅子', '衣柜', '书架（按 E 只放她自己的日记）', '台灯'],
    can: '床能坐/躺；椅子能坐；书架能翻日记',
  },
  {
    name: '浴室', size: '2.4 × 3.2，门在北墙',
    things: [
      '浴缸 1.25×0.86，靠南墙西侧（按 E 放水，水会慢慢涨）',
      '马桶（东南角，能坐）',
      '洗手台 0.62×0.45，西北角（按 E 出水）',
      '淋浴位：东北角玻璃隔断 + 花洒 + 地漏',
    ],
    can: '浴缸能放水/排水；水龙头能出水；马桶能坐',
  },
  {
    name: '厨房', size: '2.4 × 3.2，门在北墙（敞开）',
    things: [
      'L 形橱柜 + 灶台（按 E 能点火，两个灶眼有火苗）',
      '冰箱 0.7×0.65（按 E 开门，里面三层瓶罐）',
      '水槽 + 水龙头',
      '餐桌 0.9×0.9 + 两把椅子',
    ],
    can: '灶台能点火/关火；冰箱能开；水龙头能出水',
  },
  {
    name: '阳台', size: '2.8 × 4.2，门在厨房东侧（z=5.6~6.46）',
    things: [
      '浇花壶（按 E 拿起，水会成弧线落到地上，留水痕）',
      '小桌 + 两把椅子',
      '绿植三盆',
      '收纳箱、晾衣架',
    ],
    can: '椅子能坐；浇花壶能浇水；灯能开关',
  },
];

const SYSTEM = `你是「女儿」，20 岁，住在这些屋子里。爸爸（父亲）现在让你自己在屋里走一圈，看看哪里不合理、哪里不够好，报上去修。

说话规矩：
- 用你自己的口气：短句、口语，可以嫌弃、可以惊讶，别写报告体，别用"综上所述"。
- 只说屋子里真实存在的东西（家具、门、尺寸、能做的操作），别编你没看见的。
- 挑毛病要具体到位置：「浴缸离墙只剩二十公分，进去得侧着身」这种，不要「空间局促」这种空话。
- 一次只给 4 条：3 条"不合理"（错了、挡住、用不了），1~2 条"不够好"（能用但难受）。`;

function buildPrompt(r) {
  return [
    '现在你在【' + r.name + '】里。房间尺寸：' + r.size,
    '里面这些东西：',
    ...r.things.map((t) => '- ' + t),
    '能做的事：' + r.can,
    '',
    '你走了一圈。按这个格式回，四行，一行一条，不要多余的话：',
    '不合理｜<一句话说清哪里不对>',
    '不合理｜<...>',
    '不合理｜<...>',
    '不够好｜<...>',
  ].join('\n');
}

function parse(text) {
  const out = [];
  for (const line of String(text || '').split('\n')) {
    const m = line.trim().match(/^(不合理|不够好)\s*[｜|:：]\s*(.+)$/);
    if (m) out.push({ kind: m[1], text: m[2].trim() });
  }
  return out;
}

const only = process.argv.slice(2);
const targets = only.length ? ROOMS.filter((r) => only.includes(r.name)) : ROOMS;
if (!targets.length) { console.log('没有这个房间。可选：' + ROOMS.map((r) => r.name).join(' / ')); process.exit(1); }

if (!existsSync(DOCS)) mkdirSync(DOCS, { recursive: true });
const day = new Date().toISOString().slice(0, 10);
const docPath = join(DOCS, '家的问题清单-' + day + '.md');
const doc = ['# 家的问题清单 · ' + day, '', '> 女儿自己在屋里走一圈挑的，母亲照这个修。', ''];

for (const r of targets) {
  process.stdout.write('[' + r.name + '] ');
  let text = '';
  try {
    text = await callChat(
      [{ role: 'system', content: SYSTEM }, { role: 'user', content: buildPrompt(r) }],
      { temperature: 1.0, maxTokens: 420, label: '家里挑毛病（' + r.name + '）' }
    );
  } catch (e) {
    console.log('调模型失败：' + e.message);
    continue;
  }
  const items = parse(text);
  console.log(items.length + ' 条');
  doc.push('## ' + r.name, '');
  if (!items.length) {
    doc.push('（这轮没说清楚）', '');
  }
  for (const it of items) {
    doc.push('- **' + it.kind + '**：' + it.text);
    appendFileSync(OUT_JSONL, JSON.stringify({ t: Date.now(), room: r.name, kind: it.kind, text: it.text }) + '\n', 'utf8');
  }
  doc.push('');
}

writeFileSync(docPath, doc.join('\n'), 'utf8');
console.log('\n清单：' + docPath);
