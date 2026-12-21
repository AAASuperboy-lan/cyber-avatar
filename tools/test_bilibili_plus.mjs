// 离线自测：bilibili_plus（给霄移植的"逛 B 站"能力）
// 2026-10-21 爸爸："你完成移植工具了吗？" → 这份自测就是"看的那一半"的验收单。
//
// 不联网：把 fetch 换掉，用真实接口的**返回结构**当夹具（字段名照抄线上实测）。
// 盯住：① 从链接/文本里认 BV 号 ② video 读回标题/UP主/时长/播放/简介/分P/热评
//      ③ scan 的排序（播放高的在前、刚发布没播放的扣分）④ 话术不吹牛（失败照实说）
import { mkdirSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const TMP = join(ROOT, 'data', 'tmp', 'biliplus');
rmSync(TMP, { recursive: true, force: true });
mkdirSync(TMP, { recursive: true });
process.env.CYBER_AVATAR_CONFIG = join(TMP, 'config.json');

let pass = 0, fail = 0;
const ok = (c, l, extra = '') => { if (c) { pass++; console.log('  ✔ ' + l); } else { fail++; console.log('  ✘ ' + l + (extra ? '   ' + extra : '')); } };
const section = (t) => console.log('\n== ' + t + ' ==');

// ---------- 夹具：照线上真实返回的结构写 ----------
const VIEW = {
  code: 0,
  data: {
    bvid: 'BV1GJ411x7h7', aid: 80433022,
    title: '【官方 MV】Never Gonna Give You Up - Rick Astley',
    owner: { name: '索尼音乐中国', mid: 36857925 },
    duration: 213, pubdate: 1700000000,
    desc: '经典老歌官方 MV',
    stat: { view: 114500000, like: 2959000 },
    pages: [{ page: 1, cid: 1380001, part: '正片', duration: 213 }, { page: 2, cid: 1380002, part: '花絮', duration: 60 }],
  },
};
const REPLY = {
  code: 0,
  data: { replies: [
    { member: { uname: '老咸鱼A' }, content: { message: '坏消息：被骗了 好消息：真好听' }, like: 768787 },
    { member: { uname: '八百里外取友军首级' }, content: { message: '第一次听到是在罪恶都市的车载电台上' }, like: 180074 },
  ] },
};
const SEARCH = (items) => ({ code: 0, data: { result: items } });
const ITEM = (o) => ({
  bvid: o.bvid, aid: 1, title: o.title, author: o.author, mid: 2,
  duration: o.duration || '10:00', play: o.play, pubdate: o.pubdate || Math.floor(Date.now() / 1000), description: '',
});

let lastUrl = '';
globalThis.fetch = async (urlOrReq) => {
  const url = typeof urlOrReq === 'string' ? urlOrReq : (urlOrReq.url || '');
  lastUrl = url;
  const json = (o) => ({ ok: true, status: 200, headers: { getSetCookie: () => [] }, json: async () => o, text: async () => JSON.stringify(o) });
  if (url.includes('www.bilibili.com/') && !url.includes('api.')) return json({});          // 取 cookie 的那次
  if (url.includes('/x/web-interface/view')) {
    return json(url.includes('bvid=BV1zz411c7m9') ? { code: -404, message: '啥都木有' } : VIEW);
  }
  if (url.includes('/x/v2/reply')) return json(REPLY);
  if (url.includes('search/type')) {
    const kw = decodeURIComponent((url.match(/keyword=([^&]+)/) || [])[1] || '');
    if (kw === '空词') return json(SEARCH([]));
    return json(SEARCH([
      ITEM({ bvid: 'BV1aa411c7m1', title: 'AI 数字人 保姆级教程 从零到一', author: '甲UP', play: 5070000 }),
      ITEM({ bvid: 'BV1bb411c7m2', title: '随便发的一条', author: '乙UP', play: 12 }),
      ITEM({ bvid: 'BV1cc411c7m3', title: '为什么所有 AI 都数不清手指？多模态原理', author: '丙UP', play: 5520000 }),
    ]));
  }
  return json({ code: 0, data: {} });
};

const M = await import('../src/bilibili_plus.js');

section('① 认 BV 号');
{
  ok(M.parseBvid('https://www.bilibili.com/video/BV1GJ411x7h7?share=1').bvid === 'BV1GJ411x7h7', '从分享链接里认出 BV 号');
  ok(M.parseBvid('看看这个 BV1GJ411x7h7 挺好').bvid === 'BV1GJ411x7h7', '从一句话里认出 BV 号');
  ok(M.parseBvid('av80433022').aid === 80433022, '认 av 号');
  ok(M.parseBvid('没有号只有字').bvid === '', '认不出就是空（不猜）');
}

section('② 看一个视频：字段都读对了吗');
{
  const v = await M.biliVideo('BV1GJ411x7h7', { comments: 2 });
  ok(v.ok, '返回 ok');
  ok(v.title.includes('Never Gonna Give You Up'), `标题：${v.title.slice(0, 20)}…`);
  ok(v.owner === '索尼音乐中国', `UP主：${v.owner}`);
  ok(v.duration === 213 && v.play === 114500000, `时长 ${v.duration}／播放 ${v.play}`);
  ok(v.parts.length === 2 && v.parts[1].part === '花絮', '分P 都在（含第 2P 名字）');
  ok(v.hotComments.length === 2 && v.hotComments[0].like === 768787, '热评带点赞数');
  ok(v.hotComments[0].text.includes('真好听'), '热评内容去掉了标签、保留原文');
  const d = M.describeVideo(v);
  ok(/UP主：索尼音乐中国/.test(d) && /热评：/.test(d) && /bilibili\.com\/video\/BV1GJ411x7h7/.test(d), '转述里有人话 + 真链接');
  const bad = await M.biliVideo('BV1zz411c7m9');
  ok(!bad.ok && /code=-404/.test(String(bad.error)), '接口报错就照实说（不编内容）', String(bad.error));
  const none = await M.biliVideo('没有号只有字');
  ok(!none.ok && /没认出 BV 号/.test(none.error), '没 BV 号就说没认出');
}

section('③ 刷一轮：排序讲道理');
{
  const r = await M.biliScan({ keywords: ['AI 数字人'], limit: 3 });
  ok(r.ok && r.items.length === 3, `扫到 ${r.items.length} 条`);
  ok(r.items[0].playNum > 1000000, `第一条是高播放那条（${r.items[0].playNum}）`);
  ok(r.items.findIndex((x) => x.bvid === 'BV1bb411c7m2') !== 0, '★ 播放只有 12 的没人看的没排第一（被扣分）');
  const titles = r.items.map((x) => x.bvid);
  ok(new Set(titles).size === titles.length, '没有重复条目（按 BV 号去重）');
  const d = M.describeScan(r, { keyword: 'AI 数字人' });
  ok(/刷到 3 条/.test(d) && /bilibili\.com\/video\/BV/.test(d), '转述里带清单和真链接');
  const empty = await M.biliScan({ keywords: ['空词'] });
  ok(empty.ok && empty.items.length === 0 && /什么都没刷到/.test(M.describeScan(empty)), '空结果就说没刷到，不瞎编');
  const noKw = await M.biliScan({ keywords: [] });
  ok(!noKw.ok && /关键词/.test(noKw.error), '没给关键词就明说');
}

section('④ 边界：风控/网络挂了也要说人话');
{
  const realFetch = globalThis.fetch;
  globalThis.fetch = async () => ({ ok: false, status: 412, json: async () => ({}) });
  const v = await M.biliVideo('BV1GJ411x7h7');
  ok(!v.ok && /412|风控/.test(String(v.error)), `412 风控 → 照实说：${v.error}`);
  const s = await M.biliScan({ keywords: ['x'] });
  ok(s.ok === true && s.items.length === 0, '刷不到时返回空清单（不抛错、不编造）');
  globalThis.fetch = realFetch;
}

console.log(`\n结果：${pass} 通过 / ${fail} 失败`);
process.exit(fail ? 1 : 0);
