// 🗂 记忆场景树（借 Lysmor 的 memoryscene 思路，Node 版）
//
// 它就一个作用：星图里五千多条记忆是碎片，没有"场景"能串起来。
// 这个脚本按"共同出现的高频词"把它们聚成场景，写一份给人看的 tree.md
// 和一份给程序用的 tree.json。
//
// 原则跟它一样：**不动记忆**（不改 importance、不删、不写回星图），
// 出问题删掉 tree.md / tree.json 就完全回滚。
//
// 用法：
//   node tools/memory_scenes.mjs            真写
//   node tools/memory_scenes.mjs --dry-run  只打印
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const DIR = join(ROOT, 'data', 'starmap');
const OUT_MD = join(DIR, 'tree.md');
const OUT_JSON = join(DIR, 'tree.json');
const FILES = [
  { key: 'memory', file: join(DIR, 'memory.json') },
  { key: 'chat', file: join(DIR, 'chat.json') },
  { key: 'bili', file: join(DIR, 'bili.json') },
];

const MIN_NODES = 2;        // 一个场景至少两条
const WINDOW_DAYS = 14;     // 同一主题按 14 天切段，别把半年前的事混进来
const MAX_SCENES = 40;

// 大类是固定的（他们的经验：不定下来就会长出"吃饭/吃东西/美食"三张卡）
const CATEGORIES = [
  ['生活日常', /吃|饭|睡|奶茶|咖啡|洗澡|起床|饿|渴|天气|作业|房间|衣|生病|药|医院|床|水果|零食|牛奶|厨房|午饭|晚饭|早饭|外卖|洗澡|刷牙|洗脸|肥皂|毛巾/],
  ['关系互动', /撒娇|抱|关心|打招呼|陪|视频|聊天|晚安|早安|夸|想|粘|抱抱|喊|叫|爸妈|女儿|老婆|亲爱的|亲亲|蹭|摸摸/],
  ['情绪心情', /开心|难过|哭|生气|吃醋|孤独|委屈|害怕|焦虑|梦|心情|幸福|满足|低落|烦|累|高兴|笑|紧张|委屈/],
  ['事件经历', /考试|作业|出门|生日|旅游|第一次|毕业|上课|面试|搬家|节日|群|直播|B站|b站|弹幕|抽奖|开会|重启|封号|视频|投稿|粉丝/],
];
const FALLBACK = '其他';

// 这些词太泛，不能当场景名
const STOP = new Set(('的 了 我 你 他 她 它 们 是 在 有 吗 呢 吧 啊 呀 哦 嗯 这 那 就 都 和 也 不 要 说 个 上 下 一 二 三 很 还 又 把 被 给 让 到 着 过 去 来 '
  + '一个 没有 什么 怎么 然后 还是 可以 现在 今天 明天 昨天 这个 那个 一下 一点 自己 时候 因为 所以 但是 就是 不是 已经 还是 知道 觉得 应该 我们 你们 他们 她俩 好像 真的 好像 '
  + '时候 这样 那样 那么 这么 是不是 不能 可能 一直 一直 有点 有点').split(/\s+/).filter(Boolean));

// 带这些字的二字词不是"主题"，是话里的连接件（"了一""看了""我在"）
const FUNC = /[的了着过吗呢吧啊呀哦嗯嘛是我你他她它们就都也不要说个上下去来到把被给让一有没在和与或很还又再才只从向对]/;

const DATE_RE = /(20\d{2})-(\d{1,2})-(\d{1,2})[ T](\d{1,2}):(\d{2}):(\d{2})/;

function load(file, key) {
  if (!existsSync(file)) return [];
  try {
    const j = JSON.parse(readFileSync(file, 'utf8'));
    return (j.nodes || []).map((n) => {
      const text = String(n.text || '');
      let t = Number(n.t || 0);
      // 有些节点没写 t，但正文开头带着时间戳 —— 就地补上，不然整批都显示"无日期"
      if (!t) {
        const m = text.match(DATE_RE);
        if (m) t = new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]).getTime();
      }
      return { text, t, imp: Number(n.imp != null ? n.imp : 0.5), kind: String(n.kind || ''), _from: key || file };
    });
  } catch { return []; }
}

const gramsOf = (s) => {
  const t = String(s).replace(/[^\u4e00-\u9fa5A-Za-z0-9]/g, '');
  const out = new Set();
  for (let i = 0; i < t.length - 1; i++) out.add(t.slice(i, i + 2));
  return out;
};

function categoryOf(text) {
  for (const [name, re] of CATEGORIES) if (re.test(text)) return name;
  return FALLBACK;
}

const dayKey = (t) => Math.floor(Number(t || 0) / (WINDOW_DAYS * 86400000));
const fmt = (t) => { if (!Number(t)) return '（无日期）'; try { const d = new Date(Number(t)); return (d.getMonth() + 1) + '月' + d.getDate() + '日'; } catch { return '—'; } };

function build() {
  const all = [];
  for (const f of FILES) for (const n of load(f.file, f.key)) if (n.text) all.push(n);

  // ① 统计每个二字词出现在多少条记忆里
  const df = new Map();
  const nodeGrams = all.map((n) => {
    const g = gramsOf(n.text);
    for (const bg of g) df.set(bg, (df.get(bg) || 0) + 1);
    return g;
  });

  // ② 留下"够常见但没泛滥"的词当主题
  const lo = 8, hi = Math.max(30, Math.round(all.length * 0.12));
  const topics = new Map();
  for (const [bg, n] of df) {
    if (n < lo || n > hi) continue;
    if (STOP.has(bg)) continue;
    if (!/^[\u4e00-\u9fa5]{2}$/.test(bg)) continue;               // 只收纯中文
    if (FUNC.test(bg[0]) || FUNC.test(bg[1])) continue;           // 带虚词/代词的不是主题
    topics.set(bg, n);
  }

  // ③ 分三层处理：我们的星图不是"每条一句带主题"，而是三种东西混在一起
  //    人物档案（结构化记录）→ 按群分场景；B站记录 → 按月份分场景；聊天原话 → 按话题分
  const GROUP_RE = /在\s*(.+?)\s+20\d{2}-\d{1,2}-\d{1,2}/;
  const personBuckets = new Map();
  const biliBuckets = new Map();
  const chatNodes = [];
  for (let i = 0; i < all.length; i++) {
    const n = all[i];
    const kind = String(n.kind || '');
    const text = n.text || '';
    // 只有真正的群友档案才按群分；kind='person' 其实是"问过/夸过/事件"这类零碎事实
    if (kind === 'person_index' || /^【人物】/.test(text)) {
      const m = text.match(GROUP_RE);
      const g = (m && m[1] ? m[1] : '（没写群）').slice(0, 14);
      const key = '人物档案|' + g;
      n.topic = g; n.cat = '人物档案';
      if (!personBuckets.has(key)) personBuckets.set(key, []);
      personBuckets.get(key).push(n);
      continue;
    }
    if (kind === 'bili' || /在 B ?站看了/.test(text)) {
      const d = new Date(Number(n.t || 0));
      const mo = (d.getMonth() + 1) + '月';
      n.topic = mo; n.cat = '看片记录';
      if (!biliBuckets.has('看片记录|' + mo)) biliBuckets.set('看片记录|' + mo, []);
      biliBuckets.get('看片记录|' + mo).push(n);
      continue;
    }
    // 聊天原话：认一个"最有代表性的主题词"（df 最高的那个）
    let best = '', bestDf = 0;
    for (const bg of nodeGrams[i]) {
      const n2 = topics.get(bg);
      if (n2 && n2 > bestDf) { best = bg; bestDf = n2; }
    }
    n.topic = best || '';
    n.cat = categoryOf(best ? best + ' ' + text : text);
    chatNodes.push(n);
  }

  // ④ 场景 = 主题 + 14 天窗口（人物按整个群、B站按整月，不切窗口）
  //    键统一是「大类|场景名|窗口」，免得后面拆错位
  const buckets = new Map();
  for (const [k, list] of personBuckets) buckets.set(k + '|0', list);
  for (const [k, list] of biliBuckets) buckets.set(k + '|0', list);
  for (const n of chatNodes) {
    const k = n.cat + '|' + (n.topic || FALLBACK) + '|' + dayKey(n.t);
    if (!buckets.has(k)) buckets.set(k, []);
    buckets.get(k).push(n);
  }
  const scenes = [];
  for (const [k, list] of buckets) {
    if (list.length < MIN_NODES) continue;
    const [cat, name] = k.split('|');
    const ts = list.map((x) => x.t).filter(Boolean).sort((a, b) => a - b);
    const imps = list.map((x) => x.imp);
    scenes.push({
      category: cat,
      name,
      count: list.length,
      from: ts[0] || 0,
      to: ts[ts.length - 1] || 0,
      avgImp: +(imps.reduce((a, b) => a + b, 0) / imps.length).toFixed(2),
      files: [...new Set(list.map((x) => x._from))],
      sample: list.slice().sort((a, b) => b.imp - a.imp)[0].text.replace(/\n/g, ' ').slice(0, 70),
    });
  }
  scenes.sort((a, b) => b.count - a.count);
  const picked = scenes.slice(0, MAX_SCENES);

  const byCat = {};
  for (const s of picked) (byCat[s.category] = byCat[s.category] || []).push(s);
  const covered = picked.reduce((a, b) => a + b.count, 0);
  return { all, scenes: picked, byCat, covered };
}

function renderMd({ all, byCat, covered }) {
  const order = [...CATEGORIES.map((c) => c[0]), '人物档案', '看片记录', FALLBACK];
  const L = [];
  const sceneN = Object.values(byCat).reduce((a, b) => a + b.length, 0);
  L.push('# 记忆场景树');
  L.push('');
  L.push('生成时间：' + new Date().toLocaleString('zh-CN'));
  L.push('星图 ' + all.length + ' 条记忆 → ' + sceneN + ' 个场景（覆盖 ' + covered + ' 条，'
    + Math.round(covered / (all.length || 1) * 100) + '%），归在 ' + Object.keys(byCat).length + ' 个大类下。');
  L.push('');
  for (const cat of order) {
    const list = byCat[cat];
    if (!list || !list.length) continue;
    L.push('## ' + cat + '（' + list.length + ' 个场景 / ' + list.reduce((a, b) => a + b.count, 0) + ' 条）');
    L.push('');
    for (const s of list) {
      L.push('- **' + s.name + '** — ' + s.count + ' 条，' + fmt(s.from) + ' ~ ' + fmt(s.to)
        + '，均分 ' + s.avgImp + '（' + s.files.join('/') + '）');
      if (s.sample) L.push('  > ' + s.sample);
    }
    L.push('');
  }
  L.push('> 结构层，不改任何记忆：删掉 tree.md / tree.json 就回滚。');
  return L.join('\n') + '\n';
}

const dry = process.argv.includes('--dry-run');
const built = build();
console.log('星图 ' + built.all.length + ' 条 → 场景 ' + built.scenes.length + ' 个，覆盖 '
  + built.covered + ' 条（' + Math.round(built.covered / (built.all.length || 1) * 100) + '%）');
for (const [cat, list] of Object.entries(built.byCat)) {
  console.log('  ' + cat + '：' + list.length + ' 个场景 / ' + list.reduce((a, b) => a + b.count, 0)
    + ' 条｜最大 ' + list[0].name + ' ' + list[0].count + ' 条');
}
console.log('\n前 8 个场景：');
for (const s of built.scenes.slice(0, 8)) console.log('  ' + s.name.padEnd(4) + ' ' + String(s.count).padStart(4) + ' 条  ' + fmt(s.from) + '~' + fmt(s.to) + '  均分 ' + s.avgImp + '  ' + s.sample.slice(0, 40));
if (dry) console.log('\n（--dry-run，没有写文件）');
else {
  mkdirSync(DIR, { recursive: true });
  writeFileSync(OUT_MD, renderMd(built), 'utf8');
  writeFileSync(OUT_JSON, JSON.stringify({ built: Date.now(), total: built.all.length, covered: built.covered, scenes: built.scenes }, null, 1), 'utf8');
  console.log('\n已写：' + OUT_MD + ' ／ ' + OUT_JSON);
}
