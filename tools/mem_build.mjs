// 🧠 2026-12-11 父亲：记忆分三层 —— 索引层 / 事件层 / 原文层
//
// 现在只有"原文层"（jsonl、md 平铺），谁说过什么、哪天发生什么、属于哪个主题都没挂上，
// 于是早期的半成品记录和最近的记忆平权参与召回 —— 女儿乱就乱在这儿。
//
// 这个工具把三层里能自动生成的两层做出来：
//   事件层  群一天一篇日报 = 一个事件；私聊一场（间隔 30 分钟以上算另一场）= 一个事件；一篇日记 = 一个事件
//   索引层  人（谁）、主题（什么）、天（哪天）三种索引，都只存指针，不存正文
// 原文层不动：事件里存 raw 指针（file:line 或 file），要原话再回原文层取。
//
// 封存：data/mem/config.json 里的 cutoff 之前的事件标 sealed:true —— 不删、不丢，
//       只是不参与索引和召回。改一行配置就能解开。
//
// 用法：node tools/mem_build.mjs [--dry-run] [--cutoff 2026-11-01]
import { readFileSync, writeFileSync, existsSync, mkdirSync, readdirSync, statSync } from 'node:fs';
import { join, dirname, basename } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const MEM = join(ROOT, 'data', 'mem');
const EVENTS = join(MEM, 'events.jsonl');
const IDX = join(MEM, 'index');
const CFG = join(MEM, 'config.json');
const dry = process.argv.includes('--dry-run');
const cutoffArg = (() => { const i = process.argv.indexOf('--cutoff'); return i > 0 ? process.argv[i + 1] : ''; })();

const DEFAULTS = { cutoff: '2026-11-01', sessionGapMin: 30, maxTopic: 3, minTopicDf: 3, maxTopicDfRatio: 0.2 };
let cfg = { ...DEFAULTS };
try { if (existsSync(CFG)) cfg = { ...DEFAULTS, ...JSON.parse(readFileSync(CFG, 'utf8')) }; } catch { /* 用默认 */ }
if (cutoffArg) cfg.cutoff = cutoffArg;

const CUT = new Date(cfg.cutoff + 'T00:00:00+08:00').getTime();

const dayOf = (t) => {
  const d = new Date(t + 8 * 3600e3);
  return d.toISOString().slice(0, 10);
};
const dayTime = (day) => new Date(day + 'T12:00:00+08:00').getTime();

function readJsonl(p) {
  try {
    return readFileSync(p, 'utf8').split('\n').filter(Boolean).map((l, i) => {
      try { return { ...JSON.parse(l), _line: i + 1 }; } catch { return null; }
    }).filter(Boolean);
  } catch { return []; }
}
const clip = (s, n) => { const t = String(s || '').replace(/\s+/g, ' ').trim(); return t.length > n ? t.slice(0, n) + '…' : t; };

// 日报模板话：这些不是内容，是生成器的话（"今天群里很安静：没有群友说话"之类）
const BOILER = [
  /今天群里很安静[^。！？]*/g, /没有群友说话[^。！？]*/g, /只有图片\s*\/?\s*表情[^。！？]*/g,
  /只有我自己说过话[^。！？]*/g, /和往常一样[^。！？]*/g, /【?今日一句话】?/g, /共\s*\d+\s*句/g,
  /（[^）]*(只有图片|表情|安静|没人说话)[^）]*）/g,
];
function cleanGist(s) {
  let t = String(s || '');
  for (const re of BOILER) t = t.replace(re, ' ');
  return t.replace(/\s+/g, ' ').trim();
}
// 主题词里不要这些
const TOPIC_BLOCK = new Set(['群友', '群里', '今天', '明天', '昨天', '晚上', '中午', '早上', '然后', '一个', '一下', '什么', '怎么', '没有', '可以', '时候', '自己', '大家', '现在', '还是', '就是', '感觉', '觉得', '所以', '因为', '但是', '如果', '已经', '开始', '结束', '一起', '东西', '事情', '时间', '问题', '地方', '一点', '有点', '这个', '那个', '我们', '你们', '他们', '总结', '日报', '今日', '记录', '一句', '消息', '内容', '对话', '频道']);

// ---------- 事件层 ----------
const events = [];

// ① 群日报 → 事件（一天一个群一个）
const GROUPS = join(ROOT, 'data', 'persona', 'groups');
let dailyN = 0, quietN = 0;
if (existsSync(GROUPS)) {
  for (const gid of readdirSync(GROUPS)) {
    const dir = join(GROUPS, gid);
    let files = [];
    try { files = readdirSync(dir).filter((f) => /^daily_\d{4}-\d{2}-\d{2}\.md$/.test(f)); } catch { continue; }
    for (const f of files) {
      const day = f.slice(6, 16);
      let text = '';
      try { text = readFileSync(join(dir, f), 'utf8'); } catch { continue; }
      const lines = text.split('\n').map((l) => l.trim());
      let headline = '';
      const bullets = [];
      for (const l of lines) {
        const m = l.match(/【今日一句话】\s*(.+)$/);
        if (m) { headline = m[1].trim(); continue; }
        if (/^[-*]\s+/.test(l)) {
          const b = l.replace(/^[-*]\s+/, '').trim();
          // （今天没有值得记下来的事）这种占位不要
          if (!/^[（(].*[）)]$/.test(b) && b.length > 4 && bullets.length < 6) bullets.push(b.slice(0, 80));
        }
      }
      const quietHead = /^今天群里很安静/.test(headline);
      if (!bullets.length && (quietHead || !headline)) { quietN++; continue; }   // 没事发生的那天：不成事件
      const gist = clip(cleanGist([quietHead ? '' : headline, ...bullets].filter(Boolean).join(' ／ ')), 220);
      if (gist.replace(/[\s／|]/g, '').length < 8) { quietN++; continue; }
      const names = [...new Set((text.match(/[（(](?:QQ|qq)\s*\d+[)）]/g) || []))].length;
      events.push({
        id: 'g' + gid + '-' + day, t: dayTime(day), day, kind: 'group_day', where: '群 ' + gid,
        who: [], topic: [], gist, raw: ['data/persona/groups/' + gid + '/' + f], imp: 0.55, n: names,
      });
      dailyN++;
    }
  }
}

// ② 日记 → 事件（她自己写的那一篇）
const PERSONA = join(ROOT, 'data', 'persona');
let diaryN = 0;
if (existsSync(PERSONA)) {
  for (const f of readdirSync(PERSONA)) {
    const m = f.match(/^diary_(\d{4}-\d{2}-\d{2})\.md$/);
    if (!m) continue;
    let text = '';
    try { text = readFileSync(join(PERSONA, f), 'utf8'); } catch { continue; }
    const gist = clip(text.replace(/\s+/g, ' ').trim(), 220);
    if (gist.length < 6) continue;
    events.push({ id: 'd-' + m[1], t: dayTime(m[1]), day: m[1], kind: 'diary', where: '她自己', who: [], topic: [], gist, raw: ['data/persona/' + f], imp: 0.68, n: 1 });
    diaryN++;
  }
}

// ②-b ming_diary.md → 事件（她自己那本；以前只扫了 diary_YYYY-MM-DD.md，新的几篇根本没进事件层）
let mdiaryN = 0;
try {
  const p = join(PERSONA, 'ming_diary.md');
  if (existsSync(p)) {
    const txt = readFileSync(p, 'utf8');
    const parts = txt.split(/\n## /).slice(1);
    for (const part of parts) {
      const lines = part.split('\n');
      const head = lines[0].trim();                 // "2026-12-14 · 擦泡沫"
      const m = head.match(/^(\d{4}-\d{2}-\d{2})\s*·?\s*(.*)$/);
      if (!m) continue;
      const day = m[1], title = m[2] || '';
      const body = lines.slice(1).join(' ').replace(/\s+/g, ' ').replace(/——\s*母亲\s*$/, '').trim();
      if (body.length < 6) continue;
      events.push({
        id: 'dm-' + day, t: dayTime(day), day, kind: 'diary', where: '她自己', who: ['ming'], topic: [],
        gist: clip((title ? title + '：' : '') + body, 220), raw: ['data/persona/ming_diary.md'],
        imp: 0.7, n: 1,
      });
      mdiaryN++;
    }
  }
} catch { /* ignore */ }

// ②-c 做梦 → 事件（kind=dream）：梦也是她记忆的一部分，第二天她会提
let dreamN = 0;
try {
  const DD = join(ROOT, 'data', 'dreams');
  if (existsSync(DD)) {
    for (const f of readdirSync(DD).filter((x) => /^\d{4}-\d{2}-\d{2}\.json$/.test(x))) {
      const day = f.slice(0, 10);
      let j = {}; try { j = JSON.parse(readFileSync(join(DD, f), 'utf8')); } catch { continue; }
      for (const who of Object.keys(j)) {
        const d = j[who];
        if (!d || !d.text) continue;
        events.push({
          id: 'dr-' + who + '-' + day, t: dayTime(day), day, kind: 'dream', where: '梦里', who: [who], topic: [],
          gist: clip('昨晚的梦：' + String(d.text), 200), raw: ['data/dreams/' + f], imp: 0.5, n: 1,
        });
        dreamN++;
      }
    }
  }
} catch { /* ignore */ }

// ③ 对话 → 事件（按"间隔超过 N 分钟"切场）
const CHATS = [
  ['data/bridge/ming.jsonl', '母亲·私聊', 'ming'],
  ['data/bridge/dm_xiao.jsonl', '女儿·私聊', 'xiao'],
  ['data/bridge/mama.jsonl', '母亲·旧私聊', 'ming'],   // 🩹 2026-12-15：mama.jsonl 一直是母亲的线，以前标成女儿了
  ['data/bridge/group_talk.jsonl', '家里三人', 'house'],
];
// 2026-12-28 父亲：「所有输入端的人是同一个人，记忆库，上下文」
// 以前事件层只收家里的聊天；QQ 群、QQ 私聊的原文从没进过同一个记忆库，在别处就“想不起来”。
// 现在全部进同一条事件层（原文仍留在 data/logs，只给指针），哪个入口都能 recall 到同一段经历。
try {
  const logDir = join(ROOT, 'data', 'logs');
  let groupNames = {};
  try { groupNames = (JSON.parse(readFileSync(join(ROOT, 'config.json'), 'utf8')).groups) || {}; } catch { /* 用群号 */ }
  if (existsSync(logDir)) {
    for (const f of readdirSync(logDir)) {
      if (/^\d+\.jsonl$/.test(f)) {
        const gid = f.replace(/\.jsonl$/, '');
        const nm = (groupNames[gid] && groupNames[gid].name) || gid;
        CHATS.push(['data/logs/' + f, 'QQ群 ' + nm, 'xiao']);
      } else if (/^dm_\d+\.jsonl$/.test(f)) {
        CHATS.push(['data/logs/' + f, 'QQ私聊', 'xiao']);
      }
    }
  }
} catch { /* 某个日志读不到就跳过 */ }
let sessN = 0;
for (const [rel, where, who] of CHATS) {
  const p = join(ROOT, rel);
  if (!existsSync(p)) continue;
  const rows = readJsonl(p).filter((r) => r && r.t && r.text);
  if (!rows.length) continue;
  const gap = (cfg.sessionGapMin || 30) * 60e3;
  let cur = null;
  const flush = () => {
    if (!cur || !cur.rows.length) return;
    const first = cur.rows[0], last = cur.rows[cur.rows.length - 1];
    // 🩹 2026-12-15：以前只取前三句，聊得久了后面的内容根本搜不到（比如"谁先喊停"）
    //    改成头 / 中 / 尾各取一点，一场聊天的味道才带得住
    const half = Math.floor(cur.rows.length / 2);
    const picks = cur.rows.length <= 6 ? cur.rows.slice(0, 6)
      : [cur.rows[0], cur.rows[1], cur.rows[half - 2], cur.rows[half - 1], cur.rows[half], cur.rows[half + 1], cur.rows[cur.rows.length - 2], cur.rows[cur.rows.length - 1]];
    const head = picks.map((r) => clip(r.text, 40)).join(' ／ ');
    const gist = clip(head, 340);
    events.push({
      id: 'c-' + who + '-' + dayOf(first.t) + '-' + cur.rows.length,
      t: first.t, day: dayOf(first.t), kind: 'chat_session', where,
      who: [who], topic: [], gist,
      raw: [rel + ':' + first._line + '-' + last._line],
      imp: where === '家里三人' ? 0.58 : (who === 'ming' ? 0.6 : 0.62),
      n: cur.rows.length, span: (last.t - first.t) || 0,
    });
    sessN++;
    cur = null;
  };
  for (const r of rows) {
    if (!cur) cur = { rows: [] };
    else if (r.t - cur.rows[cur.rows.length - 1].t > gap) flush(), cur = { rows: [] };
    cur.rows.push(r);
  }
  flush();
}

// ④ 心事归档 → 事件（kind='mind'）
//    tools/mind_digest.mjs 把一天的心事整理成 1~4 条，落在这里；一条心事就是一颗星
let mindN = 0;
{
  const MIND_DIR = join(ROOT, 'data', 'mind');
  if (existsSync(MIND_DIR)) {
    for (const f of readdirSync(MIND_DIR).filter((x) => /^digest_.*\.jsonl$/.test(x))) {
      for (const r of readJsonl(join(MIND_DIR, f))) {
        if (!r || !r.text) continue;
        const who = String(r.who || 'ming');
        const day = String(r.day || dayOf(Number(r.t) || Date.now()));
        events.push({
          id: 'm-' + who + '-' + day + '-' + (mindN + 1),
          t: Number(r.t) || dayTime(day), day, kind: 'mind',
          where: who === 'xiao' ? '女儿的心事' : '母亲的心事',
          who: [who], topic: [], gist: clip(String(r.text), 220),
          raw: ['data/mind/' + f], imp: Number(r.imp) || 0.6, n: 1,
        });
        mindN++;
      }
    }
  }
}

// ⑤ DSH 工作台的共享记忆 → 事件（kind='dsh'）
//    .dsh/workbench/memory.jsonl 是 DSH 会话（含旧会话回填）写的；并进家里这一套，星图和召回都看得到
let dshN = 0;
{
  const wb = join(process.env.USERPROFILE || ROOT, '.dsh', 'workbench', 'memory.jsonl');
  if (existsSync(wb)) {
    for (const r of readJsonl(wb)) {
      if (!r || !r.text) continue;
      const t = Number(r.at) || Date.now();
      const day = dayOf(t);
      events.push({
        id: 'w-' + (dshN + 1) + '-' + day,
        t, day, kind: 'dsh', where: 'DSH 工作台', who: [], topic: [],
        gist: clip(String(r.text), 220), raw: ['.dsh/workbench/memory.jsonl'],
        imp: 0.6, n: 1,
      });
      dshN++;
    }
  }
}

// ---------- 封存 ----------
let sealed = 0;
for (const e of events) {
  if (e.t < CUT) { e.sealed = true; sealed++; }
}
events.sort((a, b) => a.t - b.t);
// ---------- 主题：有限词表（人定的主题，索引层要的是"能看懂的分类"，不是自动切词）----------
const LEXICON = {
  吃饭: ['吃饭', '吃了', '面条', '米饭', '饺子', '午饭', '晚饭', '早饭', '面包', '火锅', '外卖'],
  做饭: ['做饭', '炒菜', '煮', '厨房', '切菜', '炖'],
  零食: ['零食', '雪糕', '蛋糕', '巧克力', '饼干', '果盘', '奶茶'],
  水果: ['水果', '苹果', '香蕉', '橘子', '草莓', '西瓜'],
  喝水: ['喝水', '倒水', '水杯', '煮水', '开水'],
  睡觉: ['睡觉', '睡了', '晚安', '困', '打盹', '午睡', '起床', '醒'],
  梦: ['做梦', '梦到', '噩梦'],
  洗澡: ['洗澡', '洗头', '泡澡', '淋浴', '浴室', '头发'],
  刷牙: ['刷牙', '牙', '洗脸'],
  上厕所: ['厕所', '尿', '憋', '马桶'],
  换衣: ['换衣', '睡衣', '毛衣', '外套', '穿衣', '拖鞋', '棉袜'],
  身体: ['身体', '体温', '不舒服', '腰', '腿', '肚子', '头疼', '发烧', '感冒', '生病', '吃药'],
  工作: ['工作', '上班', '加班', '开会', '项目', '报告', '任务', '写完'],
  代码: ['代码', '编程', 'deploy', '部署', '脚本', '编程', 'node', 'Git'],
  学习: ['学习', '作业', '考试', '背单词', '英语', '数学', '上课', '老师', '学校'],
  游戏: ['游戏', '抽奖', '开黑', '副本', '抽卡', '战绩'],
  看片: ['B站', '直播', '视频', '看片', '刷到', 'UP主', '番剧'],
  听歌: ['听歌', '歌', '音乐', '耳机'],
  画画: ['画画', '画', '笔刷', '涂'],
  拍照: ['拍照', '照片', '截图'],
  出门: ['出门', '散步', '街上', '超市', '商场', '回去了', '到家'],
  快递: ['快递', '买东西', '下单', '到货', '包裹'],
  天气: ['下雨', '下雪', '天冷', '好热', '刮风', '晴天', '阴天'],
  钱: ['钱', '红包', '工资', '便宜', '贵', '付费', '氪'],
  家人: ['爸爸', '妈妈', '女儿', '家里', '爸妈', '姐姐', '妹妹'],
  群聊: ['群里', '群友', '群规', '黑话', '梗', '刷屏', '禁言', '管理'],
  吵架: ['吵架', '生气', '凶', '吵', '别烦', '不爽'],
  和好: ['和好', '道歉', '原谅', '对不起', '抱抱'],
  生日: ['生日', '礼物', '庆祝'],
  宠物: ['猫', '狗', '鸟', '仓鼠', '蚂蚁', '鱼'],
  打扫: ['打扫', '收拾', '整理', '擦', '拖地', '扔垃圾'],
  电脑: ['电脑', '手机', '网络', '重启', '卡了', '蓝屏', '硬盘', '内存'],
  记忆: ['记忆', '星图', '忘了', '记得', '回忆'],
  关系: ['喜欢', '爱你', '想你', '亲', '抱', '牵手', '老婆', '老公'],
  情绪: ['开心', '难过', '烦', '累', '委屈', '害怕', '紧张', '兴奋'],
  时间: ['几点', '早上', '中午', '晚上', '凌晨', '半夜'],
};
const topicKeys = Object.keys(LEXICON);
function tagTopics(text) {
  const t = String(text || '');
  const hit = [];
  for (const k of topicKeys) {
    if (LEXICON[k].some((w) => t.includes(w))) hit.push(k);
  }
  return hit.slice(0, 3);
}
const active = events.filter((e) => !e.sealed);
// 给"在用"的事件打主题（封存的不打，省得又混进索引）
for (const e of active) e.topic = tagTopics(e.gist);
const people = {};
// 人物档案：一个群友一个文件 → 索引条目（只留指针和摘要，不搬正文）
let peopleN = 0;
if (existsSync(GROUPS)) {
  for (const gid of readdirSync(GROUPS)) {
    const dir = join(GROUPS, gid);
    let files = [];
    try { files = readdirSync(dir).filter((f) => /^\d+\.md$/.test(f)); } catch { continue; }
    for (const f of files) {
      const qq = basename(f, '.md');
      let text = '';
      try { text = readFileSync(join(dir, f), 'utf8'); } catch { continue; }
      // 档案格式：# 群友档案 · 青茉不是青菜啦（100000023） · 群 100000002
      const nick = (text.match(/#\s*群友档案\s*·\s*(.+?)（\d+）/) || [])[1] || '';
      const last = (text.match(/最近说话\s*([\d-]{10}\s+[\d:]{8})/) || [])[1] || '';
      // 印象：取最上面 2 条要点（新的在上）
      const points = [...text.matchAll(/^-\s*\d{4}-\d{2}-\d{2}[^｜]*｜\s*(.+)$/gm)].map((m) => m[1].trim());
      const imp = points.slice(0, 2).join('；');
      const rec = people[qq] || { groups: [], nick: '', impression: '', last: '', files: [] };
      rec.groups.push(gid);
      if (nick.trim()) rec.nick = clip(nick, 24);
      if (!rec.impression && imp.trim()) rec.impression = clip(imp, 80);
      if (last.trim()) rec.last = clip(last, 20);
      rec.files.push('data/persona/groups/' + gid + '/' + f);
      people[qq] = rec;
      peopleN++;
    }
  }
}

// 主题索引 / 天索引：只放未封存的事件 id
const topics = {}, days = {};
for (const e of active) {
  (days[e.day] = days[e.day] || []).push(e.id);
  for (const t of e.topic) (topics[t] = topics[t] || []).push(e.id);
}

const stats = {
  built: Date.now(), cutoff: cfg.cutoff,
  events: events.length, sealed,
  byKind: events.reduce((m, e) => { m[e.kind] = (m[e.kind] || 0) + 1; return m; }, {}),
  active: active.length,
  people: Object.keys(people).length, peopleFiles: peopleN,
  topics: Object.keys(topics).length, days: Object.keys(days).length,
  dailyN, quietN, diaryN, sessN, mindN, mdiaryN, dreamN,
  withTopic: active.filter((e) => e.topic && e.topic.length).length,
};

console.log('事件层：' + events.length + ' 个事件（封存 ' + sealed + '，在用 ' + active.length + '）');
for (const [k, v] of Object.entries(stats.byKind)) console.log('  ' + k.padEnd(12) + v);
console.log('索引层：人 ' + stats.people + '（档案文件 ' + peopleN + '）｜主题 ' + stats.topics + ' 个｜天 ' + stats.days + ' 天');
const topT = Object.entries(topics).sort((a, b) => b[1].length - a[1].length).slice(0, 8);
console.log('  最常见的主题：' + topT.map(([t, ids]) => t + '(' + ids.length + ')').join(' '));
console.log('  有主题的事件：' + stats.withTopic + ' / ' + active.length);
console.log('  封存线：' + cfg.cutoff + ' 之前的事件不进索引/召回（改 config.json 可解封）');

if (dry) { console.log('\n--dry-run：没写文件'); process.exit(0); }

mkdirSync(IDX, { recursive: true });
mkdirSync(MEM, { recursive: true });
writeFileSync(CFG, JSON.stringify(cfg, null, 2) + '\n', 'utf8');
writeFileSync(EVENTS, events.map((e) => JSON.stringify(e)).join('\n') + '\n', 'utf8');
writeFileSync(join(IDX, 'people.json'), JSON.stringify({ built: Date.now(), n: Object.keys(people).length, people }, null, 0), 'utf8');
writeFileSync(join(IDX, 'topics.json'), JSON.stringify({ built: Date.now(), n: Object.keys(topics).length, topics }, null, 0), 'utf8');
writeFileSync(join(IDX, 'days.json'), JSON.stringify({ built: Date.now(), n: Object.keys(days).length, days }, null, 0), 'utf8');
writeFileSync(join(MEM, 'stats.json'), JSON.stringify(stats, null, 2) + '\n', 'utf8');
const size = (p) => Math.round(statSync(p).size / 1024);
console.log('\n已写：events.jsonl ' + size(EVENTS) + 'KB ｜ people ' + size(join(IDX, 'people.json'))
  + 'KB ｜ topics ' + size(join(IDX, 'topics.json')) + 'KB ｜ days ' + size(join(IDX, 'days.json')) + 'KB');
